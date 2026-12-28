# Palat Ke

**One goodbye. Two ways home.**

Sarvam Year-End Hackathon 2026 · Call Family More

You remember getting on the bus. What did your father do after you disappeared from view?

Palat Ke lets two people tell the same goodbye separately, in their own words. Listen to one recording, switch to the other at a shared moment, then return to the exact point you left. When the two people part, choose whose story to follow. Take one question from what you heard into your next call.

![The jacket argument starts 17.90 seconds into the daughter’s recording and 1.44 seconds into Papa’s. The player shows both clocks, the English caption and a button to switch sides.](docs/listening.jpg)

## Try the 11:30 bus

The example runs in your browser with **no API key, microphone or backend**. Use Node.js 22.12+ and npm. From the repository root, run

```sh
npm ci --prefix web
npm run dev --prefix web
```

Open [Palat Ke on localhost](http://localhost:5173/).

1. Select **Play example**. A daughter is leaving on the night bus. Listen for what she and Papa disagree about.
2. Tap **The jacket** below the waveforms, then **Hear Papa’s side**. You can also drag the divider left or focus it and press the left arrow. Listen to the end of his excerpt to return automatically.
3. At goodbye, **Keep going** follows the daughter. **Turn back** follows Papa. Try both, then replay the line behind the question for your next call.

### Why two clocks matter

Papa tells the same three events in the opposite order. Each match connects two spans of speech on independent timelines.

| Shared moment | Daughter’s recording | Papa’s recording |
| --- | ---: | ---: |
| Petrol | 4.958 s | 10.549 s |
| Maggi | 15.898 s | 6.562 s |
| The jacket | 17.900 s | 1.444 s |

One narrator performed both roles in Hindi and English for this **preprocessed example**. Sarvam supplied word timings, both separation points, the Maggi match and draft English captions. We checked the audio, matched the petrol and jacket passages by hand using the timed words, edited the captions and wrote the closing question. The [reviewed story](web/public/example/story.json) and two approved recordings ship with the site. Replay uses the loaded audio and makes no model calls.

## Create a private story

For live processing, install FFmpeg on your PATH and put `SARVAM_API_KEY` in a local `.env` file at the repository root. Keep the frontend running and start the API in a second terminal from the same root.

```sh
npm ci --prefix server
node --env-file=.env server/index.mjs
```

Choose **Create your own**. Each person records or imports their own account of where they last saw the other and what happened next. Each reviews and approves their own take. Only **Process recordings** sends the pair for processing and uses Sarvam credits.

| Stage | What happens |
| --- | --- |
| Transcription | Fastify receives two recordings. FFmpeg makes 16 kHz mono analysis copies. Saaras v4 Batch returns word timings for each file. |
| Matching | Sarvam 105B proposes the goodbye and shared actions. The server resolves quotes to unique word spans and rejects uncertain boundaries and overlapping matches. |
| Captions | Sarvam Translate generates English cues for supported non-English phrases. The player follows the active voice and hides cues that would cross the goodbye. |
| Listening | React and Web Audio play the recordings from the device. The browser draws both waveforms, saves the listening position and stops each excerpt at its own boundary. |

**Review moments** lets you listen to proposed matches, reject a mismatch and move either goodbye. Some stories have no matches. A missing goodbye needs review before playback. Mixed-language captions can contain errors or gaps. A private story uses a question template with a phrase the listener heard, or a general question if no suitable phrase is available.

### Privacy and hosting

- Private sessions stay in the current tab. Refreshing can lose recordings made in the browser. Imported originals stay on the device.
- The server holds results in memory for up to 30 minutes. **Clear session** requests deletion of the server job. This does not revoke data already sent to Sarvam.
- The local development server has no cumulative job cap by default on loopback. Set `MAX_LIVE_JOBS` to limit paid jobs per server process. A restart resets that count.
- For a hosted site, serve `web/dist` over HTTPS and route `/api` on the same origin to the Node server. Keep the key server-side. Vite’s development proxy only runs locally. The public example works without a live API.

## Verify a checkout

After installing both sets of dependencies, run these checks from the repository root. The server tests use FFmpeg and simulated provider responses.

```sh
npm test --prefix web
npm run lint --prefix web
npm run build --prefix web
npm test --prefix server
```

For the HTTP workflow without paid calls, run `npm run start:fixture --prefix server` instead of the live server. Use test audio lasting six seconds for the person leaving and eight seconds for the person staying. This mode returns [invented timings](shared/fixture.json) and is disabled in production.

[Server setup](server/README.md) · [HTTP contract](shared/contract.md) · [Shared types](shared/types.ts) · [Playback logic](web/src/player/playback.ts)

Built by [Suhani Awasthi](https://github.com/suhaniawasthi10) and [Kavya](https://github.com/Kavya100206).
