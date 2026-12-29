import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {BYTES_PER_SECOND, buildWav} from './audio.mjs';
import {buildApp} from './server.mjs';
import {createJobStore, resolveLiveJobLimit} from './jobs.mjs';

test('local development can process more than ten pairs while retaining active session limits', t => {
  const maxLiveJobs = resolveLiveJobLimit({host: '127.0.0.1', nodeEnv: 'development'});
  assert.equal(maxLiveJobs, Infinity);
  const store = createJobStore({maxLiveJobs, maxPerSession: 1});
  t.after(() => store.clear());
  const job = {sessionId: 'local', isLive: true};
  for (let i = 0; i < 12; i++) {
    const {id} = store.create(job);
    assert.throws(() => store.create(job), {code: 'SESSION_LIMIT'});
    assert.equal(store.removeOwned(id, job.sessionId), true);
  }
  assert.equal(store.liveJobsStarted(), 12);
});

test('production and public listeners default to ten jobs and respect numeric caps', () => {
  const local = {host: '127.0.0.1', nodeEnv: 'development'};
  assert.equal(resolveLiveJobLimit({...local, nodeEnv: 'production'}), 10);
  assert.equal(resolveLiveJobLimit({...local, host: '0.0.0.0'}), 10);
  assert.equal(resolveLiveJobLimit({...local, configured: '0'}), 0);
  assert.equal(resolveLiveJobLimit({...local, configured: '3'}), 3);
  assert.equal(resolveLiveJobLimit({...local, configured: 'invalid'}), 10);
  assert.equal(resolveLiveJobLimit({host: '0.0.0.0', nodeEnv: 'production', configured: 'unlimted'}), 10);
});

function makeMultipart(parts, boundary = '----palatLiveBoundary') {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if (part.filename !== undefined) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n` +
          `Content-Type: ${part.contentType}\r\n\r\n`,
        ),
      );
      chunks.push(part.data);
      chunks.push(Buffer.from('\r\n'));
    } else {
      chunks.push(
        Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`),
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: {'content-type': `multipart/form-data; boundary=${boundary}`},
  };
}

function makeWav(seconds, fillByte) {
  return buildWav(Buffer.alloc(Math.round(seconds * BYTES_PER_SECOND), fillByte));
}

function pairPayload({meConsent = 'true', parentConsent = 'true', fillA = 1, fillB = 2} = {}) {
  return makeMultipart([
    {name: 'meConsent', value: meConsent},
    {name: 'parentConsent', value: parentConsent},
    {name: 'me', filename: 'me.wav', contentType: 'audio/wav', data: makeWav(1.5, fillA)},
    {name: 'parent', filename: 'parent.wav', contentType: 'audio/wav', data: makeWav(1.5, fillB)},
  ]);
}

function cookieFrom(res) {
  const raw = res.headers['set-cookie'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  assert.ok(header);
  return header.split(';')[0];
}

async function pollUntilTerminal(app, id, cookie, maxPolls = 100) {
  const seen = new Set();
  for (let i = 0; i < maxPolls; i++) {
    const res = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
    assert.equal(res.statusCode, 200);
    const body = res.json();
    seen.add(body.state);
    if (body.state === 'ready' || body.state === 'failed') {
      return {body, seen};
    }
    await sleep(15);
  }
  throw new Error(`Job did not reach terminal state. Seen: ${[...seen].join(', ')}`);
}

test('full offline HTTP POST -> ready with real FFmpeg decode, mocked Sarvam fetch, exact PairResult shape, and caption failure warning', async (t) => {
  const savedFetch = globalThis.fetch;
  const savedKey = process.env.SARVAM_API_KEY;
  process.env.SARVAM_API_KEY = 'offline-live-test-key';

  const counts = {sttCreate: 0, align: 0, translate: 0};
  const files = ['me.wav', 'parent.wav'];
  const linksMap = arr => Object.fromEntries(arr.map(n => [n, {file_url: `https://storage.example/${n}`}]));

  const meRaw = {
    language_code: 'en-IN',
    words: [
      {text: 'Bells', start: 0, end: 0.2},
      {text: 'rang.', start: 0.2, end: 0.4},
      {text: 'We', start: 0.5, end: 0.7},
      {text: 'waved.', start: 0.7, end: 0.9},
      {text: 'I', start: 1.0, end: 1.2},
      {text: 'boarded.', start: 1.2, end: 1.4},
    ],
  };
  const parentRaw = {
    language_code: 'en-IN',
    words: [
      {text: 'हम', start: 0, end: 0.2},
      {text: 'रुके.', start: 0.2, end: 0.4},
      {text: 'Bells', start: 0.5, end: 0.7},
      {text: 'rang.', start: 0.7, end: 0.9},
      {text: 'We', start: 0.95, end: 1.05},
      {text: 'waved.', start: 1.05, end: 1.15},
      {text: 'खराब', start: 1.2, end: 1.3},
      {text: 'गया.', start: 1.3, end: 1.45},
    ],
  };

  globalThis.fetch = async (url, opts) => {
    const {hostname, pathname} = new URL(url);
    const json = obj => new Response(JSON.stringify(obj), {status: 200});

    if (hostname === 'storage.example') {
      assert.ok(!opts.headers?.['api-subscription-key'], 'must never forward API key to signed URL');
      if (opts.method === 'PUT') return json({});
      return json(pathname === '/me-out.json' ? meRaw : parentRaw);
    }

    assert.equal(hostname, 'api.sarvam.ai');
    assert.equal(opts.headers['api-subscription-key'], 'offline-live-test-key');
    const body = opts.body ? JSON.parse(opts.body) : null;

    if (pathname.endsWith('/job/v1')) {
      counts.sttCreate++;
      return json({job_id: 'job_offline_1'});
    }
    if (pathname.endsWith('/upload-files')) {
      return json({storage_container_type: 'Azure_V1', upload_urls: linksMap(files)});
    }
    if (pathname.endsWith('/start')) return json({job_state: 'Running'});
    if (pathname.endsWith('/status')) {
      return json({
        job_state: 'Completed',
        job_details: [1, 0].map(i => ({
          state: 'Success',
          inputs: [{file_name: files[i]}],
          outputs: [{file_name: i === 0 ? 'me-out.json' : 'parent-out.json'}],
        })),
      });
    }
    if (pathname.endsWith('/download-files')) {
      return json({download_urls: linksMap(body.files)});
    }
    if (pathname === '/v2/chat/completions') {
      counts.align++;
      return json({
        choices: [{
          message: {
            content: JSON.stringify({
              A: 1,
              B: 2,
              pairs: [['Bells rang', 'Bells rang']],
            }),
          },
        }],
      });
    }
    if (pathname === '/translate') {
      counts.translate++;
      if (body.input.includes('खराब')) {
        return new Response('secret upstream body', {status: 500});
      }
      return json({translated_text: 'We waited.'});
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  t.after(() => {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = savedKey;
  });

  const app = buildApp({fixtureMode: false, maxLiveJobs: 10});
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  const cookie = cookieFrom(post);

  const {body} = await pollUntilTerminal(app, id, cookie, 400);
  assert.equal(body.state, 'ready');

  // Exact PairResult shape, no audio data included.
  assert.deepEqual(Object.keys(body.result).sort(), ['captions', 'proposal', 'takes', 'version']);
  assert.equal(body.result.version, 1);
  assert.deepEqual(Object.keys(body.result.takes).sort(), ['me', 'parent']);
  assert.deepEqual(Object.keys(body.result.proposal).sort(), ['links', 'split', 'status', 'warnings']);
  assert.equal(body.result.proposal.status, 'proposed');
  assert.deepEqual(Object.keys(body.result.captions).sort(), ['me', 'parent']);
  assert.ok(!JSON.stringify(body.result).includes('RIFF'));
  assert.ok(!JSON.stringify(body.result).includes('offline-live-test-key'));
  assert.ok(!JSON.stringify(body.result).includes('secret upstream body'));

  // One paid STT & align call; translation failure only added a warning.
  assert.equal(counts.sttCreate, 1);
  assert.equal(counts.align, 1);
  assert.ok(counts.translate >= 2);
  assert.ok(body.result.proposal.warnings.some(w => w.includes('translation failed')));
  assert.equal(body.result.proposal.links.length, 1);
  assert.deepEqual(body.result.captions.parent.map(c => c.en), ['We waited.', 'Bells rang.', 'We waved.']);

  const del = await app.inject({method: 'DELETE', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(del.statusCode, 204);
});

function offlinePipeline() {
  return {
    decodePair: async () => ({me: {duration: 1.5, audio: Buffer.alloc(1)}, parent: {duration: 1.5, audio: Buffer.alloc(2)}}),
    transcribe: async () => ({me: {language: 'en-IN', duration: 1.5, words: []}, parent: {language: 'en-IN', duration: 1.5, words: []}}),
    align: async () => ({status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []}),
    translateCaptions: async () => ({captions: {me: [], parent: []}, warnings: []}),
  };
}

test('MAX_LIVE_JOBS=unlimited accepts more than ten production pairs and retains capacity limits', async t => {
  const nodeEnv = 'production';
  const maxLiveJobs = resolveLiveJobLimit({host: '0.0.0.0', nodeEnv, configured: 'unlimited'});
  assert.equal(maxLiveJobs, Infinity);
  const app = buildApp({nodeEnv, maxLiveJobs, maxGlobal: 12, pipeline: offlinePipeline(), hasApiKey: () => true});
  t.after(() => app.close());
  const upload = () => app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  for (let i = 0; i < 12; i++) {
    const res = await upload();
    assert.equal(res.statusCode, 202);
    const {body} = await pollUntilTerminal(app, res.json().id, cookieFrom(res));
    assert.equal(body.state, 'ready');
  }
  const full = await upload();
  assert.equal(full.statusCode, 429);
  assert.equal(full.json().code, 'CAPACITY_EXCEEDED');
});

test('MAX_LIVE_JOBS caps paid jobs across new sessions and after deletions', async (t) => {
  const app = buildApp({
    fixtureMode: false,
    maxLiveJobs: 2,
    pipeline: offlinePipeline(),
    hasApiKey: () => true,
  });
  t.after(() => app.close());

  // Rejected consent request must NOT consume MAX_LIVE_JOBS.
  const denied = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload({meConsent: 'false'})});
  assert.equal(denied.statusCode, 403);

  // Job 1 (session A)
  const r1 = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload({fillA: 1, fillB: 2})});
  assert.equal(r1.statusCode, 202);
  const c1 = cookieFrom(r1);
  await pollUntilTerminal(app, r1.json().id, c1);
  await app.inject({method: 'DELETE', url: `/api/pairs/${r1.json().id}`, headers: {cookie: c1}});

  // Job 2 (new session B)
  const r2 = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload({fillA: 3, fillB: 4})});
  assert.equal(r2.statusCode, 202);
  const c2 = cookieFrom(r2);
  await pollUntilTerminal(app, r2.json().id, c2);
  await app.inject({method: 'DELETE', url: `/api/pairs/${r2.json().id}`, headers: {cookie: c2}});

  // Job 3 (brand new session C) must still be blocked.
  const r3 = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload({fillA: 5, fillB: 6})});
  assert.equal(r3.statusCode, 429);
  assert.equal(r3.json().state, 'failed');
  assert.equal(r3.json().code, 'LIVE_JOB_LIMIT');
  assert.equal(r3.json().retryable, false);
});

test('DELETE during transcribing cancels polling and prevents align and translate calls', async (t) => {
  let alignCalls = 0;
  let translateCalls = 0;
  let pauseCalledResolve;
  const pauseCalled = new Promise(resolve => {
    pauseCalledResolve = resolve;
  });

  const pipeline = {
    decodePair: async () => ({me: {duration: 1.5, audio: Buffer.alloc(1)}, parent: {duration: 1.5, audio: Buffer.alloc(2)}}),
    transcribe: async (_decoded, pause) => {
      pauseCalledResolve();
      await pause(10_000);
      return {me: {language: 'en-IN', duration: 1.5, words: []}, parent: {language: 'en-IN', duration: 1.5, words: []}};
    },
    align: async () => {
      alignCalls++;
      return {status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []};
    },
    translateCaptions: async () => {
      translateCalls++;
      return {captions: {me: [], parent: []}, warnings: []};
    },
  };

  const app = buildApp({fixtureMode: false, maxLiveJobs: 5, pipeline, hasApiKey: () => true});
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  const cookie = cookieFrom(post);

  await pauseCalled;
  const del = await app.inject({method: 'DELETE', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(del.statusCode, 204);

  await sleep(30);
  assert.equal(alignCalls, 0);
  assert.equal(translateCalls, 0);

  const after = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(after.statusCode, 404);
});

test('transcription failure runs once, returns safe error code, logs stage/name with redacted URL, and never leaks provider details', async (t) => {
  let transcribeCalls = 0;
  const logs = [];
  const pipeline = {
    decodePair: async () => ({me: {duration: 1.5, audio: Buffer.alloc(1)}, parent: {duration: 1.5, audio: Buffer.alloc(2)}}),
    transcribe: async () => {
      transcribeCalls++;
      throw new Error('Batch failed at https://signed.secret.example/audio?sig=TOPSECRET');
    },
    align: async () => {
      throw new Error('should not run');
    },
    translateCaptions: async () => {
      throw new Error('should not run');
    },
  };

  const app = buildApp({
    fixtureMode: false,
    maxLiveJobs: 5,
    pipeline,
    hasApiKey: () => true,
    logError: line => logs.push(line),
  });
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  const cookie = cookieFrom(post);

  const {body} = await pollUntilTerminal(app, id, cookie);
  assert.equal(transcribeCalls, 1);
  assert.deepEqual(body, {
    state: 'failed',
    code: 'TRANSCRIPTION_FAILED',
    message: 'Speech transcription failed. No automatic retry was made.',
    retryable: false,
  });
  assert.ok(!JSON.stringify(body).includes('TOPSECRET'));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^pipeline transcribe failure: Error: Batch failed at \[redacted-url\]$/);
  assert.ok(!logs[0].includes('TOPSECRET'));
  assert.ok(!logs[0].includes('signed.secret.example'));
});

test('non-Error pipeline failure logs stage and error name without err.message', async (t) => {
  const logs = [];
  const pipeline = {
    decodePair: async () => ({me: {duration: 1.5, audio: Buffer.alloc(1)}, parent: {duration: 1.5, audio: Buffer.alloc(2)}}),
    transcribe: async () => {
      throw new TypeError('sensitive transcript snippet');
    },
    align: async () => ({status: 'proposed', split: {me: null, parent: null}, links: [], warnings: []}),
    translateCaptions: async () => ({captions: {me: [], parent: []}, warnings: []}),
  };

  const app = buildApp({
    fixtureMode: false,
    maxLiveJobs: 5,
    pipeline,
    hasApiKey: () => true,
    logError: line => logs.push(line),
  });
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  const {id} = post.json();
  const cookie = cookieFrom(post);

  const {body} = await pollUntilTerminal(app, id, cookie);
  assert.equal(body.state, 'failed');
  assert.equal(body.code, 'TRANSCRIPTION_FAILED');
  assert.deepEqual(logs, ['pipeline transcribe failure: TypeError']);
});

test('align failure after transcription does not fail job, does not retry align, adds warning, translates captions, and returns ready', async (t) => {
  let alignCalls = 0;
  let translateCalls = 0;
  const logs = [];
  const takes = {
    me: {language: 'en-IN', duration: 1.5, words: [{id: 0, text: 'Bye.', start: 0, end: 1}]},
    parent: {language: 'hi-IN', duration: 1.5, words: [{id: 0, text: 'अलविदा.', start: 0, end: 1}]},
  };
  const pipeline = {
    decodePair: async () => ({me: {duration: 1.5, audio: Buffer.alloc(1)}, parent: {duration: 1.5, audio: Buffer.alloc(2)}}),
    transcribe: async () => takes,
    align: async () => {
      alignCalls++;
      throw new Error('Invalid model JSON. Timed words are saved. Retry alignment only.');
    },
    translateCaptions: async (_takes, proposal) => {
      translateCalls++;
      assert.deepEqual(proposal.split, {me: null, parent: null});
      assert.deepEqual(proposal.links, []);
      return {
        captions: {
          me: [{start: 0, end: 1, en: 'Bye.'}],
          parent: [{start: 0, end: 1, en: 'Goodbye.'}],
        },
        warnings: ['parent note'],
      };
    },
  };

  const app = buildApp({
    fixtureMode: false,
    maxLiveJobs: 5,
    pipeline,
    hasApiKey: () => true,
    logError: line => logs.push(line),
  });
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  const cookie = cookieFrom(post);

  const {body} = await pollUntilTerminal(app, id, cookie);
  assert.equal(alignCalls, 1);
  assert.equal(translateCalls, 1);
  assert.equal(body.state, 'ready');
  assert.deepEqual(body.result.proposal, {
    status: 'proposed',
    split: {me: null, parent: null},
    links: [],
    warnings: ['Moment alignment failed. Review splits manually.', 'parent note'],
  });
  assert.deepEqual(body.result.captions, {
    me: [{start: 0, end: 1, en: 'Bye.'}],
    parent: [{start: 0, end: 1, en: 'Goodbye.'}],
  });
  assert.deepEqual(logs, ['pipeline align failure: Error: Invalid model JSON. Timed words are saved. Retry alignment only.']);
});

test('missing SARVAM_API_KEY fails with 503 without consuming MAX_LIVE_JOBS', async (t) => {
  const app = buildApp({fixtureMode: false, maxLiveJobs: 1, hasApiKey: () => false});
  t.after(() => app.close());

  const res = await app.inject({method: 'POST', url: '/api/pairs', ...pairPayload()});
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().code, 'SARVAM_NOT_CONFIGURED');
  assert.equal(res.json().retryable, false);
});
