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
| `MAX_LIVE_JOBS` | Unlimited for local development, `10` otherwise | Set a positive integer to cap recording pairs per process, `unlimited` to remove the cumulative cap, or `0` to disable paid processing and search. |
| `SARVAM_API_KEY` | *(unset)* | Required in live mode; server returns `503 SARVAM_NOT_CONFIGURED` if missing |
| `FFMPEG_PATH` | `ffmpeg` | Optional path to FFmpeg binary |

## Endpoints

All errors return `{ "state": "failed", "code": "...", "message": "...", "retryable": <boolean> }`.

- **`POST /api/pairs`** — `multipart/form-data` with file parts `me`, `parent` and string fields `meConsent`, `parentConsent` (both strictly `'true'`). Sets an `HttpOnly; SameSite=Lax; Path=/` cookie (`palat_session`) and returns `202` `{ "id": "<opaque-id>" }`.
  - Status codes: `403` missing consent, `400` invalid/empty/duplicate input, `413` oversized file, `415` unsupported media, `429` capacity/session/`LIVE_JOB_LIMIT`, `503` missing `SARVAM_API_KEY`.
- **`GET /api/pairs/:id`** — requires the owning session cookie. Returns `200` `Job` (`queued` | `transcribing` | `aligning` | `translating` | `ready` | `failed`) or `404`.
- **`DELETE /api/pairs/:id`** — requires the owning session cookie. Aborts active processing, discards job data, and returns `204` or `404`.

If alignment fails after transcription succeeds, the job does **not** fail or retry alignment; it continues with `split: { me: null, parent: null }`, `links: []`, and a warning, translates captions, and returns `ready`.

### Ask the Memory

Send a JSON body such as `{"question":"What did they eat?","scope":"parent_ending"}`. Questions are trimmed and limited to 300 characters. See the [listening scopes and response contract](../shared/contract.md#ask-the-memory).

- `POST /api/pairs/:id/ask` requires the owning session and a ready job. The server retains up to eight successful results per job in memory, keyed by scope and question. Expiry or deletion clears them and cancels pending searches.
- `GET /api/example/ask` checks local configuration for the public example. It returns `{"available":true}` or `{"available":false}` without contacting Sarvam or validating the key.
- `POST /api/example/ask` uses only the approved `web/public/example/story.json`. Deploy that file alongside the server for live example searches. Public questions are never cached.

Sarvam 105B receives the question and eligible transcript passages. It selects references. The server resolves words, file-local times and captions from the original processed result. Search requires usable splits on the server. Local playback edits do not change those splits. Audio and Blind Spot guesses stay out of search requests.

Live search requires `SARVAM_API_KEY` and is disabled in fixture mode or with `MAX_LIVE_JOBS=0`. Positive job caps count recording pairs only. Searches can incur separate charges. Each server process allows up to eight model searches per client IP and 30 total per minute across both routes. Clients behind one proxy may share the same limit.

Missing or expired sessions return 404. An unfinished job or concurrent search returns 409. Other failures include 400 for invalid input, 429 for rate limits, 502 for unverifiable evidence, 503 for unavailable search and 504 for a 15-second timeout. A genuine unanswered question returns 200.

## Limits

- **File size:** `< 64 MB` (`64 * 1024 * 1024` bytes) per recording
- **Multipart:** `files: 2`, `fields: 4`, `fieldSize: 64`, `parts: 6`
- **Formats:** `.wav`, `.mp3`, `.m4a`, `.mp4`, `.webm`, `.ogg`, `.opus`, `.aac`, `.flac` (plus matching audio MIME types; `video/webm`, `video/mp4`, `application/ogg`; `application/octet-stream` only with a supported extension)
- **Decoded audio:** `1–120` seconds, 16 kHz mono 16-bit PCM, `30000` ms FFmpeg timeout, `5000000` byte PCM buffer cap; identical decoded recordings are rejected
- **Job expiry:** `30` minutes (`30 * 60 * 1000` ms), swept every `60000` ms
- **Active job caps:** `5` per session, `50` global
- With `MAX_LIVE_JOBS` unset, the server allows unlimited total paid jobs only in `development` on `127.0.0.1`, `::1` or `localhost`. Each live request can spend Sarvam credits. Set a limit before exposing a local server through a tunnel or proxy.
- A numeric limit counts accepted live jobs until the process restarts. Deletion, expiry and new sessions do not reset it. Rejected requests consume no slots.
- `MAX_LIVE_JOBS=unlimited` keeps the active job and search limits in place. On a public deployment, repeated uploads can exhaust Sarvam credits. Unrecognized values fall back to `10`.

## Cleanup & privacy

- FFmpeg decodes uploaded bytes from a private temp directory (`palat-ke-*`, `0600` `take.bin`) that is always removed in `finally`.
- Raw upload buffers are cleared after decoding; decoded WAV buffers are cleared after transcription. No audio is included in `PairResult`.
- `DELETE /api/pairs/:id` aborts in-flight work, stops transcription polling and downstream stages, and deletes the job record immediately.
- `SIGINT` / `SIGTERM` closes the server and clears all in-memory jobs and timers.
- Logs record only HTTP method, route pattern, status, latency, and on pipeline failures the stage, error name, and redacted `Error.message` — never keys, signed URLs, transcripts, or provider response bodies.
