import {randomBytes, timingSafeEqual} from 'node:crypto';
import {extname} from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import {decodePair} from './audio.mjs';
import {registerAskRoutes} from './askRoutes.mjs';
import {align, transcribe} from './milestone.mjs';
import {translateCaptions} from './translate.mjs';
import {
  DEFAULT_FIXTURE_STEP_MS,
  DEFAULT_MAX_JOBS_GLOBAL,
  DEFAULT_MAX_JOBS_PER_SESSION,
  DEFAULT_MAX_LIVE_JOBS,
  DEFAULT_TTL_MS,
  createJobStore,
  loadFixtureResult,
} from './jobs.mjs';

export const SESSION_COOKIE = 'palat_session';
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
const SIDES = new Set(['me', 'parent']);
const CONSENT_FIELDS = new Set(['meConsent', 'parentConsent']);
const JOB_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{32,64}$/;

const SUPPORTED_EXTENSIONS = new Set([
  '.wav', '.mp3', '.m4a', '.mp4', '.webm', '.ogg', '.opus', '.aac', '.flac',
]);
const SUPPORTED_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'audio/flac',
  'audio/x-flac',
  'video/webm',
  'video/mp4',
  'application/ogg',
]);

const DEFAULT_PIPELINE = Object.freeze({
  decodePair,
  transcribe,
  align,
  translateCaptions,
});

function failed(code, message, retryable = false) {
  return {state: 'failed', code, message, retryable};
}

function sendError(reply, statusCode, code, message, retryable = false) {
  return reply.code(statusCode).send(failed(code, message, retryable));
}

function isSupportedMedia(mimetype, filename) {
  const mime = (mimetype || '').split(';')[0].trim().toLowerCase();
  const ext = extname(filename || '').toLowerCase();
  if (SUPPORTED_MIMES.has(mime)) return true;
  if ((!mime || mime === 'application/octet-stream') && SUPPORTED_EXTENSIONS.has(ext)) return true;
  return false;
}

function buffersEqual(a, b) {
  return a.length === b.length && timingSafeEqual(a, b);
}

function readValidSession(req) {
  const raw = req.cookies?.[SESSION_COOKIE];
  if (typeof raw === 'string' && SESSION_ID_RE.test(raw)) return raw;
  return null;
}

export function buildApp({
  fixtureMode = false,
  nodeEnv = process.env.NODE_ENV || 'development',
  fixtureStepMs = DEFAULT_FIXTURE_STEP_MS,
  ttlMs = DEFAULT_TTL_MS,
  maxFileBytes = MAX_FILE_BYTES,
  maxPerSession = DEFAULT_MAX_JOBS_PER_SESSION,
  maxGlobal = DEFAULT_MAX_JOBS_GLOBAL,
  maxLiveJobs = DEFAULT_MAX_LIVE_JOBS,
  now = () => Date.now(),
  sweepIntervalMs = 60_000,
  logger = false,
  logError = line => console.error(line),
  pipeline = DEFAULT_PIPELINE,
  askModel,
  askTimeoutMs,
  hasApiKey = () => Boolean(process.env.SARVAM_API_KEY?.trim()),
} = {}) {
  const isProd = nodeEnv === 'production';
  const effectiveFixtureMode = Boolean(fixtureMode) && !isProd;
  const fixtureResult = effectiveFixtureMode ? loadFixtureResult() : null;

  const store = createJobStore({ttlMs, maxPerSession, maxGlobal, maxLiveJobs, now, sweepIntervalMs, logError});
  const app = Fastify({logger, trustProxy: false, bodyLimit: 1024 * 1024});

  app.register(cookie);
  app.register(multipart, {
    limits: {
      fileSize: maxFileBytes,
      files: 2,
      fields: 4,
      fieldSize: 64,
      parts: 6,
    },
  });

  app.addHook('onClose', async () => {
    store.clear();
  });

  app.setNotFoundHandler((req, reply) => {
    return sendError(reply, 404, 'NOT_FOUND', 'Route not found.', false);
  });

  app.setErrorHandler((err, req, reply) => {
    if (err.code === 'FST_REQ_FILE_TOO_LARGE' || err.statusCode === 413) {
      return sendError(reply, 413, 'FILE_TOO_LARGE', 'Each recording must be under 64 MB.', false);
    }
    if (
      err.code === 'FST_FILES_LIMIT' ||
      err.code === 'FST_PARTS_LIMIT' ||
      err.code === 'FST_FIELDS_LIMIT' ||
      err.code === 'FST_FIELD_VALUE_TOO_LARGE' ||
      err.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE'
    ) {
      return sendError(reply, 400, 'INVALID_REQUEST', 'Upload exactly two audio recordings and both consent fields.', false);
    }
    if (err.code === 'CAPACITY_EXCEEDED' || err.code === 'SESSION_LIMIT' || err.code === 'LIVE_JOB_LIMIT') {
      return sendError(reply, err.statusCode || 429, err.code, err.message, Boolean(err.retryable));
    }
    return sendError(reply, 500, 'INTERNAL_ERROR', 'Processing failed unexpectedly.', false);
  });

  app.post('/api/pairs', async (req, reply) => {
    if (!req.isMultipart()) {
      return sendError(reply, 400, 'INVALID_REQUEST', 'Send recordings as multipart form data.', false);
    }

    const files = Object.create(null);
    const fields = Object.create(null);
    let oversized = false;
    let badMedia = false;

    for await (const part of req.parts()) {
      if (part.type === 'file') {
        if (!SIDES.has(part.fieldname) || files[part.fieldname]) {
          for await (const _ of part.file) { /* discard */ }
          return sendError(reply, 400, 'INVALID_REQUEST', 'Expected one file each for me and parent.', false);
        }
        if (!isSupportedMedia(part.mimetype, part.filename)) {
          badMedia = true;
          for await (const _ of part.file) { /* discard */ }
          continue;
        }
        const buf = await part.toBuffer();
        if (part.file.truncated) {
          oversized = true;
          continue;
        }
        files[part.fieldname] = {
          buffer: buf,
          mimetype: part.mimetype,
        };
      } else {
        if (!CONSENT_FIELDS.has(part.fieldname) || Object.hasOwn(fields, part.fieldname)) {
          return sendError(reply, 400, 'INVALID_REQUEST', 'Unexpected form field.', false);
        }
        fields[part.fieldname] = typeof part.value === 'string' ? part.value : '';
      }
    }

    // Fail fast on missing consent before any decoding or Sarvam request.
    if (fields.meConsent !== 'true' || fields.parentConsent !== 'true') {
      return sendError(reply, 403, 'CONSENT_REQUIRED', 'Both speakers must agree before processing.', false);
    }
    if (oversized) {
      return sendError(reply, 413, 'FILE_TOO_LARGE', 'Each recording must be under 64 MB.', false);
    }
    if (badMedia) {
      return sendError(reply, 415, 'UNSUPPORTED_MEDIA', 'Upload a supported audio recording (wav, mp3, m4a, mp4, webm, ogg, opus, aac, or flac).', false);
    }
    if (!files.me || !files.parent) {
      return sendError(reply, 400, 'INVALID_REQUEST', 'Upload both me and parent recordings.', false);
    }
    if (files.me.buffer.length === 0 || files.parent.buffer.length === 0) {
      return sendError(reply, 400, 'INVALID_REQUEST', 'Recordings must not be empty.', false);
    }
    if (buffersEqual(files.me.buffer, files.parent.buffer)) {
      return sendError(reply, 400, 'DUPLICATE_RECORDING', 'Choose two independent recordings.', false);
    }

    if (!effectiveFixtureMode && !hasApiKey()) {
      return sendError(reply, 503, 'SARVAM_NOT_CONFIGURED', 'Server is missing Sarvam API configuration.', false);
    }

    let sessionId = readValidSession(req);
    const shouldSetCookie = !sessionId;
    if (!sessionId) {
      sessionId = randomBytes(24).toString('base64url');
    }

    const record = store.create({sessionId, isLive: !effectiveFixtureMode});
    if (shouldSetCookie) {
      reply.setCookie(SESSION_COOKIE, sessionId, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: isProd,
      });
    }

    if (effectiveFixtureMode) {
      files.me.buffer = null;
      files.parent.buffer = null;
      store.scheduleFixture(record, {result: fixtureResult, stepMs: fixtureStepMs});
    } else {
      const meBuffer = files.me.buffer;
      const parentBuffer = files.parent.buffer;
      files.me.buffer = null;
      files.parent.buffer = null;
      store.startLiveJob(record, {meBuffer, parentBuffer, pipeline});
    }

    return reply.code(202).send({id: record.id});
  });

  function ownedJob(req) {
    const {id} = req.params;
    const sessionId = readValidSession(req);
    return sessionId && JOB_ID_RE.test(id) ? store.getOwned(id, sessionId) : null;
  }

  registerAskRoutes(app, {
    ownedJob, now, askModel, askTimeoutMs,
    enabled: () => !effectiveFixtureMode && maxLiveJobs > 0 && hasApiKey(),
  });

  app.get('/api/pairs/:id', async (req, reply) => {
    const record = ownedJob(req);
    if (!record) {
      return sendError(reply, 404, 'NOT_FOUND', 'Job not found or expired.', false);
    }
    return reply.code(200).send(store.toPublicJob(record));
  });

  app.delete('/api/pairs/:id', async (req, reply) => {
    const {id} = req.params;
    const sessionId = readValidSession(req);
    if (!sessionId || !JOB_ID_RE.test(id)) {
      return sendError(reply, 404, 'NOT_FOUND', 'Job not found or expired.', false);
    }
    if (!store.removeOwned(id, sessionId)) {
      return sendError(reply, 404, 'NOT_FOUND', 'Job not found or expired.', false);
    }
    return reply.code(204).send();
  });

  return app;
}
