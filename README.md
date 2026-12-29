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
3. At goodbye, **Keep going** follows the daughter. **Turn back** follows Papa. Before you hear his ending, Blind Spot lets you type or record what you think he did, or choose **Skip**. Your guess stays in the tab.

### Ask the memory

For a short demo, [jump to goodbye](http://localhost:5173/?example=goodbye), choose **Turn back** and make a guess or skip. Let Papa’s ending play from start to finish. If you scrubbed ahead, use **Replay this path**.

1. Choose **Ask the memory** on the closing screen, then **What happened with the jacket?** Select **Listen to both** to hear each speaker’s original words at their own timestamp.
2. Choose **Ask another question** and **Why did Papa keep waving?** You can hear him describe waving. He never says why. Edit the question for your next call, then copy it or use the device’s share menu. These controls share only the question text.
3. Select **Back to story** to return to your guess. Finish **Keep going** to unlock the daughter’s ending in search. **More questions** now includes **Did she look outside after boarding?**

The bus story has [eight reviewed questions](web/src/ask/busQuestions.ts) in English, Hindi and Hinglish. Seven are available after Papa’s ending alone. Each saved result points to words in the released recordings. Selecting one makes no API request.

### Live search

With the [API running](#create-a-private-story), select **Ask your own question** in the example or type directly in a processed private story. Ask up to 300 characters. In the example, a match to a saved question opens the labeled, reviewed result on Enter. Choose **Search live with Sarvam instead** to request a fresh search.

The browser sends the question and which endings are available. The server sends Sarvam 105B the question, eligible transcript passages and available English captions. Audio and Blind Spot guesses stay out of search requests. The model selects passage IDs and classifies the answer. The server reconstructs excerpts from the timed words, and the browser checks them again before playback.

These checks verify the source and timing of a clip. The model can still miss a relevant passage or misjudge whether it answers the whole question. A failed check shows an error. A genuinely missing answer leaves you with a question to ask on your next call.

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

Choose **Create your own**. Each person records or imports their own account of where they last saw the other and what happened next. Each reviews and approves their own take. **Process recordings** uploads the pair and uses Sarvam credits. Live searches in either story can use additional credits.

| Stage | What happens |
| --- | --- |
| Transcription | Fastify receives two recordings. FFmpeg makes 16 kHz mono analysis copies. Saaras v4 Batch returns word timings for each file. |
| Matching | Sarvam 105B proposes the goodbye and shared actions. The server resolves quotes to unique word spans and rejects uncertain boundaries and overlapping matches. |
| Captions | Sarvam Translate generates English cues for supported non-English phrases. The player follows the active voice and hides cues that would cross the goodbye. |
| Listening | React and Web Audio play the recordings from the device. The browser draws both waveforms, saves the listening position and stops each excerpt at its own boundary. |

**Review moments** lets you listen to proposed matches, reject a mismatch and move either goodbye. Some stories have no matches. A missing goodbye needs review before playback. Live search requires both original verified goodbye points. Local edits stay in the browser, so moving a goodbye disables live search until the original points are restored. Mixed-language captions can contain errors or gaps.

### Privacy and hosting

- Private sessions stay in the current tab. Refreshing can lose recordings made in the browser. Imported originals stay on the device.
- The server keeps private jobs in memory for 30 minutes, including up to eight successful searches per job. **Clear session** cancels pending searches and requests deletion of the job. This does not revoke data already sent to Sarvam. The app does not cache public searches.
- Local development on loopback has no cumulative recording cap by default. A positive `MAX_LIVE_JOBS` limits recording pairs per process until restart. Live searches have [separate rate limits](server/README.md#ask-the-memory). Set `MAX_LIVE_JOBS=0` to disable both paid paths.
- For a hosted site, serve `web/dist` over HTTPS and route `/api` on the same origin to the Node server. Keep the key server-side. Vite’s development proxy only runs locally. The public example works without a live API.

## Verify a checkout

After installing both sets of dependencies, run these checks from the repository root. The build includes TypeScript checks. Tests use simulated provider responses and require no API key. The [round-trip tests](web/src/ask/roundTrip.test.mjs) check the real server and browser validators against the released story. Server audio tests use FFmpeg.

```sh
npm test --prefix web
npm run lint --prefix web
npm run build --prefix web
npm test --prefix server
```

For the HTTP workflow without paid calls, run `npm run start:fixture --prefix server` instead of the live server. Use test audio lasting six seconds for the person leaving and eight seconds for the person staying. This mode returns [invented timings](shared/fixture.json), disables live search and is unavailable in production. The saved example questions still work.

[Server setup](server/README.md) · [HTTP contract](shared/contract.md) · [Shared types](shared/types.ts) · [Playback logic](web/src/player/playback.ts)

Built by [Suhani Awasthi](https://github.com/suhaniawasthi10) and [Kavya](https://github.com/Kavya100206).
