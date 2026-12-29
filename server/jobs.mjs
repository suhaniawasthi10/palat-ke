import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {AudioError} from './audio.mjs';

export const JOB_STATES = Object.freeze(['queued', 'transcribing', 'aligning', 'translating']);
export const DEFAULT_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_MAX_JOBS_PER_SESSION = 5;
export const DEFAULT_MAX_JOBS_GLOBAL = 50;
export const DEFAULT_MAX_LIVE_JOBS = 10;
export const DEFAULT_FIXTURE_STEP_MS = 750;

export function resolveLiveJobLimit({host, nodeEnv, configured}) {
  if (configured === 'unlimited') return Infinity;
  const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
  if (configured === undefined && nodeEnv === 'development' && loopback) return Infinity;
  if (!/^\d+$/.test(configured ?? '')) return DEFAULT_MAX_LIVE_JOBS;
  const limit = Number(configured);
  return Number.isSafeInteger(limit) ? limit : DEFAULT_MAX_LIVE_JOBS;
}

export function loadFixtureResult() {
  const raw = readFileSync(new URL('../shared/fixture.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed?.state !== 'ready' || !parsed.result) {
    throw new Error('Shared fixture is not a valid ready job.');
  }
  return parsed.result;
}

function makeCancelledError() {
  const err = new Error('Processing was cancelled.');
  err.code = 'JOB_CANCELLED';
  return err;
}

function safePipelineError(stage, err) {
  if (stage === 'decode') {
    if (err instanceof AudioError) {
      return {code: err.code, message: err.message, retryable: false};
    }
    return {
      code: 'AUDIO_DECODE_FAILED',
      message: 'Audio decode failed. Check the recording format.',
      retryable: false,
    };
  }
  if (stage === 'transcribe') {
    if (err?.message === 'Set SARVAM_API_KEY locally.') {
      return {
        code: 'SARVAM_NOT_CONFIGURED',
        message: 'Server is missing Sarvam API configuration.',
        retryable: false,
      };
    }
    return {
      code: 'TRANSCRIPTION_FAILED',
      message: 'Speech transcription failed. No automatic retry was made.',
      retryable: false,
    };
  }
  if (stage === 'align') {
    if (err?.message === 'Set SARVAM_API_KEY locally.') {
      return {
        code: 'SARVAM_NOT_CONFIGURED',
        message: 'Server is missing Sarvam API configuration.',
        retryable: false,
      };
    }
    return {
      code: 'ALIGNMENT_FAILED',
      message: 'Moment alignment failed. No automatic retry was made.',
      retryable: false,
    };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Processing failed unexpectedly.',
    retryable: false,
  };
}

function formatPipelineFailureLog(stage, err) {
  const name = typeof err?.name === 'string' && err.name ? err.name : 'UnknownError';
  if (name === 'Error' && typeof err?.message === 'string' && err.message.trim()) {
    let cleaned = err.message
      .replace(/https?:\/\/\S+/gi, '[redacted-url]')
      .replace(/\s+/g, ' ')
      .trim();
    const key = process.env.SARVAM_API_KEY?.trim();
    if (key) cleaned = cleaned.split(key).join('[redacted-key]');
    return `pipeline ${stage} failure: ${name}: ${cleaned.slice(0, 160)}`;
  }
  return `pipeline ${stage} failure: ${name}`;
}

export function createJobStore({
  ttlMs = DEFAULT_TTL_MS,
  maxPerSession = DEFAULT_MAX_JOBS_PER_SESSION,
  maxGlobal = DEFAULT_MAX_JOBS_GLOBAL,
  maxLiveJobs = DEFAULT_MAX_LIVE_JOBS,
  now = () => Date.now(),
  sweepIntervalMs = 60_000,
  logError = line => console.error(line),
} = {}) {
  const jobs = new Map();
  let liveJobsStarted = 0;

  function destroyRecord(id, record) {
    if (!record) return;
    record.deleted = true;
    record.abortController?.abort();
    for (const timer of record.timers) clearTimeout(timer);
    record.timers.length = 0;
    record.result = null;
    record.error = null;
    jobs.delete(id);
  }

  function sweepExpired() {
    const t = now();
    for (const [id, record] of jobs) {
      if (record.expiresAt <= t) destroyRecord(id, record);
    }
  }

  let sweepTimer = null;
  if (sweepIntervalMs > 0) {
    sweepTimer = setInterval(sweepExpired, sweepIntervalMs);
    sweepTimer.unref?.();
  }

  function create({sessionId, isLive = false}) {
    sweepExpired();
    if (isLive && liveJobsStarted >= maxLiveJobs) {
      const err = new Error('Live processing limit reached for this server run.');
      err.statusCode = 429;
      err.code = 'LIVE_JOB_LIMIT';
      err.retryable = false;
      throw err;
    }
    if (jobs.size >= maxGlobal) {
      const err = new Error('Too many active jobs. Try again shortly.');
      err.statusCode = 429;
      err.code = 'CAPACITY_EXCEEDED';
      err.retryable = true;
      throw err;
    }
    let sessionCount = 0;
    for (const record of jobs.values()) {
      if (record.sessionId === sessionId) sessionCount++;
    }
    if (sessionCount >= maxPerSession) {
      const err = new Error('Too many active jobs for this session. Clear an existing job first.');
      err.statusCode = 429;
      err.code = 'SESSION_LIMIT';
      err.retryable = true;
      throw err;
    }
    const id = randomBytes(24).toString('base64url');
    const createdAt = now();
    const record = {
      id,
      sessionId,
      state: 'queued',
      createdAt,
      expiresAt: createdAt + ttlMs,
      result: null,
      error: null,
      deleted: false,
      timers: [],
      abortController: new AbortController(),
    };
    if (isLive) liveJobsStarted++;
    jobs.set(id, record);
    return record;
  }

  function getOwned(id, sessionId) {
    if (typeof id !== 'string' || typeof sessionId !== 'string') return null;
    const record = jobs.get(id);
    if (!record || record.deleted) return null;
    if (record.expiresAt <= now()) {
      destroyRecord(id, record);
      return null;
    }
    if (record.sessionId !== sessionId) return null;
    return record;
  }

  function toPublicJob(record) {
    if (record.state === 'ready') {
      return {state: 'ready', result: record.result};
    }
    if (record.state === 'failed') {
      return {
        state: 'failed',
        code: record.error.code,
        message: record.error.message,
        retryable: record.error.retryable,
      };
    }
    return {state: record.state};
  }

  function scheduleFixture(record, {result, stepMs = DEFAULT_FIXTURE_STEP_MS}) {
    const stages = ['transcribing', 'aligning', 'translating', 'ready'];
    stages.forEach((stage, idx) => {
      const delay = stepMs * (idx + 1);
      const timer = setTimeout(() => {
        if (record.deleted || jobs.get(record.id) !== record) return;
        if (record.expiresAt <= now()) {
          destroyRecord(record.id, record);
          return;
        }
        if (stage === 'ready') {
          record.result = structuredClone(result);
          record.state = 'ready';
        } else {
          record.state = stage;
        }
      }, delay);
      timer.unref?.();
      record.timers.push(timer);
    });
  }

  function startLiveJob(record, {meBuffer, parentBuffer, pipeline}) {
    const signal = record.abortController.signal;
    const isCancelled = () =>
      record.deleted || signal.aborted || jobs.get(record.id) !== record || record.expiresAt <= now();

    const fail = (stage, err) => {
      if (isCancelled() || err?.code === 'JOB_CANCELLED' || err?.name === 'AbortError') {
        if (record.expiresAt <= now()) destroyRecord(record.id, record);
        return;
      }
      logError(formatPipelineFailureLog(stage, err));
      record.error = safePipelineError(stage, err);
      record.result = null;
      record.state = 'failed';
    };

    const run = async () => {
      let decoded = null;
      let rawMe = meBuffer;
      let rawParent = parentBuffer;
      meBuffer = null;
      parentBuffer = null;

      try {
        try {
          decoded = await pipeline.decodePair(rawMe, rawParent, {signal});
        } finally {
          rawMe = null;
          rawParent = null;
        }
      } catch (err) {
        fail('decode', err);
        return;
      }
      if (isCancelled()) return;

      let takes;
      record.state = 'transcribing';
      const abortablePause = async ms => {
        if (isCancelled()) throw makeCancelledError();
        try {
          await sleep(ms, undefined, {signal});
        } catch {
          throw makeCancelledError();
        }
      };
      try {
        takes = await pipeline.transcribe(decoded, abortablePause);
      } catch (err) {
        fail('transcribe', err);
        return;
      } finally {
        decoded = null;
      }
      if (isCancelled()) return;

      let proposal;
      record.state = 'aligning';
      try {
        proposal = await pipeline.align(takes);
      } catch (err) {
        if (isCancelled() || err?.code === 'JOB_CANCELLED' || err?.name === 'AbortError') {
          if (record.expiresAt <= now()) destroyRecord(record.id, record);
          return;
        }
        logError(formatPipelineFailureLog('align', err));
        // Alignment failure after transcription must not fail the job or retry align.
        proposal = {
          status: 'proposed',
          split: {me: null, parent: null},
          links: [],
          warnings: ['Moment alignment failed. Review splits manually.'],
        };
      }
      if (isCancelled()) return;

      let captionResult;
      record.state = 'translating';
      try {
        captionResult = await pipeline.translateCaptions(takes, proposal, {signal});
      } catch (err) {
        if (isCancelled() || err?.code === 'JOB_CANCELLED' || err?.name === 'AbortError') return;
        logError(formatPipelineFailureLog('translate', err));
        captionResult = {
          captions: {me: [], parent: []},
          warnings: ['Captions unavailable because translation failed.'],
        };
      }
      if (isCancelled()) return;

      // Exact PairResult shape from shared/types.ts — no audio data included.
      record.result = {
        version: 1,
        takes: {
          me: takes.me,
          parent: takes.parent,
        },
        proposal: {
          status: 'proposed',
          split: proposal.split,
          links: proposal.links,
          warnings: [
            ...(Array.isArray(proposal.warnings) ? proposal.warnings : []),
            ...(Array.isArray(captionResult.warnings) ? captionResult.warnings : []),
          ],
        },
        captions: {
          me: captionResult.captions.me,
          parent: captionResult.captions.parent,
        },
      };
      record.state = 'ready';
    };

    run().catch(err => fail('internal', err));
  }

  function removeOwned(id, sessionId) {
    const record = getOwned(id, sessionId);
    if (!record) return false;
    destroyRecord(id, record);
    return true;
  }

  function clear() {
    for (const [id, record] of [...jobs]) destroyRecord(id, record);
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  }

  return {
    create,
    getOwned,
    toPublicJob,
    scheduleFixture,
    startLiveJob,
    removeOwned,
    sweepExpired,
    clear,
    size: () => jobs.size,
    liveJobsStarted: () => liveJobsStarted,
  };
}
