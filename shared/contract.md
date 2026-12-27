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
