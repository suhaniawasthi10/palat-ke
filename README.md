# Palat Ke

**One goodbye. Two ways home.**

Sarvam Year-End Hackathon 2026 · Call Family More

**[Open Palat Ke](https://palat-ke.vercel.app/)** · [Jump to goodbye](https://palat-ke.vercel.app/?example=goodbye) · [Create your own story](https://palat-ke.vercel.app/?create)

You were late for the train. Mumma fixed your shawl as you got into the auto. What did she do after you left?

Palat Ke lets two people tell the same goodbye separately, in their own words. Listen to one recording, switch to the other at a shared moment, then return to the exact point you left. When the two people part, choose whose story to follow. Take one question from what you heard into your next call.

**Each person can speak a different language.** You might tell your side in Tamil while your mother tells hers in Marathi. You’ll hear both original voices, with [English captions where available](#recording-in-different-languages).

![The shawl comes up 32.77 seconds into the daughter’s recording and 3.39 seconds into Mumma’s. The player shows both clocks, the English caption and a button to switch sides.](docs/listening.jpg)

## Try the 7 AM train

[Open the live app](https://palat-ke.vercel.app/). The preprocessed Hinglish story and saved questions run in your browser without an API key, microphone or backend.

1. Select **Play example**. A daughter is rushing to catch her train. Listen for the tiffin Mumma packs in her bag.
2. Tap **The shawl** below the waveforms, then **Hear Mumma’s side**. You can also drag the divider left or focus it and press the left arrow. Listen to the end of her excerpt to return automatically.
3. At goodbye, **Keep going** follows the daughter. **Turn back** follows Mumma. You can also [jump straight to goodbye](https://palat-ke.vercel.app/?example=goodbye).

### Blind Spot

Choose **Turn back**. What do you think Mumma did after the auto left? Type your guess or select **Record instead**, then **Hear their side**. Your guess stays in this tab. **Skip** takes you straight to her recording without a comparison.

Let Mumma’s ending play in full. If you made a guess, the next screen puts it beside Mumma’s words. Select **Hear it again** to replay her ending or **Read transcript** to see the full account. **Continue** takes you to a question for your next call.

Tap the quote to replay the phrase. **Copy question** copies the quote, when available, and the question. **View comparison** reopens your guess. **Story options** lets you replay a path or go back to goodbye.

### Ask the memory

**Ask the memory** appears on the closing screen once you’ve listened to Mumma’s full ending, even if you skipped the guess. If you jumped ahead in the audio, choose **Replay this path** and let it finish.

1. Choose **Ask the memory** on the closing screen, then **What happened with the shawl?** Select **Listen to both** to hear each speaker’s original words at their own timestamp.
2. Choose **Ask another question** and **Why did Mumma keep watching?** You can hear her describe watching the road. She never says why. Edit the question for your next call, then copy it or use the device’s share menu. These controls share only the question text.
3. Select **Back to story** to return to the closing question. Choose **Keep going** and listen to the daughter’s full ending. **More questions** now includes **Did I look back?** If you made a guess, **View comparison** now lets you **Read both endings**.

The train story has [eight reviewed questions](web/src/ask/exampleQuestions.ts) in English, Hindi and Hinglish. Seven are available after Mumma’s ending alone. Every excerpt comes from the released recordings. A question can have no matching excerpt. Selecting a saved question makes no API request.

### Live search

Select **Ask your own question** in the example or type directly in a processed private story. Ask up to 300 characters. In the example, a match to a saved question opens the labeled, reviewed result on Enter. Choose **Search live with Sarvam instead** to request a fresh search.

The browser sends the question and which endings are available. The server sends Sarvam 105B the question, eligible transcript passages and available English captions. Audio and Blind Spot guesses stay out of search requests. The model selects passage IDs and classifies the answer. The server reconstructs excerpts from the timed words, and the browser checks them again before playback.

These checks verify the source and timing of a clip. The model can still miss a relevant passage or misjudge whether it answers the whole question. A failed check shows an error. A genuinely missing answer leaves you with a question to ask on your next call.

### Why two clocks matter

Mumma tells the same three events in the opposite order. Each match connects two spans of speech on independent timelines.

| Shared moment | Daughter’s recording | Mumma’s recording |
| --- | ---: | ---: |
| The tiffin | 5.980 s | 22.330 s |
| The auto | 24.580 s | 13.290 s |
| The shawl | 32.770 s | 3.392 s |

Two speakers recorded this **dramatized example** in Hinglish. Sarvam supplied word timings, proposed both goodbye points and a shawl match, and generated draft English captions. We checked the recordings, corrected the Hindi transcript and captions, adjusted the clip boundaries and matched the tiffin and auto passages by hand. We also wrote the closing question. The [reviewed story](web/public/example/story.json) and two approved recordings ship with the site. Replay uses the loaded audio and makes no model calls.

## Create a private story

[Create your own story](https://palat-ke.vercel.app/?create) on the live site. Take turns recording or importing a voice note. Each person should describe where they last saw the other and what happened next. Aim for 45–90 seconds each.

Each speaker reviews and approves their own recording. **Process recordings** uploads both files to the server for processing with Sarvam. Processing and live searches use the host’s Sarvam credits.

### Recording in different languages

Record or import a voice note in any language. You can also mix languages within a recording, as the daughter and Mumma do in the Hinglish demo. There’s no language selector.

- **Transcription.** Palat Ke asks [Saaras v4](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/how-to/specify-language-codes) to detect the language of each recording independently. The model supports 22 Indian languages and English. Outside that coverage, transcription and matching may fail.
- **English captions.** Palat Ke keeps English speech in English and [translates captions](server/translate.mjs) from Bengali, Gujarati, Hindi, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu. Captions can be missing or inaccurate, especially when speakers switch languages.
- **Playback.** Switching sides plays the other person’s original recording. You can turn captions off with **CC**.

### How Sarvam processes a pair

| Stage | What happens |
| --- | --- |
| Transcription | Fastify receives two recordings. FFmpeg makes 16 kHz mono analysis copies. Saaras v4 Batch returns word timings for each file. |
| Matching | Sarvam 105B proposes the goodbye and shared actions. The server resolves quotes to unique word spans and rejects uncertain boundaries and overlapping matches. |
| Captions | Sarvam Translate generates English cues for supported non-English phrases. The player follows the active voice and hides cues that would cross the goodbye. |
| Listening | React and Web Audio play the recordings from the device. The browser draws both waveforms, saves the listening position and stops each excerpt at its own boundary. |

If a goodbye is missing, choose **Set goodbye points** and select the last shared word in each unfinished recording. Preview the audio on either side of the slash, then **Apply changes**. Both endings work even when there are no shared moments.

During playback, **Review moments** lets you listen to proposed matches, reject a mismatch and move either goodbye. In the example, use the sliders icon beside the shared moments. Edits stay in the browser. Live search requires both original verified goodbye points, so changing either point disables it until you restore the original pair.

## Run locally

For the bundled example, use Node.js 22.12+ and npm. From the repository root, run

```sh
npm ci --prefix web
npm run dev --prefix web
```

Open [Palat Ke on localhost](http://localhost:5173/).

For private stories and live search, install FFmpeg on your PATH and put `SARVAM_API_KEY` in a local `.env` file at the repository root. Keep the frontend running and start the API in a second terminal from the same root.

```sh
npm ci --prefix server
node --env-file=.env server/index.mjs
```

## Privacy and hosting

- Recordings stay in the current tab until you choose **Process recordings**. Refreshing can lose recordings made in the browser. Processing uploads a copy of each recording and leaves imported files unchanged on your device.
- The server keeps private jobs in memory for 30 minutes, including up to eight successful searches per job. **Clear session** cancels pending searches and requests deletion of the job. This does not revoke data already sent to Sarvam. The app does not cache public searches.
- Local development on loopback has no cumulative recording cap by default. Production defaults to 10 pairs per process. Set `MAX_LIVE_JOBS=unlimited` to remove this cap, a positive integer to change it, or `0` to disable both paid paths. Live searches have [separate rate limits](server/README.md#ask-the-memory). Public uploads and searches can exhaust Sarvam credits.
- For a hosted site, serve `web/dist` over HTTPS and route `/api` on the same origin to the Node server. Keep the key server-side. Vite’s development proxy only runs locally. The public example works without a live API.

### Vercel and Render

Import the repository root (`./`) into Vercel with the **Other** preset. [vercel.json](vercel.json) builds the frontend with access to `shared/`, publishes only `web/dist`, and forwards `/api/*` to Render so private sessions use the site's own domain. Keep `SARVAM_API_KEY` on Render only. If deploying your own copy, change the rewrite destination to your own backend before deploying.

Open `/api/example/ask` on the deployed frontend. A response of `{"available":true}` confirms the route and server configuration. It does not validate the key or spend Sarvam credits.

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
