import {readFileSync} from 'node:fs';
import {EvidenceError, parseQuestion, resolveSelection, searchSegments, selectEvidence} from './ask.mjs';

const errors = {
  INVALID_QUESTION: [400, 'Enter a question of up to 300 characters.', false],
  NOT_FOUND: [404, 'This private session has expired or is unavailable.', false],
  NOT_READY: [409, 'This story is not ready to search.', false],
  ASK_IN_PROGRESS: [409, 'A search is already in progress.', true],
  RATE_LIMITED: [429, 'Please wait a minute before asking again.', true],
  UNVERIFIED_EVIDENCE: [502, 'We couldn’t verify a passage for this question.', true],
  SEARCH_UNAVAILABLE: [503, 'We couldn’t search this memory right now.', true],
  SEARCH_TIMEOUT: [504, 'The search took too long. Please try again.', true],
};

function fail(reply, code) {
  const [status, message, retryable] = errors[code];
  return reply.code(status).send({state: 'failed', code, message, retryable});
}

function readExample() {
  try {
    const file = new URL('../web/public/example/story.json', import.meta.url);
    const story = JSON.parse(readFileSync(file, 'utf8'));
    if (story.approvedForPublication === true && story.result?.version === 1) return story.result;
  } catch {
    // A server-only deployment may have no public story.
  }
  return null;
}

// Bound both the number of paid requests and the memory used by the limiter.
// Never trust client-supplied forwarding headers for the address.
function rateLimiter(now) {
  let recent = [];
  return address => {
    const time = now();
    recent = recent.filter(entry => entry.time > time - 60_000);
    if (recent.length >= 30 || recent.filter(entry => entry.address === address).length >= 8) return false;
    recent.push({address, time});
    return true;
  };
}

export function registerAskRoutes(app, {
  ownedJob, enabled, now, askModel = selectEvidence, askTimeoutMs = 15_000,
}) {
  const allow = rateLimiter(now);
  const pending = new Set();
  const cache = new WeakMap();
  const example = readExample();
  const options = {
    bodyLimit: 4096,
    onRequest: async (_req, reply) => { reply.header('Cache-Control', 'no-store'); },
    errorHandler: (err, _req, reply) => fail(reply,
      err.statusCode >= 400 && err.statusCode < 500 ? 'INVALID_QUESTION' : 'SEARCH_UNAVAILABLE'),
  };

  async function search(req, reply, record) {
    const input = parseQuestion(req.body);
    if (!input) return fail(reply, 'INVALID_QUESTION');
    const source = record ? record.result : example;
    if (!source || !enabled()) return fail(reply, 'SEARCH_UNAVAILABLE');

    // Only owned records cache successful results. Never share questions between visitors.
    const key = JSON.stringify([input.scope, input.question]);
    const hit = record && cache.get(record)?.get(key);
    if (hit) return reply.send(hit);
    const lock = record ?? JSON.stringify([req.ip, key]);
    if (pending.has(lock)) return fail(reply, 'ASK_IN_PROGRESS');

    const remaining = record ? record.expiresAt - now() : Infinity;
    if (remaining <= 0) return fail(reply, 'NOT_FOUND');
    const controller = new AbortController();
    const {signal} = controller;
    const cancel = () => controller.abort();
    const timeout = new Error('Search timeout');
    const timer = setTimeout(() => controller.abort(timeout), Math.min(askTimeoutMs, remaining));
    const session = record?.abortController.signal;
    session?.addEventListener('abort', cancel, {once: true});
    reply.raw.once('close', cancel);
    pending.add(lock);
    try {
      const segments = searchSegments(source, input.scope);
      if (!allow(req.ip)) return fail(reply, 'RATE_LIMITED');
      // Also bound the wait if a provider ignores cancellation.
      const cancelled = new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      });
      const selection = await Promise.race([askModel(input.question, segments, signal), cancelled]);
      signal.throwIfAborted();
      if (record && ownedJob(req) !== record) return fail(reply, 'NOT_FOUND');
      const result = resolveSelection(selection, segments, source);
      if (record) {
        let entries = cache.get(record);
        if (!entries) {
          entries = new Map();
          cache.set(record, entries);
          record.abortController.signal.addEventListener('abort', () => cache.delete(record), {once: true});
        }
        if (entries.size >= 8) entries.delete(entries.keys().next().value);
        entries.set(key, result);
      }
      return reply.send(result);
    } catch (error) {
      if (record && ownedJob(req) !== record) return fail(reply, 'NOT_FOUND');
      if (signal.reason === timeout) return fail(reply, 'SEARCH_TIMEOUT');
      if (error instanceof EvidenceError) return fail(reply, 'UNVERIFIED_EVIDENCE');
      return fail(reply, 'SEARCH_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      pending.delete(lock);
      session?.removeEventListener('abort', cancel);
      reply.raw.off('close', cancel);
    }
  }

  app.post('/api/pairs/:id/ask', options, async (req, reply) => {
    const record = ownedJob(req);
    if (!record) return fail(reply, 'NOT_FOUND');
    if (record.state !== 'ready') return fail(reply, 'NOT_READY');
    return search(req, reply, record);
  });
  // No question, session lookup or provider call for this availability check.
  app.get('/api/example/ask', options, async () => ({available: Boolean(example && enabled())}));
  app.post('/api/example/ask', options, (req, reply) => search(req, reply, null));
}
