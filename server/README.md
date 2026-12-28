# Palat Ke · Server

HTTP backend for the **Create your own** flow. Plain ESM `.mjs` on Fastify, keeping all job state in memory with no database.

## Setup

- **Node.js:** `>=20` (`package.json` `engines`; Node 22+ recommended for `cookie@2.0.2`)
- **FFmpeg:** installed on `PATH` (or override via `FFMPEG_PATH`)
- Install dependencies from this directory:

```sh
cd server
npm install
```

## Run commands

**Fixture mode** (no API key or paid calls; returns `shared/fixture.json` after stepping through `queued` → `transcribing` → `aligning` → `translating` → `ready`):

```sh
cd server
FIXTURE_MODE=true node index.mjs
```

**Live mode** (reads `SARVAM_API_KEY` from the repo root's ignored `.env`):

```sh
cd server
node --env-file=../.env index.mjs
```

**Offline tests** (from repo root):

```sh
node --test server/*.test.mjs
```

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | Listen port |
| `HOST` | `127.0.0.1` | Listen address |
| `NODE_ENV` | `development` | In `production`, `FIXTURE_MODE` is disabled and cookies set `Secure` |
| `FIXTURE_MODE` | `false` | Enables fixture mode when strictly `'true'` and `NODE_ENV !== 'production'` |
| `FIXTURE_STEP_MS` | `750` | Delay in ms per fixture stage |
| `MAX_LIVE_JOBS` | Unlimited for local development, `10` otherwise | Process-wide cap on paid jobs. Set a nonnegative integer to override it, including `0` to disable paid jobs. |
| `SARVAM_API_KEY` | *(unset)* | Required in live mode; server returns `503 SARVAM_NOT_CONFIGURED` if missing |
| `FFMPEG_PATH` | `ffmpeg` | Optional path to FFmpeg binary |

## Endpoints

All errors return `{ "state": "failed", "code": "...", "message": "...", "retryable": <boolean> }` (`retryable` is `true` only for `CAPACITY_EXCEEDED` and `SESSION_LIMIT`, otherwise `false`).

- **`POST /api/pairs`** — `multipart/form-data` with file parts `me`, `parent` and string fields `meConsent`, `parentConsent` (both strictly `'true'`). Sets an `HttpOnly; SameSite=Lax; Path=/` cookie (`palat_session`) and returns `202` `{ "id": "<opaque-id>" }`.
  - Status codes: `403` missing consent, `400` invalid/empty/duplicate input, `413` oversized file, `415` unsupported media, `429` capacity/session/`LIVE_JOB_LIMIT`, `503` missing `SARVAM_API_KEY`.
- **`GET /api/pairs/:id`** — requires the owning session cookie. Returns `200` `Job` (`queued` | `transcribing` | `aligning` | `translating` | `ready` | `failed`) or `404`.
- **`DELETE /api/pairs/:id`** — requires the owning session cookie. Aborts active processing, discards job data, and returns `204` or `404`.

If alignment fails after transcription succeeds, the job does **not** fail or retry alignment; it continues with `split: { me: null, parent: null }`, `links: []`, and a warning, translates captions, and returns `ready`.

## Limits

- **File size:** `< 64 MB` (`64 * 1024 * 1024` bytes) per recording
- **Multipart:** `files: 2`, `fields: 4`, `fieldSize: 64`, `parts: 6`
- **Formats:** `.wav`, `.mp3`, `.m4a`, `.mp4`, `.webm`, `.ogg`, `.opus`, `.aac`, `.flac` (plus matching audio MIME types; `video/webm`, `video/mp4`, `application/ogg`; `application/octet-stream` only with a supported extension)
- **Decoded audio:** `1–120` seconds, 16 kHz mono 16-bit PCM, `30000` ms FFmpeg timeout, `5000000` byte PCM buffer cap; identical decoded recordings are rejected
- **Job expiry:** `30` minutes (`30 * 60 * 1000` ms), swept every `60000` ms
- **Active job caps:** `5` per session, `50` global
- With `MAX_LIVE_JOBS` unset, the server allows unlimited total paid jobs only in `development` on `127.0.0.1`, `::1` or `localhost`. Each live request can spend Sarvam credits. Set a limit before exposing a local server through a tunnel or proxy.
- A configured limit counts accepted live jobs until the process restarts. Deletion, expiry and new sessions do not reset it. Rejected requests consume no slots.

## Cleanup & privacy

- FFmpeg decodes uploaded bytes from a private temp directory (`palat-ke-*`, `0600` `take.bin`) that is always removed in `finally`.
- Raw upload buffers are cleared after decoding; decoded WAV buffers are cleared after transcription. No audio is included in `PairResult`.
- `DELETE /api/pairs/:id` aborts in-flight work, stops transcription polling and downstream stages, and deletes the job record immediately.
- `SIGINT` / `SIGTERM` closes the server and clears all in-memory jobs and timers.
- Logs record only HTTP method, route pattern, status, latency, and on pipeline failures the stage, error name, and redacted `Error.message` — never keys, signed URLs, transcripts, or provider response bodies.
