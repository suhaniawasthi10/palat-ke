# Player contract v1

Both laptops use the same [types](types.ts) and [invented fixture](fixture.json). A project branch changing these files requires agreement from both developers. The HTTP endpoints below are implementation targets.

- POST `/api/pairs` as multipart with two files `me`, `parent` and strings `meConsent`, `parentConsent`, both exactly `true`. Reject missing consent before contacting Sarvam. The historical field `parent` means the person staying. Show a configurable name in the UI.
- Return HTTP 202 with `{"id":"opaque-id"}`. Use a same-origin, session-bound ID. Poll GET `/api/pairs/{id}` every two seconds until ready or failed. See `Job` for the body. Never automatically resubmit a timed-out paid job.
- DELETE `/api/pairs/{id}` clears the job and returns 204. Use 404 for expired or inaccessible IDs. Reject invalid input with 400, missing consent with 403, oversized files with 413 and unsupported media with 415. Use the failed job shape for API errors. Expose no credentials or provider error bodies.
- The fixture is a ready GET response. Pass its `result` plus two local audio sources to the player. The example uses the identical result shape and two approved static audio files. The fixture contains no playable story. Never show it as model output.
- All intervals are seconds on the named file’s clock. Word IDs start at zero per side. Span IDs include both ends. Keep null timing in the array but never seek to it. Zero to three validated links are possible. A null split needs manual review. Never silently substitute a midpoint.
- The browser owns the originals and derives its own peaks. Rejecting a link and moving a cut are local changes. Invalidate links and captions crossing a new cut. Do not leak the continuation through audio padding or early subtitles.
- Captions are timed English text for each side. On translation failure, leave the affected cue out and add a warning. After the ending, the client can ask the neutral fallback question from build.md. A more specific question must cite a phrase already heard.
- First integration passes when an imported pair can be submitted, polled and played without manual JSON changes. Verify a tap on a matched moment switches sides and returns to the saved time. Verify a rejected match is gone. Playback, seeking and replay cost no new API calls.

## Ask the Memory

[Search types](ask.ts) are separate from the existing pair result. Both routes return `AskResult` or `AskFailure` and set `Cache-Control: no-store`.

- `POST /api/pairs/:id/ask` uses the existing session cookie and the owned, ready job. Expiry and deletion end access.
- `POST /api/example/ask` uses only the server's approved public example. The offline example uses reviewed references locally.
- Selecting **Ask your own question** checks `GET /api/example/ask` for `{ available: boolean }` without sending a cookie or starting a search. Saved questions work independently of this check.
- The JSON body contains only `question` (trimmed, 1–300 characters) and `scope`. No audio, predictions, transcript, paths or speaker names travel in this request.

### When search is available

Ask the player for `memoryScope(guess !== null)` on the closing screen. A text guess, voice guess or explicit Skip resolves the prediction step. The recording or text of a guess always stays in the tab.

| Scope | Eligible passages |
| --- | --- |
| `null` | No search or suggestions. This includes an unfinished Turn back path. |
| `parent_ending` | Both shared portions and the completed Turn back ending. Keep going is still hidden. |
| `both_endings` | Both shared portions and both completed endings. |

A continuous listen from the start of an ending to its natural finish counts. Pause and resume are fine. Seeking past audio, leaving early, and replaying a question excerpt cannot release an ending. Replaying an ending from its start can. A new player starts locked.

Scope controls spoilers in the listening experience. The browser already receives both recordings' full results. A scope sent by the browser proves neither ownership nor listening history. The server must independently check ownership and restrict the model input and output to eligible source segments. Live search requires the original verified goodbye points on both sides. The browser checks each result against its current reviewed cuts. Suppress stale results when the story or scope changes. Key any cache by source, session, scope and question.

### Evidence and outcomes

- The model selects speaker-specific segment IDs and roles. Resolve contiguous ranges against the source before returning any text or times. Never render model-written dialogue or explanations.
- A passage uses inclusive word IDs and file-local seconds. Both anchors must be usable. Preserve untimed interior words. Reject ranges that cross a cut, include a gap between stop and resume, or overlap another excerpt on that speaker's clock. Return at most two excerpts per speaker in source order.
- Use the joined source words for the transcript and only intact source cues within the excerpt for captions. An empty caption array is valid.
- Compute coverage from `answer` passages only. Both `answered` and `partial` require direct evidence. `unanswered` may carry context only. `needs_clarification` and `out_of_scope` carry no evidence or follow-up target. Describe absence only within the searchable portions.
- A failed request, unverifiable reference or timeout is an error. Never present it as a missing memory.
