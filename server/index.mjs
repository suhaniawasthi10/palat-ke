import {DEFAULT_MAX_LIVE_JOBS} from './jobs.mjs';
import {buildApp} from './server.mjs';

const port = Number.parseInt(process.env.PORT || '3000', 10);
const host = process.env.HOST || '127.0.0.1';
const nodeEnv = process.env.NODE_ENV || 'development';
const requestedFixture = process.env.FIXTURE_MODE === 'true';
const fixtureStepMs = Number.parseInt(process.env.FIXTURE_STEP_MS || '750', 10);
const rawMaxLiveJobs = Number.parseInt(process.env.MAX_LIVE_JOBS || String(DEFAULT_MAX_LIVE_JOBS), 10);
const maxLiveJobs = Number.isFinite(rawMaxLiveJobs) && rawMaxLiveJobs >= 0 ? rawMaxLiveJobs : DEFAULT_MAX_LIVE_JOBS;

if (requestedFixture && nodeEnv === 'production') {
  console.warn('FIXTURE_MODE is disabled in production.');
}

const app = buildApp({
  fixtureMode: requestedFixture,
  nodeEnv,
  fixtureStepMs: Number.isFinite(fixtureStepMs) && fixtureStepMs >= 0 ? fixtureStepMs : 750,
  maxLiveJobs,
  logger: false,
});

// Minimal non-sensitive request log: method, route pattern, status, latency.
app.addHook('onResponse', async (req, reply) => {
  const route = req.routeOptions?.url || 'unmatched';
  console.log(`${req.method} ${route} ${reply.statusCode} ${Math.round(reply.elapsedTime)}ms`);
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await app.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({port, host});
const mode = requestedFixture && nodeEnv !== 'production' ? 'fixture' : `live (max ${maxLiveJobs} paid jobs)`;
console.log(`Palat Ke server listening on http://${host}:${port} [${mode}]`);
