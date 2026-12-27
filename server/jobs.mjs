import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';

export const JOB_STATES = Object.freeze(['queued', 'transcribing', 'aligning', 'translating']);
export const DEFAULT_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_MAX_JOBS_PER_SESSION = 5;
export const DEFAULT_MAX_JOBS_GLOBAL = 50;
export const DEFAULT_FIXTURE_STEP_MS = 750;

export function loadFixtureResult() {
  const raw = readFileSync(new URL('../shared/fixture.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw);
  if (parsed?.state !== 'ready' || !parsed.result) {
    throw new Error('Shared fixture is not a valid ready job.');
  }
  return parsed.result;
}

export function createJobStore({
  ttlMs = DEFAULT_TTL_MS,
  maxPerSession = DEFAULT_MAX_JOBS_PER_SESSION,
  maxGlobal = DEFAULT_MAX_JOBS_GLOBAL,
  now = () => Date.now(),
  sweepIntervalMs = 60_000,
} = {}) {
  const jobs = new Map();

  function destroyRecord(id, record) {
    if (!record) return;
    record.deleted = true;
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

  function create({sessionId}) {
    sweepExpired();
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
    };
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

  return {create, getOwned, toPublicJob, scheduleFixture, removeOwned, sweepExpired, clear, size: () => jobs.size};
}
