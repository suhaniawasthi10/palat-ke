import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {statSync} from 'node:fs';
import {
  AudioError,
  BYTES_PER_SECOND,
  SAMPLE_RATE,
  buildWav,
  decodePair,
  decodeTakeBuffer,
} from './audio.mjs';

function makePcm(seconds, fillByte = 1) {
  return Buffer.alloc(Math.round(seconds * BYTES_PER_SECOND), fillByte);
}

test('buildWav writes a valid 16 kHz mono 16-bit RIFF header', () => {
  const pcm = makePcm(1, 0x05);
  const wav = buildWav(pcm);
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), SAMPLE_RATE);
  assert.equal(wav.readUInt32LE(28), BYTES_PER_SECOND);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
});

test('decodeTakeBuffer writes to private temp file, decodes, and cleans up', async () => {
  let seenPath = null;
  let seenMode = null;
  const result = await decodeTakeBuffer(Buffer.from('fake-m4a-bytes'), {
    runFfmpeg: async path => {
      seenPath = path;
      seenMode = statSync(path).mode & 0o777;
      return makePcm(2.5, 0x02);
    },
  });

  assert.equal(result.duration, 2.5);
  assert.equal(result.audio.length, 44 + 2.5 * BYTES_PER_SECOND);
  assert.ok(seenPath && seenPath.endsWith('take.bin'));
  assert.equal(seenMode, 0o600);
  // Temp file must be removed after decoding.
  assert.equal(statSync(seenPath, {throwIfNoEntry: false}), undefined);
});

test('decodeTakeBuffer validates bounds, empties, failures, and cleans up on error', async () => {
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.alloc(0)),
    err => err instanceof AudioError && err.code === 'INVALID_REQUEST' && err.statusCode === 400,
  );
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.alloc(1024, 1), {maxBytes: 1024}),
    err => err instanceof AudioError && err.code === 'FILE_TOO_LARGE' && err.statusCode === 413,
  );

  // Too short (< 1s)
  let shortPath = null;
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.from('tiny'), {
      runFfmpeg: async p => {
        shortPath = p;
        return makePcm(0.5);
      },
    }),
    err => err instanceof AudioError && err.code === 'AUDIO_DURATION',
  );
  assert.equal(statSync(shortPath, {throwIfNoEntry: false}), undefined);

  // Too long (> 120s)
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.from('long'), {runFfmpeg: async () => makePcm(120.5)}),
    err => err instanceof AudioError && err.code === 'AUDIO_DURATION',
  );

  // Decoder failure still cleans up
  let failPath = null;
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.from('corrupt'), {
      runFfmpeg: async p => {
        failPath = p;
        throw new AudioError('AUDIO_DECODE_FAILED', 'bad audio', 415, false);
      },
    }),
    err => err instanceof AudioError && err.code === 'AUDIO_DECODE_FAILED' && err.statusCode === 415,
  );
  assert.equal(statSync(failPath, {throwIfNoEntry: false}), undefined);
});

test('decodePair rejects identical decoded audio and returns independent takes', async () => {
  let call = 0;
  await assert.rejects(
    () => decodePair(Buffer.from('a'), Buffer.from('b'), {runFfmpeg: async () => makePcm(2, 0x07)}),
    err => err instanceof AudioError && err.code === 'DUPLICATE_RECORDING',
  );

  const pair = await decodePair(Buffer.from('a'), Buffer.from('b'), {
    runFfmpeg: async () => makePcm(call++ === 0 ? 2 : 3, call),
  });
  assert.equal(pair.me.duration, 2);
  assert.equal(pair.parent.duration, 3);
  assert.notDeepEqual(pair.me.audio, pair.parent.audio);
});

test('decodeTakeBuffer maps missing or blocked ffmpeg binary to AudioError 500', async () => {
  await assert.rejects(
    () => decodeTakeBuffer(Buffer.from('abc'), {ffmpegBin: 'definitely-not-a-real-ffmpeg-binary'}),
    err =>
      err instanceof AudioError &&
      (err.code === 'FFMPEG_MISSING' || err.code === 'FFMPEG_UNAVAILABLE') &&
      err.statusCode === 500,
  );
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'}).status === 0;
test('real ffmpeg round-trips a generated WAV buffer', {skip: !hasFfmpeg}, async () => {
  const wav = buildWav(makePcm(1.5, 0x00));
  const out = await decodeTakeBuffer(wav);
  assert.equal(out.duration, 1.5);
  assert.equal(out.audio.length, wav.length);
});
