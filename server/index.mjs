import {resolveLiveJobLimit} from './jobs.mjs';
import {buildApp} from './server.mjs';

const port = Number.parseInt(process.env.PORT || '3000', 10);
const host = process.env.HOST || '127.0.0.1';
const nodeEnv = process.env.NODE_ENV || 'development';
const requestedFixture = process.env.FIXTURE_MODE === 'true';
const fixtureStepMs = Number.parseInt(process.env.FIXTURE_STEP_MS || '750', 10);
const maxLiveJobs = resolveLiveJobLimit({host, nodeEnv, configured: process.env.MAX_LIVE_JOBS});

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
const limit = maxLiveJobs === Infinity ? 'no cumulative pair limit' : `max ${maxLiveJobs} paid jobs`;
const mode = requestedFixture && nodeEnv !== 'production' ? 'fixture' : `live (${limit})`;
console.log(`Palat Ke server listening on http://${host}:${port} [${mode}]`);
