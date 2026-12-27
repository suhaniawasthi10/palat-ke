import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {buildApp, SESSION_COOKIE} from './server.mjs';

const fixture = JSON.parse(readFileSync(new URL('../shared/fixture.json', import.meta.url), 'utf8'));

function makeMultipart(parts, boundary = '----palatTestBoundary') {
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
      chunks.push(Buffer.isBuffer(part.data) ? part.data : Buffer.from(part.data));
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

function validPair({meData = Buffer.from('RIFF-me-audio'), parentData = Buffer.from('RIFF-parent-audio'), meConsent = 'true', parentConsent = 'true', contentType = 'audio/wav', meName = 'me.wav', parentName = 'parent.wav'} = {}) {
  const parts = [];
  if (meConsent !== null) parts.push({name: 'meConsent', value: meConsent});
  if (parentConsent !== null) parts.push({name: 'parentConsent', value: parentConsent});
  parts.push({name: 'me', filename: meName, contentType, data: meData});
  parts.push({name: 'parent', filename: parentName, contentType, data: parentData});
  return makeMultipart(parts);
}

function extractCookie(res) {
  const raw = res.headers['set-cookie'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  assert.ok(header, 'expected Set-Cookie header');
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=Lax/i);
  return header.split(';')[0];
}

test('fixture mode steps through queued -> transcribing -> aligning -> translating -> ready and deletes cleanly', async (t) => {
  const app = buildApp({fixtureMode: true, fixtureStepMs: 30});
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...validPair()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  assert.match(id, /^[A-Za-z0-9_-]{16,64}$/);
  const cookie = extractCookie(post);

  const seen = new Set();
  let readyBody = null;
  for (let i = 0; i < 20; i++) {
    const get = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
    assert.equal(get.statusCode, 200);
    const body = get.json();
    seen.add(body.state);
    if (body.state === 'ready') {
      readyBody = body;
      break;
    }
    await sleep(20);
  }

  assert.ok(seen.has('queued'), `expected queued in ${[...seen]}`);
  assert.ok(seen.has('transcribing'), `expected transcribing in ${[...seen]}`);
  assert.ok(seen.has('aligning'), `expected aligning in ${[...seen]}`);
  assert.ok(seen.has('translating'), `expected translating in ${[...seen]}`);
  assert.deepEqual(readyBody, fixture);

  // Another session cannot read or delete this job.
  const otherCookie = `${SESSION_COOKIE}=${'x'.repeat(32)}`;
  const otherGet = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie: otherCookie}});
  assert.equal(otherGet.statusCode, 404);
  assert.equal(otherGet.json().state, 'failed');
  const otherDel = await app.inject({method: 'DELETE', url: `/api/pairs/${id}`, headers: {cookie: otherCookie}});
  assert.equal(otherDel.statusCode, 404);
  const noCookieGet = await app.inject({method: 'GET', url: `/api/pairs/${id}`});
  assert.equal(noCookieGet.statusCode, 404);

  // Owning session deletes and subsequent GET returns 404.
  const del = await app.inject({method: 'DELETE', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(del.statusCode, 204);
  const afterDel = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(afterDel.statusCode, 404);
  assert.equal(afterDel.json().state, 'failed');
});

test('consent validation rejects missing or non-true consent with 403', async (t) => {
  const app = buildApp({fixtureMode: true, fixtureStepMs: 10});
  t.after(() => app.close());

  for (const opts of [
    {meConsent: 'false', parentConsent: 'true'},
    {meConsent: 'true', parentConsent: 'yes'},
    {meConsent: null, parentConsent: 'true'},
    {meConsent: 'true', parentConsent: null},
  ]) {
    const res = await app.inject({method: 'POST', url: '/api/pairs', ...validPair(opts)});
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().state, 'failed');
    assert.equal(res.json().code, 'CONSENT_REQUIRED');
  }
});

test('rejects invalid input (400), unsupported media (415), and oversized files (413)', async (t) => {
  const app = buildApp({fixtureMode: true, fixtureStepMs: 10, maxFileBytes: 1024});
  t.after(() => app.close());

  // Non-multipart
  const nonMulti = await app.inject({method: 'POST', url: '/api/pairs', payload: {a: 1}});
  assert.equal(nonMulti.statusCode, 400);
  assert.equal(nonMulti.json().state, 'failed');

  // Missing parent file
  const missing = makeMultipart([
    {name: 'meConsent', value: 'true'},
    {name: 'parentConsent', value: 'true'},
    {name: 'me', filename: 'me.wav', contentType: 'audio/wav', data: Buffer.from('abc')},
  ]);
  const resMissing = await app.inject({method: 'POST', url: '/api/pairs', ...missing});
  assert.equal(resMissing.statusCode, 400);

  // Empty file
  const resEmpty = await app.inject({method: 'POST', url: '/api/pairs', ...validPair({meData: Buffer.alloc(0)})});
  assert.equal(resEmpty.statusCode, 400);

  // Identical files
  const same = Buffer.from('identical-bytes');
  const resSame = await app.inject({method: 'POST', url: '/api/pairs', ...validPair({meData: same, parentData: same})});
  assert.equal(resSame.statusCode, 400);
  assert.equal(resSame.json().code, 'DUPLICATE_RECORDING');

  // Unsupported media
  const resBadMime = await app.inject({
    method: 'POST',
    url: '/api/pairs',
    ...validPair({contentType: 'text/plain', meName: 'me.txt', parentName: 'parent.txt'}),
  });
  assert.equal(resBadMime.statusCode, 415);
  assert.equal(resBadMime.json().code, 'UNSUPPORTED_MEDIA');

  // Oversized file
  const resBig = await app.inject({
    method: 'POST',
    url: '/api/pairs',
    ...validPair({meData: Buffer.alloc(2048, 1)}),
  });
  assert.equal(resBig.statusCode, 413);
  assert.equal(resBig.json().code, 'FILE_TOO_LARGE');

  // octet-stream with valid audio extension is accepted
  const resOctet = await app.inject({
    method: 'POST',
    url: '/api/pairs',
    ...validPair({contentType: 'application/octet-stream', meName: 'me.m4a', parentName: 'parent.m4a'}),
  });
  assert.equal(resOctet.statusCode, 202);
});

test('expired jobs return 404 with failed shape', async (t) => {
  let clock = 1_000_000;
  const app = buildApp({fixtureMode: true, fixtureStepMs: 500, ttlMs: 1000, now: () => clock, sweepIntervalMs: 0});
  t.after(() => app.close());

  const post = await app.inject({method: 'POST', url: '/api/pairs', ...validPair()});
  assert.equal(post.statusCode, 202);
  const {id} = post.json();
  const cookie = extractCookie(post);

  const ok = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(ok.statusCode, 200);

  clock += 1001;
  const expired = await app.inject({method: 'GET', url: `/api/pairs/${id}`, headers: {cookie}});
  assert.equal(expired.statusCode, 404);
  assert.equal(expired.json().state, 'failed');
});

test('fixture mode is disabled when NODE_ENV=production', async (t) => {
  const app = buildApp({fixtureMode: true, nodeEnv: 'production', hasApiKey: () => false});
  t.after(() => app.close());

  const res = await app.inject({method: 'POST', url: '/api/pairs', ...validPair()});
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().state, 'failed');
  assert.equal(res.json().code, 'SARVAM_NOT_CONFIGURED');
});
