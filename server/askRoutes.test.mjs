import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {buildApp} from './server.mjs';
import {loadFixtureResult} from './jobs.mjs';

const example = '/api/example/ask';
const payload = {question: 'What happened?', scope: 'parent_ending'};
const absent = {status: 'unanswered', evidence: [], followUpTarget: 'both'};
const answer = id => ({
  status: 'answered', followUpTarget: null,
  evidence: [{speaker: id.split('_')[0], startSegmentId: id, endSegmentId: id, role: 'answer'}],
});

function setup(t, options = {}) {
  const source = loadFixtureResult();
  const app = buildApp({
    hasApiKey: () => true, sweepIntervalMs: 0,
    askModel: async () => absent,
    pipeline: {
      decodePair: async () => ({}),
      transcribe: async () => source.takes,
      align: async () => source.proposal,
      translateCaptions: async () => ({captions: source.captions, warnings: []}),
    },
    ...options,
  });
  t.after(() => app.close());
  return app;
}

async function upload(app) {
  const body = new FormData();
  for (const side of ['me', 'parent']) {
    body.append(side, new Blob([side], {type: 'audio/wav'}), side + '.wav');
    body.append(side + 'Consent', 'true');
  }
  const request = new Request('http://localhost/api/pairs', {method: 'POST', body});
  const res = await app.inject({method: 'POST', url: '/api/pairs',
    headers: {'content-type': request.headers.get('content-type')}, payload: Buffer.from(await request.arrayBuffer())});
  assert.equal(res.statusCode, 202);
  const cookie = res.headers['set-cookie'].split(';')[0];
  const url = '/api/pairs/' + res.json().id;
  await setImmediate();
  return {url: url + '/ask', headers: {cookie}};
}

function ask(app, route = {url: example}, input = payload) {
  return app.inject({method: 'POST', ...route, payload: input});
}

function failure(res, status, code) {
  assert.equal(res.statusCode, status, res.body);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.json().code, code);
  assert.equal(res.json().state, 'failed');
  assert.equal(res.json().passages, undefined);
}

test('example availability is uncached and never starts a search', async t => {
  let configured = true;
  const model = t.mock.fn();
  const app = setup(t, {askModel: model, hasApiKey: () => configured});
  const available = await app.inject({method: 'GET', url: example});
  assert.equal(available.headers['cache-control'], 'no-store');
  assert.deepEqual(available.json(), {available: true});
  configured = false;
  assert.deepEqual((await app.inject({method: 'GET', url: example})).json(), {available: false});
  assert.equal(model.mock.callCount(), 0);
});

test('only the owner can search, cached answers are isolated by source and listening scope', async t => {
  const model = t.mock.fn(async (_question, segments) => {
    const full = segments.some(s => s.id === 'me_4');
    return answer(full ? 'me_4' : 'me_0');
  });
  const app = setup(t, {askModel: model});
  const first = await upload(app);
  const second = await upload(app);
  failure(await ask(app, {url: first.url}), 404, 'NOT_FOUND');
  failure(await ask(app, {...first, headers: second.headers}), 404, 'NOT_FOUND');
  assert.equal(model.mock.callCount(), 0);
  const result = await ask(app, first);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal(result.json().passages[0].transcript, 'Bells rang.');
  assert.equal((await ask(app, first, {...payload, question: ' What happened? '})).body, result.body);
  assert.equal(model.mock.callCount(), 1);
  const both = await ask(app, first, {...payload, scope: 'both_endings'});
  assert.equal(both.json().passages[0].transcript, 'I boarded.');
  assert.equal((await ask(app, second)).body, result.body);
  assert.equal(model.mock.callCount(), 3);
  assert.equal((await app.inject({method: 'DELETE', url: first.url.slice(0, -4), headers: first.headers})).statusCode, 204);
  failure(await ask(app, first), 404, 'NOT_FOUND');
});

test('example requests use only the approved story, ignoring private session cookies', async t => {
  const model = t.mock.fn(async () => answer('me_95'));
  const app = setup(t, {askModel: model});
  const {headers} = await upload(app);
  const result = await ask(app, {url: example, headers});
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().passages[0].startSeconds, 32.77);
  const segments = model.mock.calls[0].arguments[1];
  assert.ok(!segments.some(s => s.speaker === 'me' && s.ending));
  assert.ok(segments.some(s => s.speaker === 'parent' && s.ending));
  assert.doesNotMatch(JSON.stringify(segments), /Bells/);
  await ask(app);
  assert.equal(model.mock.callCount(), 2);
});

test('invalid questions, source overrides and malformed bodies fail before retrieval', async t => {
  const model = t.mock.fn();
  const app = setup(t, {askModel: model});
  for (const input of [{...payload, transcript: 'invented'}, {...payload, question: ' '},
    {...payload, path: '/secret'}, {...payload, question: 'q'.repeat(5000)}, '{"question":']) {
    failure(await ask(app, {url: example, headers: {'content-type': 'application/json'}}, input), 400, 'INVALID_QUESTION');
  }
  assert.equal(model.mock.callCount(), 0);
});

test('no search calls in fixture mode, without credentials or with paid jobs disabled', async t => {
  const model = t.mock.fn();
  for (const config of [{fixtureMode: true, nodeEnv: 'development'}, {hasApiKey: () => false}, {maxLiveJobs: 0}]) {
    failure(await ask(setup(t, {...config, askModel: model})), 503, 'SEARCH_UNAVAILABLE');
  }
  assert.equal(model.mock.callCount(), 0);
});

test('a job still being transcribed cannot be searched', async t => {
  const model = t.mock.fn();
  const app = setup(t, {askModel: model, pipeline: {
    decodePair: async () => ({}), transcribe: () => new Promise(() => {}),
  }});
  failure(await ask(app, await upload(app)), 409, 'NOT_READY');
  assert.equal(model.mock.callCount(), 0);
});

test('duplicate searches cannot race and deletion aborts a pending request', async t => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const app = setup(t, {askModel: async (_question, _segments, signal) => {
    started(signal);
    return new Promise(() => {});
  }});
  const route = await upload(app);
  const pending = Promise.resolve(ask(app, route));
  const signal = await ready;
  failure(await ask(app, route), 409, 'ASK_IN_PROGRESS');
  const res = await app.inject({method: 'DELETE', url: route.url.slice(0, -4), headers: route.headers});
  assert.equal(res.statusCode, 204);
  assert.equal(signal.aborted, true);
  failure(await pending, 404, 'NOT_FOUND');
});

test('expiry during search discards the provider result and blocks retries', async t => {
  let time = 0;
  const model = t.mock.fn(async () => {
    time = 1000;
    return answer('me_0');
  });
  const app = setup(t, {askModel: model, now: () => time, ttlMs: 1000});
  const route = await upload(app);
  failure(await ask(app, route), 404, 'NOT_FOUND');
  failure(await ask(app, route), 404, 'NOT_FOUND');
  assert.equal(model.mock.callCount(), 1);
});

test('deadline aborts a hung model and permits a fresh attempt', async t => {
  let firstSignal;
  const app = setup(t, {askTimeoutMs: 20, askModel: async (_q, _segments, signal) => {
    if (firstSignal) return absent;
    firstSignal = signal;
    return new Promise(() => {});
  }});
  failure(await ask(app), 504, 'SEARCH_TIMEOUT');
  assert.equal(firstSignal.aborted, true);
  assert.equal((await ask(app)).json().status, 'unanswered');
});

test('malformed evidence and provider failures are safe, distinct and never cached', async t => {
  const logs = [];
  let calls = 0;
  const app = setup(t, {logError: line => logs.push(line), askModel: async () => {
    if (++calls === 1) return answer('me_4');
    if (calls === 2) throw new Error('secret details');
    return absent;
  }});
  const route = await upload(app);
  failure(await ask(app, route), 502, 'UNVERIFIED_EVIDENCE');
  const failed = await ask(app, route);
  failure(failed, 503, 'SEARCH_UNAVAILABLE');
  assert.doesNotMatch(failed.body, /secret|Bells|What happened/);
  assert.deepEqual(logs, []);
  assert.equal((await ask(app, route)).json().status, 'unanswered');
});

test('the paid search limit spans both routes, ignores forwarding headers and recovers after one minute', async t => {
  let time = 0;
  const model = t.mock.fn(async () => absent);
  const app = setup(t, {askModel: model, now: () => time});
  const route = await upload(app);
  for (let n = 0; n < 8; n++) assert.equal((await ask(app)).statusCode, 200);
  route.headers['x-forwarded-for'] = '192.0.2.5';
  failure(await ask(app, route), 429, 'RATE_LIMITED');
  assert.equal(model.mock.callCount(), 8);
  time += 60_000;
  assert.equal((await ask(app, route)).statusCode, 200);
});
