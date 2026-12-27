import {spawn} from 'node:child_process';
import {timingSafeEqual} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
export const MIN_DURATION_SECONDS = 1;
export const MAX_DURATION_SECONDS = 120;
export const SAMPLE_RATE = 16_000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2; // 16-bit mono PCM
export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_PCM_BYTES = 5_000_000;

export class AudioError extends Error {
  constructor(code, message, statusCode = 400, retryable = false) {
    super(message);
    this.name = 'AudioError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export function buildWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(BYTES_PER_SECOND, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function defaultRunFfmpeg(inputPath, {timeoutMs, maxPcmBytes, ffmpegBin}) {
  const args = [
    '-v', 'error',
    '-nostdin',
    '-protocol_whitelist', 'file,pipe',
    '-i', inputPath,
    '-map', '0:a:0',
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-t', String(MAX_DURATION_SECONDS + 1),
    '-f', 's16le',
    'pipe:1',
  ];

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    let timedOut = false;
    let overflowed = false;

    let child;
    try {
      child = spawn(ffmpegBin, args, {stdio: ['ignore', 'pipe', 'ignore']});
    } catch (err) {
      if (err?.code === 'ENOENT') {
        reject(new AudioError('FFMPEG_MISSING', 'Audio decoder is unavailable on this server.', 500, false));
      } else {
        reject(new AudioError('FFMPEG_UNAVAILABLE', 'Audio decoder could not be started on this server.', 500, false));
      }
      return;
    }

    const finish = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(buf);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on('data', chunk => {
      total += chunk.length;
      if (total > maxPcmBytes) {
        overflowed = true;
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    });

    child.on('error', err => {
      if (err?.code === 'ENOENT') {
        finish(new AudioError('FFMPEG_MISSING', 'Audio decoder is unavailable on this server.', 500, false));
      } else {
        finish(new AudioError('FFMPEG_UNAVAILABLE', 'Audio decoder could not be started on this server.', 500, false));
      }
    });

    child.on('close', code => {
      if (timedOut) {
        finish(new AudioError('AUDIO_TIMEOUT', 'Audio decode timed out.', 400, false));
      } else if (overflowed) {
        finish(new AudioError('AUDIO_TOO_LONG', 'Choose a complete take of 1-120 seconds. Aim for 45-90.', 400, false));
      } else if (code !== 0) {
        finish(new AudioError('AUDIO_DECODE_FAILED', 'Audio decode failed. Check the recording format.', 415, false));
      } else {
        finish(null, Buffer.concat(chunks, total));
      }
    });
  });
}

function buffersEqual(a, b) {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Decode an uploaded audio Buffer to a 16 kHz mono WAV analysis copy.
 * Uses an ephemeral private temp file (fixed internal name) so seeking formats
 * like M4A/MP4 decode reliably, and always deletes the temp directory in finally.
 */
export async function decodeTakeBuffer(
  input,
  {
    maxBytes = MAX_AUDIO_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxPcmBytes = DEFAULT_MAX_PCM_BYTES,
    ffmpegBin = process.env.FFMPEG_PATH || 'ffmpeg',
    runFfmpeg = defaultRunFfmpeg,
    signal,
  } = {},
) {
  if (!Buffer.isBuffer(input) || input.length === 0) {
    throw new AudioError('INVALID_REQUEST', 'Recording must not be empty.', 400, false);
  }
  if (input.length >= maxBytes) {
    throw new AudioError('FILE_TOO_LARGE', 'Each recording must be under 64 MB.', 413, false);
  }
  if (signal?.aborted) {
    throw new AudioError('JOB_CANCELLED', 'Processing was cancelled.', 400, false);
  }

  const dir = await mkdtemp(join(tmpdir(), 'palat-ke-'));
  const inputPath = join(dir, 'take.bin');
  try {
    await writeFile(inputPath, input, {mode: 0o600});
    const pcm = await runFfmpeg(inputPath, {timeoutMs, maxPcmBytes, ffmpegBin});
    if (!Buffer.isBuffer(pcm) || pcm.length === 0 || pcm.length % 2 !== 0) {
      throw new AudioError('AUDIO_DECODE_FAILED', 'Audio decode produced invalid samples.', 415, false);
    }
    const duration = pcm.length / BYTES_PER_SECOND;
    if (duration < MIN_DURATION_SECONDS || duration > MAX_DURATION_SECONDS) {
      throw new AudioError(
        'AUDIO_DURATION',
        'Choose a complete take of 1-120 seconds. Aim for 45-90.',
        400,
        false,
      );
    }
    return {duration, audio: buildWav(pcm)};
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

export async function decodePair(meBuffer, parentBuffer, opts = {}) {
  const me = await decodeTakeBuffer(meBuffer, opts);
  const parent = await decodeTakeBuffer(parentBuffer, opts);
  if (buffersEqual(me.audio, parent.audio)) {
    throw new AudioError('DUPLICATE_RECORDING', 'Choose two independent recordings.', 400, false);
  }
  return {me, parent};
}
