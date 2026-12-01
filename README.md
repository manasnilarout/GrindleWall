# Grindelwald

**Grindelwald**, powered by **MagickVoice** — a Harry Potter–themed
harness for A/B-ing voice AI providers on **latency**, **audio quality** and **how human they sound** —
across the two architectures that matter:

| Architecture | What it is |
|---|---|
| **Realtime** | One native speech-to-speech model (OpenAI Realtime, Gemini Live, Nova Sonic, ElevenLabs Agents) |
| **Pipeline** | STT → LLM → TTS stitched together (Deepgram → Claude → ElevenLabs, etc.) |

Both implement the **same `VoiceSession` interface** and emit the **same metrics**, so the numbers are
comparable and the frontend never knows which one it is talking to.

```
frontend/  Vite + React. Parchment bench UI — named rigs → latency waterfall → compare runs → live console.
backend/   Node + TS. Factory-injected providers, one WebSocket per session.
```

## Run it

```bash
# terminal 1
cd backend && npm install && cp .env.example .env && npm run dev

# terminal 2
cd frontend && npm install && npm run dev     # http://localhost:5173
```

Docker (one public port, production build), including HTTPS on a domain: see
`deployment-guide.md`.

```bash
cd deploy && cp .env.example .env && docker compose up --build   # http://localhost:8080
```

Ships with mock providers for every slot, so it works end to end with **no API keys**:
click **Connect**, then **Start mic**, or just type a turn. You'll hear synthetic beeps and get real
latency numbers for the transport.

An optional login gate sits in front of the UI, with two ways in:

- **Google sign-in** (Firebase Auth), for anyone on an allowed domain. Set `FIREBASE_PROJECT_ID` and
  `FIREBASE_API_KEY` (see `backend/.env.example` for the console steps). `@magickvoice.com` is allowed
  by default (`AUTH_ALLOWED_DOMAINS`); an admin adds more domains or single addresses on the
  **Access** page. Removing one revokes its people's sessions and closes their open sockets. The
  backend verifies the Firebase ID token itself (signature, project, issuer, Google as the provider,
  verified email) and then issues its own session, so everything downstream is unchanged.
- **Admin password**: set both `AUTH_PASSWORD` and `AUTH_HMAC_SECRET` — username is always
  `admin@magickvoice.com`. It is always admin; Google accounts are admin only if listed in
  `AUTH_ADMIN_EMAILS` (which also admits them whatever the allowlist says).

With neither configured, the bench stays open.

**Google sign-in has not yet been used against a real Firebase project.** The tests sign tokens with
a local key, so they prove our checks, not Google's token shape. What has been measured: the key set
the backend verifies against is the one Firebase documents (`npm run firebase:keys` compares it key
for key with the documented x509 certificates). Two things to know before relying on it:

- **Restrict the Firebase API key.** It is served to every visitor, as Firebase web apps always do.
  In the Google Cloud console, limit it to the Firebase Auth APIs; an unrestricted key works against
  every API enabled in its project — Gemini included, if that is the same project.
- **A domain on the list is not proof of Workspace membership.** Firebase ID tokens carry no `hd`
  claim, so any Google account with a *verified* address on an allowed domain gets in — including a
  personal Google account someone registered with their work address, which outlives their
  Workspace account. Remove that address (or the domain) to cut it off.

`npm run smoke` still works when the gate is on as long as the password login is configured: it loads
`.env` and signs in before opening the socket. A script cannot do the Google popup, so under a
Google-only gate it stops and says so.

```bash
cd backend
npm run smoke            # one full turn over the real WS protocol, both modes
npm run gemini:selftest  # Gemini wire handling, no key needed
npm run cartesia         # Sonic -> Ink round trip      (needs CARTESIA_API_KEY)
npm run sarvam           # Bulbul -> Saaras round trip  (needs SARVAM_API_KEY)
npm run roundtrip        # any TTS -> STT pair, see below
npm run murf:selftest    # Murf message handling, no key needed
```

## The wire protocol

One WebSocket per session at `ws://localhost:8787/ws/session`.

- **Binary frames** are raw audio in both directions: **PCM16 LE, mono, 24 kHz**. Always. Providers that
  want 16 kHz or µ-law get adapted inside their own module (`backend/src/audio/pcm.ts`).
- **Text frames** are JSON control messages. Types live in `backend/src/shared/protocol.ts`
  (mirrored to `frontend/src/lib/protocol.ts` — `npm run sync-protocol` in `frontend/` re-copies it).

Client → server: `start`, `user_text`, `start_recording`, `commit_audio`, `interrupt`, `end_conversation`, `stop`

Server → client: `session_started`, `transcript`, `turn_start`/`turn_end`, `metrics`, `usage`,
`session_summary`, `log`, `error`, `session_closed`

`end_conversation` is the one that asks for the bill: the server closes the providers, prices the
conversation, files it, then sends `session_summary` followed by `session_closed`. `stop` drops the
session without a report.

## What gets measured

Per turn, t0 = **the moment the user stopped speaking**:

| Metric | Meaning |
|---|---|
| `timeToFirstAudioMs` | t0 → first audio byte leaves the server. **The number that matters.** |
| *TTFA (client)* | t0 → first sample actually **audible** in the browser. Includes network + jitter buffer. |
| `sttLatencyMs` | t0 → final transcript (pipeline only) |
| `llmTtftMs` | LLM request sent → first token |
| `ttsTtfbMs` | TTS request sent → first audio frame |
| `totalTurnMs` | t0 → last audio byte |

The client-measured TTFA is the honest one — it is what a user perceives. The server number isolates
vendor latency from your network. The table exports to JSON for offline comparison.

Audio quality and human-ness stay subjective on purpose: pick a provider, run the same prompt, listen.
The **Naturalness probe** preset in the prompt widget is there for that.

## Ending a conversation, and what it cost

**End conversation** (next to Connect) closes the providers, bills the whole conversation and shows
the breakdown. It is deliberately distinct from **Disconnect**, which just drops the socket. The
socket is held open until the summary arrives — closing it first would leave the server with a report
and nowhere to send it.

### The UI

The bench is branded **Grindelwald, powered by MagickVoice**, in a "restrained Hogwarts" look:
parchment ground, ivory cards, a midnight sidebar with gold stars, and a small wizarding icon
leading each section. Cinzel is used only for the brand, page titles and eyebrows; everything you
read is Instrument Sans, and ids and commands are JetBrains Mono. The rule is *magic in the
margins, plain words in the controls* — every button says exactly what it does. Every colour is
a token in `frontend/src/styles/tokens.css`; shared primitives (`.panel`, `.btn`, `.seg`,
`.field`, …) are in `styles/base.css`, and each screen has its own stylesheet beside them.

The sidebar holds navigation and the **rigs** — named provider combinations you switch between
in one click, kept in `localStorage`. Each rig carries its own median TTFA and a house-colour
letter badge; the house colours are deliberately darker than the leg palette, so a rig never
reads as a leg (render-check guards that no rig colour reuses a leg hex).

| View | What it is for |
|---|---|
| **Bench** | Run a rig. The signal chain is one card per leg, in flow order, each with its readiness (a missing key is shown on the card) and this session's median for that leg; the `STT=… LLM=… TTS=…` command the scripts take is behind "Show CLI command". Below it, one control bar (Connect / mic / interrupt / turn detection / End and file report), the conversation with its composer, and a per-turn **timeline** — one lane per leg, each band drawn where it ran against one shared scale, a tick at first audio and the reply hatched after it — so which leg is slow is visible rather than arithmetic. The right column is the median, the per-leg split, one sentence naming the slowest leg, the cost, and the system prompt. |
| **Runs** | Records off disk. Filter, tick runs to compare: bars per metric in each run's series colour, per-leg splits on a shared scale, an "All numbers" matrix with the best value in each column marked, the verdicts, and the recordings. |
| **Run detail** | The report for one conversation — opened from Runs, and where you land when a conversation ends. Headline numbers, the recording, cost by leg and per turn with every provenance rule attached to the number it governs, and the per-turn cost projected to a monthly figure at a volume you choose. |
| **Console** | A bar docked at the bottom of the bench, showing the newest line and any warnings; open it to filter by level and source, search, and switch timestamps between wall clock and `t+` from the turn's t0. Metric marks are highlighted and expand to say what they mean. |

A **realtime** run never draws an LLM or TTS band where a pipeline draws both. At most it draws an
STT band, from `stt_final`: when the transcript of your speech arrived. That is the finding, not
missing data: a speech-to-speech model has no legs to take apart, so when it is slow the only dial
is the model.

Log-line **sources are guessed**, not reported: the `log` frame carries a level and free text and
nothing else. A line is matched against the vendor names in the active rig's slots, then against
keywords, and an ambiguous one — an all-mock rig, where every slot's vendor token is `mock` — stays
`session` rather than being assigned to whichever slot sorted first. Good enough to filter on, not
something to conclude from; the console says so. Metric marks are the exception: they carry their
leg in the mark name and are read rather than guessed.

Records are written to `backend/data/sessions/<id>.json` **after every turn**, not only at the end, so
a conversation that is never formally ended — closed tab, lost connection, crashed process — still
leaves its token counts on disk. Writes are serialized and atomic (temp file, then rename): two saves
landing in the same tick used to interleave into a file that would not parse, and the damaged record
then vanished from the listing rather than reporting itself.

A record holds no API keys — provider/model ids, the system prompt, and the usage numbers. It does
hold the prompt, deliberately, since that is what produced them. Expect ~1-3 KB per turn, kept
indefinitely; `SESSION_DIR` moves them and `SESSION_MAX_RECORDS` caps them (off by default — silently
deleting a measurement someone is mid-comparison on is worse than the disk use). Past conversations are listed on the UI's Runs page and served from
`GET /api/sessions` and `GET /api/sessions/:id`.

### Exporting a stack to MagickVoice

**Export voice stack**, in the Bench page header, turns a pipeline rig into a voice-stack
code (`mvs1.…`) that MagickVoice imports. Pick the languages the stack should cover — only ones both
the STT and TTS models list are offered — and a voice for each. The two legs keep their own code for
a language where their catalogs spell it differently (in this bench's catalog, Sarvam's Odia is
`or-IN` on STT and `od-IN` on TTS); the stack row is keyed by the base code both normalise to. The first row is the default.

The dialog also cites, as provenance inside the code, the recorded sessions that measured this exact
stack: the same three providers and models under server VAD, run under the bench's **current system
prompt** (matched on a SHA-256 the session listing carries, so the text stays out of it), speaking one of
the stack's languages **in that row's voice**. The prompt and the voice both move TTFA, so a session that
differs in either is not averaged in — the checklist says how many were left out and why, and warns on a
row no session ever voiced. TTFA is the median of each session's median, and the second figure is the
**median of per-session p95s**, labelled as such (it is not a p95 of turns). Cost per minute is total cost
over minutes of **assistant speech** (the TTS audio the session produced), not over wall clock, which
counted silence and a tab left open; a session with no speech time recorded is left out of the rate
rather than counted as zero minutes. Those numbers are informational; MagickVoice does not read them.

A typed voice id (Cartesia, Murf, ElevenLabs) is what a session actually sends, so it prefills every
row — the rig's own and each language added after it — not just the first.

What blocks an export: realtime rigs, a bench set to push-to-talk (a v1 code carries server VAD only),
mock providers, a provider or `@variant` with no MagickVoice
equivalent (the map is `frontend/src/lib/voice-stack/export.ts`), a language or voice the bench catalog
does not list for that model. Custom voice ids and languages never measured on this combination are
warnings, not blockers. The checks run against this bench's catalog only — MagickVoice validates the
code again on import and says what it cannot run.

The spec, codec and language normaliser are MagickVoice core's own files, copied into
`frontend/src/lib/voice-stack/` by `cd frontend && npm run sync-voice-stack-spec` (it reads the
`magic-voice-core` checkout beside this repo, or `MAGIC_VOICE_CORE`). Never edit the copies; re-sync
after core changes them. Every code the dialog shows has already been decoded once with that same
decoder.

### The conversation is recorded, both directions, in one stereo file

Every conversation **in which the mic is opened** is also recorded to
`backend/data/sessions/<id>.wav`, beside its JSON: **left channel the microphone, right channel
the assistant.** Recording starts when the mic is opened and stops when the conversation ends — turning the mic off and on again mid-call does not
split it, because the unit being recorded is the conversation, not the microphone.

Stereo rather than a mix or two files, because the interesting thing is the timing *between* the
two sides. A barge-in, a late first frame, an assistant still talking over the user — all audible
and measurable in one file, and either channel still solos in any editor. A mix cannot be taken
apart again.

The hard part is the timeline, not the audio. Concatenating chunks as they arrive would give a
file with the right sound and the wrong conversation: every pause squeezed out, so a 40-second
exchange plays back as 12 seconds of back-to-back speech with every latency in it invisible. Each
channel therefore writes each chunk AT A POSITION — `max(head, now)` — so a late chunk leaves a
hole that reads back as the silence it represents. The opposite case is the one that is easy to
get backwards: **TTS arrives faster than real time**, so assistant chunks are routinely "early",
and those go at the head rather than at the clock; padding there would insert silence into the
middle of a spoken word. Positions rather than an append-only stream also mean a gap costs a seek
instead of a multi-megabyte buffer of zeros, and that a head which has run ahead can be clawed
back — which is what barge-in needs, below. `recorder:selftest` covers both directions and every
mutation goes red.

**Barge-in needed its own signal.** A channel's lead is not harmless: TTS renders ~10x faster
than real time, so after one 5-second utterance the assistant channel is ~4.5s ahead of the
clock. If the user then cuts in, the tail was never heard — but it has already been written, and
every later assistant turn is appended after it instead of landing at its own time. One barge-in
turned a 2.7-second conversation into a 7.00-second file with turn two 2500ms late, and the error
never washed out. So `SessionEvents` gained an optional `onInterrupt`, raised by both session
kinds when audio already emitted is cut off; the recorder clamps the assistant head back to the
wall clock and truncates what was never heard. Four checks cover it, and they go red without it.

What the file is: when each side's audio reached the **server** — the same clock the latency
numbers use, which is why the recording and the metrics agree. What it is not: what the user
heard. The browser buffers and plays at real time, so true playback lags this by the jitter
buffer, and the barge-in cut above is therefore very slightly later than the true one. Do not
read inter-channel gaps here as perceived response time.

Recordings are served from `GET /api/sessions/:id/audio` (with `Range` support, so a browser can
seek in a long one) and play inline on the Runs page and on each run's report. `SESSION_AUDIO=0` turns recording off;
`SESSION_AUDIO_MAX_MINUTES` caps it, default 60. The cap matters — stereo PCM16 @ 24 kHz is
**~5.8 MB per recorded minute**, so audio, not JSON, is what fills the disk. Hitting the cap
finalizes the recording rather than discarding it, and `SESSION_MAX_RECORDS` prunes the WAV along
with its JSON.

`summary.latency` carries the **median of every leg**, not just TTFA — `sttMedianMs`,
`llmTtftMedianMs`, `ttsTtfbMedianMs`, `totalTurnMedianMs`, `audioMedianMs`. Those numbers were always
computed and always on the wire; they were simply never kept, so a record could say a conversation was
slow without saying where. Comparing two past runs is arithmetic on exactly those medians. All the
new fields are optional and records written before them are read back as they are — they show a
hatched bar in Compare rather than being discarded.

### Three legs, three billing units

Only the LLM leg is denominated in tokens. Reporting the other two as "tokens" would be a fiction, so
each is counted in the unit its vendor actually meters:

| Leg | Unit | Where the number comes from |
|---|---|---|
| STT | seconds of audio streamed in | counted locally (silence included — vendors bill it) |
| LLM | tokens | **vendor-reported** (Gemini's `usageMetadata`, OpenAI's and Anthropic's `usage`); estimated at ~4 chars/token when an API returns nothing |
| TTS | characters sent to synthesise | counted locally, at the point the text is handed to the vendor |
| Realtime | seconds of audio in and out | counted locally |

Every row carries a `source` of `vendor` or `local`, and the UI marks locally-counted numbers with a
`~`. A guess is never displayed as a measurement. Gemini's thinking tokens are billed at the output
rate, so they are folded into `outputUnits` and also broken out on their own — on
`gemini-3.5-flash-lite@high`, a measured turn spent **308 of its 335 output tokens (92%) on thinking**,
making it ~24× the cost of the same turn at `@minimal`. That is the single largest cost dial here.

### Rates are read off vendor pages, not guessed

`backend/src/pricing/rates.ts` carries every rate with its source URL, the date it was read, and a
`confidence` flag. `GET /api/pricing` serves the table so any number in the UI can be traced back.

The table below is a **sample, not the file**: `openai-llm` (7 models), `openai-realtime` (2),
`gemini-stt`, `gemini-tts` and `elevenlabs-tts` are priced there too, and are described under
[The five late providers, and what contact with the vendor changed](#the-five-late-providers-and-what-contact-with-the-vendor-changed);
`anthropic-llm` (2 models) is priced there as well, and described under
[Anthropic Claude Haiku](#anthropic-claude-haiku-llm-leg--wired-and-not-yet-verified).

| Provider | Rate | Source |
|---|---|---|
| Gemini 3.6/3.7/3.8 Flash | $0.75 in / $3.75 out per 1M — **promotional, doubles 2027-01-01** | ai.google.dev |
| Gemini 3.5 Flash | $1.50 / $9.00 per 1M | ai.google.dev |
| Gemini 3.5 Flash Lite | $0.30 / $2.50 per 1M | ai.google.dev |
| Gemini 3.1 Flash Lite | $0.25 / $1.50 per 1M | ai.google.dev |
| Sarvam Bulbul v3 | ₹30 per 10K characters | docs.sarvam.ai |
| Sarvam Bulbul v4 Flash | ₹20 per 10K characters (pay-as-you-go) | sarvam.ai/api-pricing, read 2026-10-20 |
| Sarvam Saaras | ₹30 per hour of audio | docs.sarvam.ai |
| Cartesia Sonic | ~1 credit per character | docs.cartesia.ai |
| Cartesia Ink-2 / Ink-whisper | 3 / 1 credits per second | docs.cartesia.ai |
| Murf Falcon 2.1 | $0.01 per 1K characters — **flagged ambiguous** | murf.ai/api/docs/models/falcon-2-1, read 2026-11-30 |
| Murf Gen2 | $0.03 per 1K characters — **flagged ambiguous** | murf.ai/pricing, read 2026-11-30 |

Three things the table is honest about rather than hiding:

- **Google's Flash rate is promotional.** The step change to $1.50/$7.50 on 2027-01-01 is encoded, so
  estimates stay correct instead of silently going stale.
- **Cartesia credits are plan-dependent.** The default is the Pro tier ($5/100K); set
  `CARTESIA_USD_PER_CREDIT` for yours.
- **Sarvam bills in rupees, everyone else in dollars.** Every cost is reported in **both** USD and
  INR, with the vendor's own currency shown bold and the converted figure dimmed, so a conversion is
  never mistaken for a quote. There is no FX feed — the assumed rate (default ₹94.43 per $1) is
  printed in every summary; set `USD_PER_INR` to change it.
- **Murf's own sources disagree.** The Falcon 2.1 page and murf.ai/pricing, both read 2026-11-30,
  price Falcon 2.1 at 1 cent per 1,000 characters and studio synthesis (Gen2) at $0.03 per 1,000.
  help.murf.ai still quotes one pay-as-you-go rate of $0.03 per 1,000 and does not name Falcon 2.1.
  Neither figure has been reconciled against an invoice, so both legs stay flagged `ambiguous`.

A leg with no rate on file is never priced at zero — it is listed as unpriced and the session total is
labelled a **floor, not a bill**.

### Verifying it

```bash
cd backend  && npm run turn:selftest             # 36 checks on turn attribution and the TTFA derivation
cd backend  && npm run usage:selftest            # 141 checks on arithmetic, persistence, redaction, per-leg latency medians and the index row
cd backend  && npm run catalog:selftest          # 127 checks — every provider/model/language path the UI can click
cd backend  && npm run gemini:selftest           # 37 checks incl. token-usage parsing
cd backend  && npm run murf:selftest             # 47 checks against local fakes
cd backend  && npm run recorder:selftest         # 40 checks on the conversation recorder's timeline, against real files
cd backend  && npm run gemini:speech:selftest    # 80 checks — Gemini TTS + STT against local fakes
cd backend  && npm run elevenlabs:selftest       # 57 checks against a local fake
cd backend  && npm run openai:realtime:selftest  # 130 checks against a local fake
cd backend  && npm run openai:llm:selftest       # 55 checks against a local fake
cd backend  && npm run anthropic:llm:selftest    # 66 checks against a local fake — the provider has never made a live call
cd backend  && npm run nova:selftest             # 119 checks against a local fake — but see the Nova Sonic
                                                 # section: that fake stands in for an HTTP/2 stream, so it is
                                                 # further from the vendor than any other fake here
cd backend  && npm run auth:selftest             # 30 checks on the login layer
cd backend  && npm run firebase:keys             # Google's Firebase signing keys: JWK set == documented x509 certs
cd backend  && npm run nova:rates                # re-measures Nova Sonic's published rates (no key, bills nothing)
cd backend  && npm run models                    # up to 12 checks against the vendors' free model listings (needs a key, bills nothing)
cd backend  && npm run smoke                     # usage + summary over the real WS protocol
cd backend  && npm run realtime:probe            # a realtime turn with real SPEECH in (needs a key, billable)
cd frontend && npm run render-check              # 178 checks: actually renders every panel, and pins the rules
                                                 # (voice resolution, leg overlap, TTFA attribution) that only a call can prove.
                                                 # tsc did not catch this project's last UI crash. Start the backend
                                                 # and it additionally runs 12 checks against the live 26-provider catalog;
                                                 # reach a magic-voice-core checkout (beside this repo, or MAGIC_VOICE_CORE)
                                                 # and one more checks the synced voice-stack spec is byte-identical to it.
```

958 backend checks plus 178 frontend render checks, none of which needs a key or a network — and 12
further render checks when the backend happens to be up, since those read the live catalog (plus the one
mirror check when a core checkout is reachable). (The
102 this used to claim was the two figures added together, which the same sentence then described
as needing no network.) Read the caveat in
[The five late providers, and what contact with the vendor changed](#the-five-late-providers-and-what-contact-with-the-vendor-changed)
before treating `gemini:speech`, `elevenlabs`, `openai:realtime` or `openai:llm` as evidence of
anything about a vendor — they run against fakes. `anthropic:llm` is weaker still: its provider has never
made a live call at all (see [Anthropic Claude Haiku](#anthropic-claude-haiku-llm-leg--wired-and-not-yet-verified)). `models`, `smoke`, `roundtrip` and
`realtime:probe` are the only checks here that touch a real API.

`turn:selftest` encodes bugs that actually shipped — silence stranding a turn, a second question
arriving mid-answer, a TTS failure losing the model's token counts, barge-in inventing a turn — and
each case was confirmed to fail against the code that had the bug. `usage:selftest` derives every
expectation from the vendor's published denomination — ₹30 per 10K
characters, 3 credits per second — rather than from what the code produces, so a unit slip fails there
instead of showing a plausible number in the UI. What it cannot prove is that the **rates themselves**
are current; they are dated in `rates.ts` and worth re-reading before quoting a number.


## Sarvam (first integration)

Both Sarvam legs are wired and both run over **WebSockets**, streaming in and out.

| Leg | Model | Endpoint |
|---|---|---|
| STT | `saaras:v3-realtime` / `saaras:v4` | `wss://api.sarvam.ai/speech-to-text-realtime/ws` |
| TTS | `bulbul:v3` / `bulbul:v4-flash` (also v3-beta, v2) | `wss://api.sarvam.ai/text-to-speech/ws` |

```bash
echo 'SARVAM_API_KEY=your_key' >> backend/.env
cd backend && npm run sarvam       # round-trip check, no microphone needed
```

`npm run sarvam` exercises the **shipped provider classes**: Bulbul synthesizes a
sentence, the PCM is streamed back into Saaras at real time, and you get the transcript
plus both latency numbers. It validates auth, the message protocol, audio format and
resampling in one shot. Pass your own text and language:

```bash
TTS=sarvam-tts TTS_MODEL=bulbul:v3 STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' \
  npx tsx scripts/roundtrip.ts "नमस्ते, आप कैसे हैं?" hi-IN
VOICE=ritu STT_MODEL='saaras:v4@balanced' npm run sarvam
```

`npm run sarvam`'s models and language are defaults, not fixed values: an exported `TTS_MODEL`,
`STT_MODEL` or `LANG_CODE` wins. The preset sets no voice at all, so an unset `VOICE` becomes the
chosen model's first catalog voice — `shubh` on v3, `shubh_enhi_ads` on v4-flash, `anushka` on v2 —
rather than one model's name sent to another. Until 2026-10-20 the preset assigned all four
inline, which overrides the caller's environment, so the `VOICE=ritu …` line above silently ran
`shubh` on `saaras:v3-realtime`; whatever it printed was never a v4 measurement.

**Bulbul v3** — 37 speakers (all selectable in the UI), 11 languages. Requested as
`linear16` @ 24 kHz, which *is* the bench's canonical format, so audio arrives with zero
transcoding and zero resampling — nothing between the vendor's samples and your ears.
Chunking is tuned for latency (`min_buffer_size: 50`).

**Saaras** — 14 language options including `auto` detect, and the `stream_type` latency/accuracy
tradeoff is exposed as a UI-selectable model variant (`saaras:v3-realtime@fast` vs
`@balanced`). Saaras accepts only 16 kHz/8 kHz, so canonical audio is downsampled on the
way in. Its **server-side VAD supplies `vad.speech_end`, which becomes t0** for every
latency measurement — the honest definition of "the user stopped talking".

STT and TTS languages are chosen **independently**, so `auto` in / `hi-IN` out is a valid
combination to test.

### Sarvam v4 — wired from the docs, never run

`saaras:v4` and `bulbul:v4-flash` are in the catalog, and **neither has completed a live call**:
there is no `SARVAM_API_KEY` in this checkout. Everything below was read from Sarvam's pages on
2026-10-20, and none of it is a measurement. To measure them:

```bash
cd backend
npm run sarvam:voices      # with a key, also diffs the table against the API's own speaker list
TTS_MODEL=bulbul:v4-flash STT_MODEL='saaras:v4@fast' npm run sarvam
```

What the docs say, and where:

- **The streaming STT model id is `saaras:v4`.** The
  [streaming spec](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe/realtime/ws.md)'s
  `model` enum, read 2026-10-20, is exactly `saaras:v3-realtime` and `saaras:v4`. The catalog
  used to offer `saaras:v4-realtime`, which that enum does not list; that id was never probed
  here, so whether the API took it is unknown. Saved rigs on the old id are carried over to the
  new one (`withDefaults` in `frontend/src/lib/rigs.ts`). The spec gives both models the same
  language enum, so v4 shares v3's list here. The "Global English" v4 adds has no language code of
  its own in that enum. The enum also has 10 more Indic codes (`ne-IN`, `kok-IN`, `ks-IN`, …) than
  the catalog's 14 options; they are not offered yet.
- **`bulbul:v4-flash` is "Same request/response contract as bulbul:v3"** per the
  [TTS streaming spec](https://docs.sarvam.ai/api-reference/text-to-speech/stream.md), whose
  `model` enum is `bulbul:v2`, `bulbul:v3`, `bulbul:v4-flash` and which lists 24000 among the
  socket's `speech_sample_rate` values for every model. So the provider sends v4-flash the config
  it sends v3, bar the default speaker.
- **Sarvam's own pages disagree on that config.** The
  [v4 Flash best-practices page](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/best-practices.md)
  gives the WebSocket `output_audio_codec` as "`wav`, `mp3` on WebSocket", and its socket examples
  send `wav`; the provider sends `linear16`, as it does for v3. The spec's own codec text says
  "currently supports MP3 only", which v3's measured linear16 already contradicts, so neither page
  settles it. If the first live call refuses linear16 on v4-flash, switch that model to `wav` —
  `stripWavHeader` already handles it. The same pages also disagree on `pitch` / `loudness`
  (spec: "NOT supported for bulbul:v3 or bulbul:v4-flash"; best-practices: ranges for both), but
  the provider sends neither.
- **It has its own speakers.** Persona ids of the form `<name>_<language>_<style>`
  (`simran_en_customer`), default `shubh_enhi_ads`; the docs say v3's default `shubh` is not valid
  on it. The provider picks its default speaker per model (v3 `shubh`, v4-flash `shubh_enhi_ads`,
  v2 `anushka`). The [Voices guide](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices)
  lists **222**, and the spec's `speaker` enum the same 222; the best-practices page says "**224**
  speaker IDs on the API today" and the [launch blog](https://www.sarvam.ai/blogs/bulbul-v4-flash/)
  "224 voice and style combinations". The two extra are the best-practices roster's Assamese
  personas, "Not in the accepted `language_code` list yet", so they are not offered.
  `npm run sarvam:voices` builds `src/providers/sarvam-catalog.ts` from the Voices guide, drops any
  language the spec's `language_code` enum does not list, and diffs the ids against the spec's
  speaker enum — still a doc table, not an API answer like Murf's or Cartesia's. The route to real
  evidence: best-practices says an unknown speaker "return[s] **400** with the live speaker list",
  and the script makes that call when a key is present (it has never run, so the 400's shape is a
  guess).
- **And its own languages, meaning the ones with personas:** en, hi, bn, gu, kn, mr, pa, ta and te.
  Sarvam's pages agree there are no Malayalam or Odia personas yet ("not yet offered on v4 Flash",
  [Bulbul model page](https://docs.sarvam.ai/api/getting-started/models/bulbul.md)), but
  best-practices lists all 11 `language_code` values as accepted ("`ml-IN` and `od-IN` are valid
  codes, but the roster has no `ml` / `od` personas yet"). So the catalog's 9 is a voice gap, not a
  vendor limit on the code.
- **Code-mixed personas are filed by this bench, not by Sarvam.** The 13 English–Hindi (`enhi`)
  personas have no language code. Sarvam's examples send them as `hi-IN`; offering them under
  `en-IN` too, with `shubh_enhi_ads` first so English lands on the default persona, is our choice.
  Whether a persona is refused under a language other than its own is untested — though the
  [change-the-speaker-voice](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/how-to/change-the-speaker-voice)
  page itself sends `simran_en_customer` with `language_code="hi-IN"`.
- **`bulbul:v2` now has its own seven speakers** (`anushka` …), from the TTS streaming spec. It
  used to be offered v3's list.
- **`bulbul:v3-beta` is an open question.** It is not in the TTS streaming spec's `model` enum,
  nor on the Bulbul model page, the Voices guide or the v4 Flash best-practices page — the pages
  checked on 2026-10-20. It stays in the catalog because nothing shows the API refusing it; one
  call with a key settles it.
- **Price:** ₹2.00 per 1,000 characters pay-as-you-go on [sarvam.ai/api-pricing](https://www.sarvam.ai/api-pricing)
  (Pro ₹1.85, Growth/Business ₹1.70), and "₹20 per 10,000 characters" on the launch blog. The docs
  pricing page still lists only v3. A [RuntimeWire report](https://runtimewire.com/article/sarvam-bulbul-v4-flash-pricing-launch)
  headlines "Rs 10 per 10,000 characters through November 12th"; neither Sarvam page shows that
  offer, so no promo is encoded.

### Everything is a WebSocket, except the LLM

Browser ↔ backend, Saaras, and Bulbul are all full-duplex WebSockets. The LLM leg is the
exception: no major vendor offers a WebSocket chat API, so LLM providers stream over HTTP
(SSE). That leg is off the audio path — it produces text, and its only latency contribution
is `llmTtftMs`, which is measured separately.

Keep **Mock (echo)** selected as the LLM while evaluating Sarvam in isolation: it replies
with a fixed sentence at a fixed ~180ms, so any variance you see in TTFA is Sarvam's, not
a model's. Switch to Gemini once you want the real three-leg number.

## Gemini (LLM leg)

Gemini Flash is the LLM, so the headline combination is **Saaras → Gemini Flash → Bulbul**,
all three selectable from the UI.

```bash
echo 'GOOGLE_API_KEY=your_key' >> backend/.env
cd backend
npm run gemini:selftest      # 37 checks, no key or network needed
npm run gemini:live all      # real TTFT for all 26 verified combinations
```

### Reasoning depth is the latency dial

Thinking dominates TTFT — often more than a second, which for a voice loop is the whole
budget. So reasoning level is part of the **selectable model id** and shows up in the UI:

```
gemini-3.1-flash-lite@minimal      thinkingConfig.thinkingLevel = "minimal"
gemini-3.8-flash@off               thinkingConfig.thinkingBudget = 0
```

The two fields are mutually exclusive; the API rejects a request carrying both.

### Support does not follow the docs — the catalog is measured, not assumed

Every entry in `catalog.ts` was verified against the live API. Unsupported pairings are
simply absent, so the UI cannot produce a 400. What the probing found:

| Model | Best voice setting | Median TTFT | Notes |
|---|---|---|---|
| `gemini-3.1-flash-lite` | `@minimal` | **858ms** | fastest measured; `@off` also works |
| `gemini-3.5-flash-lite` | `@minimal` | 946ms | `@off` **rejected** |
| `gemini-3.5-flash` | `@off` | 980ms | both fields work |
| `gemini-3.6-flash` | `@minimal` | 1160ms | `@off` **rejected** |
| `gemini-3.8-flash` | `@off` | 1186ms | `@minimal` **rejected** |
| `gemini-3.7-flash` | `@low` | 1712ms | can never reach 0 thinking tokens |

Three things the documentation got wrong for these models:

- **`minimal` is rejected by `gemini-3.8-flash` and `gemini-3.7-flash`**, despite the docs
  saying Flash models support it and default to it.
- **`thinkingBudget: 0` is rejected by `gemini-3.6-flash` and `gemini-3.5-flash-lite`**, and
  on `gemini-3.7-flash` it is accepted but ignored — that model always thinks.
- **`gemini-2.5-flash` and `-lite` now return 404** ("no longer available to new users"), so
  they are not offered at all.

Re-measure at any time with `npm run gemini:live all`; latency numbers are medians of 3
runs and move around by a couple hundred ms.

Two more behaviours worth knowing:

- **`temperature` is not sent unless you set it.** Gemini 3 warns that moving off the
  default can cause looping or degraded output.
- **Reasoning parts never reach the TTS.** Streamed parts flagged `thought: true` are
  filtered, so only speakable answer text is synthesised.
- **A short reply arrives in essentially one chunk**, so TTFT ≈ full generation time.
  Streaming buys you little on one-sentence answers; the win comes from short prompts and
  no thinking.

### Testing the real stack headlessly

`scripts/smoke.mjs` drives the actual WebSocket protocol with any provider combination, so
you can measure real vendor latency from a typed turn with no microphone:

```bash
cd backend
STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' \
LLM=google-llm LLM_MODEL='gemini-3.1-flash-lite@minimal' \
TTS=sarvam-tts TTS_MODEL=bulbul:v3 VOICE=shubh LANG=en-IN \
node scripts/smoke.mjs pipeline
```

It prints every metric mark, so you can see exactly where the time went. Swap any leg back
to a mock to isolate which vendor is responsible.

## Cartesia (Sonic TTS + Ink STT)

**Sonic is TTS-only** — Cartesia's speech recognition is a separate family, `Ink`, so the
input leg uses `ink-2` / `ink-whisper`. Both legs are WebSockets.

| Leg | Models | Endpoint |
|---|---|---|
| TTS | `sonic-3.6` · `3.5` · `3` · `sonic-turbo` · `sonic-2` | `wss://api.cartesia.ai/tts/websocket` |
| STT | `ink-2` · `ink-whisper` | `wss://api.cartesia.ai/stt/websocket` |

```bash
echo 'CARTESIA_API_KEY=your_key' >> backend/.env
cd backend
npm run cartesia          # Sonic -> Ink round trip
npm run cartesia:voices   # regenerate the voice library + measure language support
```

Both legs run natively at **24 kHz pcm_s16le** — the bench's canonical format — so neither
transcodes nor resamples. STT audio goes up as raw binary frames, not base64.

### 934 voices, 44 languages, and a different language set per model

The eight voice ids this file used to list were a rounding error: `GET /voices` returns **934
voices across 44 languages** — 417 English, **49 Hindi**, 10 Tamil, 9 Telugu, and so on down
to one Ukrainian. They are all in the picker now, filed under their language, generated into
`src/providers/cartesia-catalog.ts` by `npm run cartesia:voices`.

Two things that generator establishes which no doc page states:

**Which languages a model takes is per model, and the spread is enormous.** One short live
utterance per model/language pair, 220 of them:

| Model | Languages accepted |
|---|---|
| `sonic-3.6` | **all 44** |
| `sonic-3.5` · `sonic-3` | 42 — everything but Odia and Urdu |
| `sonic-turbo` | 9 — `de en es fr hi ja ko pt zh` |
| `sonic-2` | 8 — the same minus Hindi |

The older models answer an unsupported language with *"The language is not supported by this
model"*, and a few pairings with *"The requested model has been sunsetted"*. Since the catalog
is what the UI renders, those combinations are simply absent from it: pick `sonic-2` and the
language list shortens to eight, taking any voice that no longer fits with it.

**A voice is not bound to the language it is filed under.** An English voice speaking Hindi
is accepted, and so is the reverse (measured). The grouping exists to make 934 options
navigable — the same thing [play.cartesia.ai](https://play.cartesia.ai/voices?language=hi)
does — not to constrain the pairing. To cross it, paste the id into the **Voice id** field,
which Cartesia now also accepts (`acceptsVoiceId`), and which is how a cloned voice gets in.

Verified end to end in Hindi: `Amrit` on `sonic-3.6`, 281ms TTFB, transcribed back by Saaras
at 9/10 words (the difference is a nuqta).

```bash
cd backend
TTS=cartesia-tts TTS_MODEL=sonic-3.6 VOICE=97303aad-1a66-4edf-870a-58e6ba545005 TTS_LANG=hi \
STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' STT_LANG=hi-IN \
  npx tsx scripts/roundtrip.ts "हमारी वापसी अवधि खरीद की तारीख से तीस दिन है।"
```

Because five models share one library, the voices are held once on the provider as
`voicesByLanguage` and the models name only their language codes — nesting them per model
sent the library five times and made `/api/catalog` a 613 KB response instead of 175 KB.

### `max_buffer_delay_ms: 0` is a quality trap

This is the one setting that matters most, and the obvious value is wrong. Measured on one
sentence fed word by word (one-shot reference renders **3.44s** of audio):

| `max_buffer_delay_ms` | TTFB | Audio rendered |
|---|---|---|
| `0` | 88ms | **9.20s** — every token voiced as its own utterance |
| `100` | 118ms | 3.60s |
| **`250`** (what we use) | 110ms | 3.52s |
| default (`3000`) | 105ms | 3.60s |

With `0`, Sonic renders 2.6x too much audio with word-isolated prosody, and words get
dropped when transcribed back ("the date, uh, purchase"). Pipecat can afford `0` because it
aggregates text into sentences upstream; this pipeline streams raw LLM tokens, so Sonic has
to do the aggregating. **250ms buys correct prosody for about 20ms of TTFB.** Sarvam's
Bulbul is unaffected — its `min_buffer_size` already aggregates.

### Two protocol quirks the adapter absorbs

- **Cartesia emits many `is_final: true` messages per utterance** — one per word or phrase,
  meant to be concatenated (`"Our"` / `"refund"` / `"window is"` ...). Sarvam sends one
  final per whole turn. Forwarding Cartesia's as finished turns would fire one LLM call per
  word, so segments are accumulated and surfaced as partials; the real boundary is
  `flush_done`, the ack of `finalize`.
- **There is no server-side speech-end event.** A local energy VAD (`src/audio/vad.ts`)
  supplies one, which both marks t0 for the metrics and triggers `finalize` instead of
  waiting on Cartesia's silence timer. Sarvam uses its own `vad.speech_end`, so be aware the
  two vendors' t0 comes from different sources — same definition, different detector.

Control frames are **raw text**, not JSON: `finalize` then `close`.

### Measured

`ink-2` streams word-level segments from ~1.0s; `ink-whisper` returns whole-utterance
finals but not until ~3.3s, so `ink-2` is the voice-agent choice. Round trips, all passing:

| Combination | Transcript accuracy |
|---|---|
| Sonic -> Ink | 11/11 words |
| Bulbul -> Ink | 11/11 words |
| Sonic -> Saaras | 10/11 (`thirty` -> `30`) |
| Bulbul -> Saaras | 10/11 (`thirty` -> `30`) |

Through the full pipeline with Gemini, Sonic added only ~95ms on top of the LLM's TTFT
(TTFA 1110ms, of which `llmTtftMs` was 1015ms).

Any TTS and STT can be paired across vendors — that is the point:

```bash
cd backend
TTS=cartesia-tts TTS_MODEL=sonic-3.6 STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' \
  npx tsx scripts/roundtrip.ts
```

## Murf (Falcon 2.1 TTS)

**Murf is TTS only** — there is no Murf STT, so pair it with Saaras or Ink on the input leg.
Verified end to end against the live API on 2026-09-05 (`murf-tts -> sarvam-stt` round trip,
91% word overlap on both models) — **over the WebSocket**. On 2026-11-05 Falcon was moved to
Murf's India-region HTTP endpoint, and that path has **not** completed a live call yet.

| Model | Endpoint now used | TTFB | Voices |
|---|---|---|---|
| `falcon-2.1` | `POST https://in.api.murf.ai/v1/speech/stream` | **unmeasured** | 137 |
| `gen2` | `wss://api.murf.ai/v1/speech/stream-input` | ~1.75s (measured 2026-09-05) | 163 |

The ~186ms (~90ms socket-warm) that made Falcon the fastest TTS here was measured on
`wss://global.api.murf.ai/v1/speech/stream-input` on 2026-09-05, and belongs to that path only.
Gen2 is here for comparison only.

```bash
echo 'MURF_API_KEY=your_key' >> backend/.env
cd backend
npm run murf:selftest     # 47 checks, no key needed — both transports + catalog invariants
npm run murf:http:probe   # the open questions about the HTTP path, asked of Murf (bills a little)
npm run murf:probe        # re-measures the WebSocket request shape and the buffering behaviour
npm run murf:voices       # regenerates src/providers/murf-catalog.ts from the live API
```

Requested as raw `PCM`, `MONO`, 24 kHz — the bench's canonical format, so no resampling.
A RIFF header is stripped if one shows up anyway (`stripWavHeader`, shared with Sarvam).

### Falcon over HTTP: what the docs say, and what that costs the measurement

Everything in this subsection is from Murf's docs as read on 2026-11-05
(`api-reference/text-to-speech/stream`, `api-reference/text-to-speech/stream-input`,
`text-to-speech/streaming`, `text-to-speech/data-residency`, `resources/rate-limits`, `resources/faq`).
None of it has been checked against the vendor. `npm run murf:http:probe` asks most of it directly
— acceptance of the body, serving region, byte format, cold and warm TTFB on the India host against
the global one, delivery speed, and the segmentation's rendered duration and boundary gaps — and
should be run before any of it is quoted as measured. It deliberately does **not** test the 429 at
the concurrency limit, whether an aborted request frees its slot at once, or the 3,000-character
limit.

- **One complete `text` per request.** `/v1/speech/stream` streams audio *out* but takes no
  incremental text *in*, unlike `stream-input`. So the provider buffers LLM tokens and sends
  everything up to the last sentence end as one request, strictly one request at a time, with the
  remainder on `flush()`. A sentence end is Latin `.!?` followed by a space (not after `Dr`, `e.g`,
  `p.m`, `U.S` or a list number), CJK `。！？` or Devanagari `।` with or without one, or a line break.
  A segment is never shorter than 20 characters (CJK counted double), so `Sure!` waits for the
  next sentence rather than becoming its own synthesis, and never longer than 500, cut at a clause
  or word boundary — under the FAQ's *"up to 3,000 characters per request"*.
- **What that does to the numbers.** Falcon's TTFB on this path includes the LLM's time to finish
  its first segment; it is not comparable to a token-streaming vendor's TTFB, nor to the WebSocket
  figure above. Two costs are unmeasured: rendered duration against a one-shot reference (see
  *Buffering* below for why that matters), and — because a segment's successor is only requested
  once its whole response has arrived — a silent gap at every segment boundary if Murf delivers
  audio at about real time. Section 7 of the probe measures both.
- **Connection reuse.** `fetch` keeps the connection alive, so only the first request to the host
  pays DNS+TCP+TLS. Later segments, and turns that start while it is still open, do not. The
  WebSocket providers handshake on every turn (Gemini TTS behaves like this one). Compare
  first-turn numbers with first-turn numbers.
- **Regions.** The docs list 11 regional hosts plus `global.api.murf.ai`, and say *"Data residency
  is only available for the Falcon 2.1 TTS model"*. So only Falcon goes to `in.api.murf.ai`.
  `MURF_HTTP_URL` points it at any other host without a code change. Murf also documents
  `wss://in.api.murf.ai/v1/speech/stream-input`: the same region on the WebSocket, which takes text
  incrementally and would avoid the segmentation entirely. It is not used because the HTTP
  endpoint is the one that was asked for.
- **Concurrency.** Default 2 in-flight requests on a regional host (5 on US-East); *"each in-flight
  request uses one slot until its audio finishes"*. Sending segments one at a time keeps a turn
  to one slot, so two simultaneous sessions on one key sit exactly at the limit. A third concurrent
  request gets the documented `429`. That could be three sessions, or a barge-in whose aborted
  request has not released its slot yet; whether that happens immediately is undocumented for HTTP.
  A refused request is surfaced with Murf's text and `Retry-After`, ends the turn, is not billed,
  and is not retried. A retry inside the measured window would hide the failure in the latency.
- **Body.** `text`, `voiceId`, `model: "falcon-2.1"` (the stream reference, read 2026-11-30:
  *"The earlier identifiers falcon-2, falcon2 and FALCON are still accepted and use Falcon 2.1"*),
  `format: "PCM"`, `sampleRate: 24000`, `channelType: "MONO"`, `style: "Conversational"` (the same
  page: Falcon 2.1's style is Conversational, and that is the field's default), `rate`, `pitch`,
  and `locale` — which replaces the deprecated `multiNativeLocale`. `volumeOffset` is left unset,
  so Murf keeps the model's own level (the default is 0). The catalog id is `falcon-2.1`. A saved
  rig or start config still naming `falcon-2` is carried onto that id, and the session record stores
  `falcon-2.1`; both price at the Falcon 2.1 rate.
- **Bytes.** The docs describe PCM as *"headerless little-endian 16-bit samples"* only on the
  WebSocket page. On HTTP the provider assumes the same, strips a RIFF header if one arrives (even
  split across chunks), and carries an odd byte across chunk boundaries within a response.
  A 2xx carrying JSON is treated as an error, never as audio.
- **Timeouts.** 15s for the response headers, then 10s between body chunks. Neither caps the whole
  response, which lasts as long as Murf takes to stream a segment.
- **Gen2.** Murf's streaming guide now says *"The Gen2 model has been decommissioned for
  streaming"*. The stream-input reference says that endpoint *"serves the Falcon model only"* and
  calls `api.murf.ai` *"a legacy alias that always resolves to us-east"*. None of that has been
  re-measured. Gen2 stays on the WebSocket it was verified on, and may now fail there.

### The three things the docs get wrong

Every one of these was a live error before it was measured, and each is now a field on
`MurfModelProfile` in `MurfTtsProvider.ts` rather than a constant buried in the socket code.

**1. Each model has its own voice catalogue.** Falcon 2 publishes 137 voices, Gen2 163, and
only 100 are shared. Asking one for the other's voice is a hard failure:

```
Invalid voice_id: en-US-imani. The specified voice is not supported for the
selected model (FALCON). Note: Falcon-2 and Gen2 each have their own voice catalog.
```

So voices and locales hang off the **model** in `catalog.ts`, not off the provider —
`ModelEntry.voices` / `.languages`, read through `voicesFor()` / `languagesFor()`, whose rule
is *a model's own list wins*. Changing the model in the UI re-picks any voice or language the
new model does not offer. The lists themselves are generated: `npm run murf:voices` rewrites
`src/providers/murf-catalog.ts` from `GET /v1/speech/voices?model=FALCON|GEN2`, the query
values the committed table was fetched with on 2026-09-05. The voices reference (read
2026-11-30) lists `model=falcon-2.1` and `model=gen2`; those query values have not been run,
so the script still sends the measured ones and the table has not been regenerated since.

**2. Gen2 is not on the global host.** It closes with `1008 Gen2 Model is not available in
global.api.murf.ai`. Each model therefore carries its own transport and host. Falcon answered on
both WebSocket hosts, the global one ~3x faster from here; it has since moved to the India HTTP
endpoint (above).

**3. A voice id has two accepted spellings, and only one of them is checkable.** The API
returns qualified ids — `hi-IN-namrita` — but both endpoints also resolve the bare display
name the docs use, `Namrita` (verified: 3/3 on the websocket, and the documented `curl`
against `POST /v1/speech/stream` returns a real WAV). Resolution is per model either way:
`Imani` and `en-US-imani` are both refused on Falcon because that voice is Gen2's. The
catalog therefore stores the qualified ids — they are what the API publishes and what can be
checked against a model's list — while the **Voice id** field accepts either.

What turned out **not** to matter, measured across all 14 permutations in `murf:probe`: the
`api-key` header and the query param both authenticate, `voiceId` and `voice_id` are both
accepted, and `falcon-2` / `FALCON` / `Falcon` are interchangeable. The three ambiguities
this file used to warn about were never the problem — the voice catalogue was.

### Voices: the dropdown is not the whole list

Beyond the per-model lists, Murf takes cloned and Voice Library ids, so the Murf entry sets
`acceptsVoiceId: true` and the picker grows a **Voice id** field next to the dropdown. A
non-empty id wins over the selection and goes to Murf verbatim. It is one catalog flag — set
it on any other vendor measured to accept an id a dropdown cannot enumerate. Nothing is
validated locally: an id the vendor rejects comes back as its own error rather than as a
silently different voice.

Two rules the provider applies to whatever id it is handed:

- A **locale-prefixed id** is a catalogue voice, so the default `Conversational` style rides
  along. (A style a voice does not list is tolerated — `en-IN-isha` publishes none and
  renders fine — but a voice id from the other model's catalogue is not.)
- Anything else — a bare display name, a cloned or Voice Library voice — cannot be matched to
  a catalogue entry here, so **no style is sent** and Murf applies the voice's own.

### Locales, not languages

Murf names locales: `en-US`, never `en`. Other legs of this bench speak bare ISO codes, and a
bare one is refused — *"Locale 'en' is not a recognized or supported locale for the Falcon
model"*. So the provider widens a bare code to the first locale that model publishes for that
language (`en` → `en-US`, `hi` → `hi-IN`) and drops anything still unrecognised rather than
sending it to be refused; the voice's own locale is the right fallback. A mismatched pairing
is *not* an error — a `hi-IN` voice with `multi_native_locale: en-US` renders — which is what
multinative speech is for.

### Buffering: the Cartesia trap does not apply here

This is the WebSocket path (Gen2's now, and Falcon's until 2026-11-05). Falcon's HTTP path sends
whole-sentence segments instead, and its rendered duration is unmeasured — see above.

Cartesia's Sonic voiced every token as its own utterance at `max_buffer_delay_ms: 0` — 2.6x
too much audio. Murf, measured against a one-shot reference of the same sentence (3.48s):

| `max_buffer_delay_in_ms` | TTFB | Audio rendered |
|---|---|---|
| one-shot reference | 90ms | 3.48s |
| `0` | 84ms | 3.96s |
| `100` | 83ms | 4.28s |
| `250` | 97ms | 4.28s |
| vendor default | 81ms | 4.28s |

Word-by-word costs 14-23% extra audio at every setting, and `0` is the *closest* to the
reference rather than the worst — Murf aggregates sensibly on its own. TTFB is flat across
the range, so there is nothing to buy by tuning it: the provider leaves the delay at the
vendor default and sets only a small `min_buffer_size`. Re-check with stage 3 of `murf:probe`.

### What the 47 self-test checks do and do not prove

They run the real provider against local fakes speaking Murf's WebSocket and HTTP dialects,
covering sentence segmentation, one request in flight, odd-byte chunk reassembly, base64
decoding, the `final` flag, `voice_config` ordering, `end` flags, one shared `context_id`,
header-not-URL auth, RIFF stripping, error surfacing, barge-in, text queued before the socket
opens, the per-model wire shape, and the catalog invariants that keep one model's voice off
another. **A fake cannot prove Murf accepts any of it** — that is what `murf:probe` and a real
`roundtrip` are for, and it is the lesson from the Gemini `thinkingLevel` bug: green checks
against my own assumption told me nothing about what the vendor would accept. Here they told
me nothing about the voice catalogue either, which is exactly where the live API bit.

## The five late providers, and what contact with the vendor changed

Gemini TTS, Gemini Transcribe, OpenAI Realtime, OpenAI LLM and ElevenLabs TTS were added on
2026-09-05 and written entirely from documentation. **All five have now completed live calls**,
on the same date. This section is the record of that: what was measured, and what contact with
the real APIs corrected.

Keep the distinction that made this section necessary in the first place. A live round trip
proves the request shape, the auth, the audio format and the decode path. It does **not**
upgrade the self-tests: every provider suite still runs against local fakes written to
agree with our own hypotheses, and a green suite remains worth nothing as vendor evidence. Only
`roundtrip`, `smoke`, `realtime:probe` and `models` touch a vendor.

### What was run, and what came back

| Provider | Live check | Result |
|---|---|---|
| `elevenlabs-tts` | `npm run elevenlabs` (→ `cartesia-stt`) | transcribed back at 91% word overlap; `pcm_24000` served on this account tier |
| `gemini-tts` | `npm run gemini:speech` (→ `gemini-stt`) | 101 SSE frames, 4.0s of audio, transcribed back |
| `gemini-stt` | `roundtrip` from both `elevenlabs-tts` and `gemini-tts` | full transcript, correct at the word level |
| `openai-llm` | `node scripts/smoke.mjs pipeline` | streamed, and reported vendor token counts |
| `openai-realtime` | `smoke.mjs realtime` **and** `npm run realtime:probe` | answered text and speech; billed audio tokens as audio |

### Measured time-to-first-byte

One fixed sentence, warm socket. The **Samples** column is not decoration — these rows are not
all the same kind of number, and averaging them in your head would be wrong. Only the first three
are medians of a repeated run; the realtime and STT rows are single observations and should be
read as "about this", not as a characteristic of the model.

| Leg | Model | TTFB | Samples | Read it as |
|---|---|---|---|---|
| `elevenlabs-tts` | `eleven_flash_v2_5` | **426ms** | median of 3 | one-shot text; 837ms streaming word-by-word |
| `elevenlabs-tts` | `eleven_multilingual_v2` | 717ms | median of 3 | one-shot text |
| `gemini-tts` | `gemini-3.1-flash-tts-preview` | 1798ms | median of 3 | streaming SSE, but see the caveat below |
| `gemini-tts` | `gemini-2.5-flash-preview-tts` | ~4871ms | 2 runs | one-shot `:generateContent` — whole-generation time, **not** a TTFB |
| `openai-realtime` | `gpt-realtime-2.1` | 955ms | 1 run | first audio after commit, real speech in |
| `openai-realtime` | `gpt-realtime-2.1-mini` | 976ms | 1 run | first audio after commit, text in |
| `gemini-stt` | `gemini-3.5-transcribe-live` | ~365ms | 1 run | final transcript after the local VAD called t0 (first partial ~1.0s) |

`gemini-2.5-flash-preview-tts` is the clearest case of a number that must not be read as a TTFB.
It is served by `:generateContent`, which returns one complete body, so the ~4.9s *is* the
generation. Only `gemini-3.1-flash-tts-preview` streams.

### A bug that only a live call could have found

The `gemini-stt` socket closed **1006, mid-turn, twice**, after several good partials. The
provider reported the error and emitted no final — which above the provider layer is not an
error but a **hang**, `PipelineSession` blocked forever on an `onFinal` that would never come,
with the banked transcript discarded.

The close handler now salvages: an abnormal close emits whatever transcript is banked, then
reports the error. `emitFinal` is idempotent, so a turn that already finalized emits nothing
twice, and a deliberate `close()` never takes this path. Four checks in
`gemini:speech:selftest` cover it, and they go red against the old handler.

The 1006 itself was **not** reproduced on demand: 6/6 idle sessions survived 15s, one survived
120s, and every subsequent round trip succeeded. Both occurrences were minutes after the account
was topped up. It is recorded here as rare and unexplained, not as a characterised failure mode
— the fix is about not losing a turn when it happens, not about knowing why it does.

### The Gemini Live API transcription wire, as actually observed

Worth writing down because the docs describe none of it precisely, and one field is the whole
turn boundary:

```
<< {"setupComplete":{}}
<< {"serverContent":{},"voiceActivity":{"type":"ACTIVITY_START","audioOffset":"0.200s"}}
<< {"serverContent":{"interimInputTranscription":{"text":"Our refund window is"}}}   <- partial
>> {"realtimeInput":{"audioStreamEnd":true}}                                          <- local VAD
<< {"serverContent":{"inputTranscription":{"text":"...date of purchase."}}}           <- FINAL
<< {"serverContent":{"generationComplete":true}}                                      <- boundary
<< {"serverContent":{},"voiceActivity":{"type":"ACTIVITY_END","audioOffset":"3.297s"}}
```

- `interimInputTranscription` and `inputTranscription` are **different fields**, not the same
  field with a flag. The first is speculative and rewritten; the second is a finalized segment.
- **`turnComplete` was never observed.** `generationComplete` is what actually ends the turn.
  The provider accepts either, which is the only reason this worked first time.
- `VoiceActivity` — undocumented when this was written — turns out to carry
  `{type: ACTIVITY_START|ACTIVITY_END, audioOffset}`. It arrives *after* the final transcript,
  so it is still no use as t0, and the local VAD stays.
- The final transcript lands ~350-560ms after `audioStreamEnd`.
- Audio sent *after* `audioStreamEnd` is accepted, and in a controlled A/B the run that kept
  streaming trailing silence got a complete final transcript while the run that stopped
  immediately got only a truncated interim. The provider does not stop pushing audio at
  finalization, and on this evidence it should not start.

### One inference that looked measured and was not

`ListModels` reports no `streamGenerateContent` for any Gemini TTS model, which reads like
proof that Gemini TTS cannot stream. It is not — that field never lists
`streamGenerateContent` for *any* model, including ones that certainly stream. Google's
changelog says the opposite outright: streaming speech generation is supported, on
`gemini-3.1-flash-tts-preview` and only there. Absence from that list is not evidence of
absence, and the catalog now follows the changelog rather than the inference.

### Gemini TTS is the odd one out, and its TTFB is not comparable

Gemini TTS **cannot accept incremental text**. The request carries one complete body;
`stream: true` streams audio *out*, never text *in*, and the TTS model pages list "Live API:
not supported", so there is no socket to feed either. `GeminiTtsProvider` therefore
accumulates on `pushText` and issues a single request on `flush()`.

The consequence matters more than the mechanism: **its time-to-first-byte includes the entire
LLM generation**, because nothing can be sent until the LLM is finished. Cartesia's ~174ms and
Murf's ~186ms (its 2026-09-05 WebSocket path) are time to the first frame of a stream that
started while the model was still writing. Murf's Falcon now sits between the two: on its HTTP
path each request waits for a finished segment of whole sentences, not the whole reply. Putting Gemini's number in the same column would be comparing two different quantities.
Read it as end-of-LLM → first-audio.

Only `gemini-3.1-flash-tts-preview` streams the audio back, which is the one thing keeping its
first-frame number meaningful at all; the two 2.5-series models return the whole utterance in a
single response and are deprecated in Google's own favour of the 3.1 model.

### Gemini publishes no speech-end event, so t0 comes from the local VAD

t0 for every latency number in this bench is the moment the user stopped speaking. Gemini's
Live API has no speech-end event — `speechState` is deprecated in favour of a `VoiceActivity`
message whose definition Google has not published, and the only documented turn boundary is the
*arrival* of a finalized transcript, which lands after the server's silence timer has already
expired. Using that as t0 would fold the vendor's endpointing delay into every measurement and
make Gemini look faster than it is.

So `GeminiSttProvider` uses the same local `SpeechEndDetector` as Cartesia, and sends
`audioStreamEnd` immediately — which Google's docs describe as bypassing the server-side silence
wait. Same t0 definition as every other provider, different detector. That is the rule, not an
exception to it.

### OpenAI Realtime: the docs and the schema disagree, and the schema wins

The prose guides still show the flat session shape (`input_audio_format`, `output_audio_format`,
`turn_detection` at the top of `session`). OpenAI's published API schema shows the GA object is
nested — `session.audio.input.format`, `session.audio.output.voice` — with a required
`type: "realtime"`. The provider follows the schema; the flat shape is the stale half.

Two things fall out of that schema that are unusually convenient here:

- The audio format object's own docstrings read *"The audio format. Always `audio/pcm`"* and
  *"The sample rate of the audio. Always `24000`"*. 24 kHz PCM16 mono is exactly
  `CANONICAL_SAMPLE_RATE`, so this is the one vendor leg in the bench that needs no resampling
  in either direction.
- `turn_detection` offers `server_vad` and `semantic_vad`. `server_vad` is what maps onto this
  bench's `t0`, since `input_audio_buffer.speech_stopped` is a speech-end event of exactly the
  kind Gemini lacks.

### Realtime billing needed a new shape in the ledger

OpenAI's realtime models publish **two token prices in one request** — on `gpt-realtime-2.1`,
audio is $32/$64 per 1M in/out while text is $4/$24. A single `input`/`output` pair cannot say
that, and a realtime turn is almost entirely audio tokens, so pricing one at the text rate would
understate it ~8x *while still looking like a plausible number*.

`LegUsage` therefore carries `audioInputTokens`, `audioOutputTokens` and
`cachedAudioInputTokens`, each obeying the same containment rule as the existing breakdown
fields — a total always includes its parts — and `Rate` carries `audioInput` / `audioOutput` /
`cachedAudioInput`. `priceLeg` splits the leg and bills each half at its own rate.

The guard matters as much as the arithmetic: **a leg reporting audio tokens against a rate that
has only one token price is left unpriced**, with a reason saying so, rather than billed at the
text rate. Silence beats a wrong number that looks right.

### ElevenLabs: the buffering knobs are pointed at quality, not latency

ElevenLabs exposes `chunk_length_schedule` and `auto_mode`, the same class of control as
Cartesia's `max_buffer_delay_ms` — and this pipeline streams raw LLM tokens with no sentence
aggregation upstream, which is precisely the condition under which Cartesia at `0` voiced every
token as its own utterance and rendered 2.6x too much audio.

That question has now been **measured**, and the probe is committed —
`npm run elevenlabs:buffer` re-runs it. Same method used on Cartesia and Murf: a fixed
140-character text synthesised one-shot for a reference (8.08s), then streamed word by word at
~40ms/word under each setting, comparing rendered audio duration rather than TTFB. Median of
three trials each.

| Setting | TTFB | Rendered | Verdict |
|---|---|---|---|
| `auto_mode: true` | 465ms | **13.89s = 172%** | the Cartesia fault, on this vendor |
| `[120,160,250,290]` (vendor default) | 1298ms | 7.85s = 97% | safe, slow |
| `[50,160,250,290]` **shipped** | **837ms** | 7.89s = 98% | safe, and ~460ms faster |
| `[50,120,160,250]` | 859ms | 7.99s = 99% | safe; the later steps buy almost nothing |
| `[20,50,120,160]` | — | — | refused: `invalid_generation_config` |

Two findings, both load-bearing:

1. **`auto_mode: true` really is the Cartesia trap.** 178% of the reference duration is the
   signature of text fragmented into separately voiced utterances. The vendor's warning about
   partial sentences is accurate, and this pipeline is exactly the case it warns about. The
   provider sends `false`, and that is now a measurement rather than a precaution.
2. **Shortening the first step does not reproduce the fault.** Every accepted schedule rendered
   within 97-99% of the one-shot reference, and of each other, while the first step alone moved
   TTFB by ~460ms. 50 is the floor; 20 is refused outright.

So the schedule now opens at `[50,160,250,290]` and the later steps keep the vendor's values.
What this does **not** establish: rendered duration catches word-isolation, the gross fault, and
nothing subtler. Nobody has listened to these samples side by side, and the vendor still claims
longer inputs read better. If ElevenLabs prosody is ever suspect, restore `120` as the first
step before looking anywhere else.

### Two vendor facts that outrank the docs

**ElevenLabs bills the API in dollars per character, not in credits.** The credit pool is the
subscription product and a separate billing system; pricing this leg off credits overstates it
about 3x. Flash and Turbo are $0.05 per 1K characters, `eleven_multilingual_v2` $0.10. An
unlisted model falls back to the expensive tier, because for an unchecked number an
overestimate is the safer direction. A promotional banner offering 50% off API pricing *for
life* was live on 2026-09-05; an account that took it pays half these rates.

**ElevenLabs' default voices are on a hard sunset.** The help centre states all default voices
expire **2026-12-31** and are *already* unavailable on accounts created after March 2026. The
three ids in the catalog — George, Rachel, Sarah — are therefore expected to fail outright on a
new account, and the free-text voice id field is the working path rather than a convenience.
The replacement voices are named in the docs but their ids are not published, so the real fix is
a generated catalog from `GET /v2/voices`, exactly as `murf-voices.ts` and `cartesia-voices.ts`
already do. This vendor is a stronger case for generation than either of those, because its ids
have a published expiry date.

`eleven_turbo_v2_5` is kept only for comparison and labelled deprecated — the vendor's own
wording is to use Flash over Turbo "in all use cases". `eleven_v3` is absent because the docs list it as
excluded from this socket (v3 dialogue has its own endpoint) — documented, not observed. `eleven_v3_conversational` is absent on the weaker
ground that only `eleven_v3` is *explicitly* excluded — it may well work here, and it is the one
model that would give this bench a mid-latency multilingual option, so it is the first thing
worth probing.

### Known undercounts, stated rather than hidden

- **OpenAI Realtime** enables input transcription (the speech-to-speech model emits no user
  transcript of its own, so the transcript panel would otherwise be empty). That ASR runs on a
  separate model billed **per minute**, which the realtime leg does not meter. A realtime total
  is a floor by that add-on.
- **Gemini bills STT in tokens**, not seconds — an exception to this bench's "STT in seconds of
  audio" convention. The rate on file is Google's own blended per-minute figure, flagged
  `ambiguous` because a blended rate averages over an assumed transcript length. Google's Live
  API *does* report `usageMetadata` broken down by modality, but `SttEvents` has no `onUsage`
  channel to carry it — only the LLM slot does — so the leg is counted locally and marked `local`
  rather than `vendor`. That is a real vendor count left on the table, not an estimate that could
  not be improved; closing it means widening the STT interface, which no other vendor here needs.
- **The GPT-5.6 family bills cache writes** as a separate line the API does not report, so it
  cannot be priced here. `gpt-5.6-sol` is also on promotional pricing through at least
  2026-11-21, with no published post-promo number to step to.

### How to re-verify these

Every command below has been run against the live vendor on 2026-09-05. Re-run them after any
change to a request shape. (Nova Sonic's commands are not in this list — none of them has ever
been run against AWS; they are in its own section below.)

```bash
cd backend
npm run gemini:speech      # Gemini TTS -> Gemini Transcribe round trip
npm run elevenlabs         # ElevenLabs TTS -> Cartesia Ink round trip

# any pairing works; mix vendors to isolate a bad leg
TTS=gemini-tts TTS_MODEL=gemini-3.1-flash-tts-preview VOICE=Kore TTS_LANG=en-US \
STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' STT_LANG=en-IN \
  npx tsx scripts/roundtrip.ts "Our refund window is thirty days from the date of purchase."

# the OpenAI LLM leg, through the full protocol (needs npm run dev)
STT=mock-stt LLM=openai-llm LLM_MODEL='gpt-5.6-luna@none' TTS=mock-tts \
  node scripts/smoke.mjs pipeline
```

```bash
# the realtime leg with real SPEECH in, which smoke.mjs cannot do (it sends text,
# so it never bills a single audio input token)
npm run realtime:probe

```

`npm run realtime:probe` is the only check that exercises the audio-in half of a speech-to-speech turn,
and therefore the only one that can tell whether `audioInputTokens` is reported at all. It
asserts the audio breakdown is non-zero, is contained by its total, and prices — a realtime leg
billed entirely at the text rate would understate the turn ~8x while still looking like a number.

Everything in THIS section is measured — it covers the five providers above, not Nova Sonic,
which has never completed a call. The self-tests are not measurements either: they run against
local fakes, and per the claim-discipline rule a green suite may never be restated as vendor
evidence.

## AWS Nova Sonic — wired end to end, and NOT yet verified

Added 2026-09-17 as the third *implemented* realtime provider, after the mock and OpenAI Realtime. **It has never completed a call**, because this
repo has no AWS credentials. That made it the first implemented provider here whose request shape
rests entirely on documentation (`anthropic-llm` has since joined it — see the section below), and this section exists so nobody mistakes "119 checks pass" for
"it works".

Read this next to the section above. Those five providers spent a day in exactly this state and
every one of them was wrong about something — the docs and the schema disagreed on OpenAI's
session shape, Murf refused its own documented host, Gemini's socket closed mid-turn. There is no
reason to expect Nova Sonic to be the exception.

### What is actually established

| Claim | Evidence | Strength |
|---|---|---|
| The SDK path reaches Bedrock, signs with SigV4 and connects over HTTP/2 | ran it, 3x, 2026-09-17 | **measured** |
| A bad key rejects `start()` rather than half-opening a session | same run: `UnrecognizedClientException`, HTTP 403 | **measured** |
| `amazon.nova-2-sonic-v1:0` is the model id | model card + user guide + aws-samples — and **contradicted** by the API reference and the SDK's own JSDoc, which both still say only `amazon.nova-sonic-v1:0` is supported | doc-derived, **and disputed** |
| 16 voices, 7 languages, the ids and their locales | Nova 2 language-support page | doc-derived |
| Input 16 kHz / output 24 kHz PCM16 | enum allows 8/16/24 kHz; every AWS sample uses 16 kHz in, 24 kHz out | doc-derived |
| Two barge-in signals: `contentEnd.stopReason: "INTERRUPTED"` and the literal text `{ "interrupted" : true }` | both appear in AWS's own sample handlers | doc-derived |
| `usageEvent` splits `speechTokens` from `textTokens` | output-events page | doc-derived |
| Per-region pricing, all four regions | `npm run nova:rates`, 2026-09-17 — resolves the pricing page's `{priceOf!…!<code>}` placeholders against the feed those codes key into | **measured**, never reconciled against a bill |
| Endpointing pause 1.5s / 1.75s / 2.0s (HIGH/MEDIUM/LOW), the 8-minute stream cap, v1's 2026-09-14 EOL, four-region availability | Nova 2 user guide and model cards | doc-derived |
| **Negatives**: no language parameter; no cancel event for barge-in; no speech-end event; closing the audio block ends the conversation; no `us.` inference-profile prefix | absence from the docs — i.e. nothing observed, only nothing written | doc-derived, **unprobed**, and negatives are the ones this repo has had to retract before |

The measured rows are worth exactly what they say and no more. Authentication is checked **before**
the request body is, so a 403 proves the transport and proves nothing whatsoever about whether
Bedrock accepts a single one of the events above.

The two values below are deliberately not credential-shaped. This first used AWS's own published
example key pair, which carries no secret — but a key-shaped string in documentation trips
scanners and teaches the habit of pasting one in. Re-measured with these placeholders on
2026-09-17, three runs, and the vendor's answer is unchanged: `UnrecognizedClientException`,
HTTP 403. SigV4 signs whatever it is given, so the shape of the key never reaches the question.

```bash
# reproduces the measured rows (needs `npm run dev` running with the same vars)
cd backend
AWS_REGION=us-east-1 AWS_ACCESS_KEY_ID=not-a-real-access-key-id \
AWS_SECRET_ACCESS_KEY=not-a-real-secret-access-key npm run dev
REALTIME=aws-nova-sonic REALTIME_MODEL='amazon.nova-2-sonic-v1:0' node scripts/smoke.mjs realtime
# -> FAIL: Failed to start session: The security token included in the request is invalid.
```

### The six open questions, and the probe that answers them

`npm run nova:probe` asks AWS each question directly, printing the vendor's own error text rather
than a paraphrase. It needs **two** keys — AWS credentials, and a TTS key to synthesise the spoken
question with (`TTS=` / `TTS_MODEL=`, default `elevenlabs-tts`), because Nova endpoints on real
speech and a tone will not produce a turn. **Run it before trusting any number this provider
produces.** It costs cents.

1. **Does `amazon.nova-2-sonic-v1:0` work at all?** The API reference and the SDK JSDoc say no.
   The model card, user guide and aws-samples say yes. One of them is stale and only AWS can say
   which.
2. **Is `amazon.nova-sonic-v1:0` really EOL?** Its model card gives 2026-09-14 — three days before
   this was written — which is why the catalog offers only Nova 2. If v1 still answers, that
   comment is wrong.
3. **Does 24 kHz input work?** The enum lists it; every sample uses 16 kHz. If it is accepted,
   `NOVA_INPUT_RATE` becomes `CANONICAL_SAMPLE_RATE` and the inbound resample disappears.
4. **Are voice ids case-sensitive?** A third-party blog says `"Tiffany"` is rejected; AWS is
   silent. Asked three times, because it is a negative claim — this repo has already had to retract
   one of those about Murf's `"Namrita"`.
5. **Does `totalInputTokens` equal `speechTokens + textTokens`?** AWS documents both and never
   says how they relate. The provider sums the halves itself so the containment rule `priceLeg`
   subtracts on is true by construction; the probe prints both so that choice is checkable.
6. **Does Bedrock refuse a language field?** The claim "Nova has no language parameter" is load-
   bearing — it is why `config.language` is dropped — and nothing has ever tested it against the
   service. The self-test only proves *our* emitter omits it, which is a different claim. Asked as
   a negative, three times.

The probe reports `INCONCLUSIVE` rather than a verdict when a session times out silently or fails
with anything other than a `validationException`. That is deliberate: an earlier version collapsed
"the service refused this" together with "nothing came back", so a timeout printed *"STILL SERVED
despite the model card's EOL date"* — a probe that can invent the claim it exists to test.

```bash
cd backend
npm run nova:rates     # re-measure the published rates (no key, bills nothing)
npm run nova:probe     # the six questions, asked of AWS directly (needs both keys)
REALTIME=aws-nova-sonic REALTIME_MODEL='amazon.nova-2-sonic-v1:0' npm run realtime:probe
```

### Three things about this vendor that are structurally different

**It is not a WebSocket.** `InvokeModelWithBidirectionalStream` is an HTTP/2 event stream whose
request body is an `AsyncIterable` the SDK pulls from for the life of the conversation. If that
iterator ever returns `done`, the session dies — so the provider parks on a promise when its queue
runs dry rather than returning. This is also why its self-test needed a transport seam: no local
fake can imitate SigV4 over HTTP/2, so `NOVA_SONIC_WS_BASE` swaps in a WebSocket carrying the same
JSON. That seam is honest about its cost — it exercises the event sequence and nothing about the
wire.

**t0 comes from the local VAD, not from Nova.** Nova publishes no speech-end event. Its earliest
server-side turn marker is `completionStart`, which only arrives after its own endpointing pause —
a documented **1.5s (HIGH) / 1.75s (MEDIUM) / ~2.0s (LOW)**. Taking t0 from there would fold that
policy into every latency number and make Nova look ~2s slower than every pipeline rig for reasons
that have nothing to do with the model, and changing `endpointingSensitivity` would then move t0 so
the two settings could not be compared with each other either. Nova therefore sits in the same
bucket as Cartesia: same definition of t0, local detector. Set `NOVA_SONIC_ENDPOINTING` to
`HIGH`/`MEDIUM`/`LOW` to move the vendor's pause; it will not move t0.

**Rates are per region, which `rates.ts` could not express.** us-east-1 and ap-northeast-1 differ
by 21% for the same tokens, and `Rate` keys on provider and model only. The region is resolved once
from the environment, and a region not in the table gets **no rate at all** rather than the
us-east-1 numbers — a Tokyo user given a confident figure 21% under their real bill is worse than a
leg that reports itself unpriced.

The provenance of those numbers was wrong when this section was first written, and the correction
is the useful part. They were attributed to the JSON feed behind the Bedrock pricing page — but
that feed names nothing: no "nova", no "sonic", not even "speech", only opaque rate codes, so the
figures could not have come from it as claimed. What is true is that the *rendered* page carries
`{priceOf!bedrock/bedrock!<RegionlessRateCode>!*!1000}` placeholders in a table row per model and
modality, and those codes are the feed's keys. `npm run nova:rates` resolves one against the other,
which turns the rates from a citation into a measurement and finds all four regions — including
`eu-north-1`, which the original pass had dropped for want of three of its four numbers:

| region | speech in | speech out | text in | text out |
|---|---|---|---|---|
| us-east-1 | $3.00 | $12.00 | $0.33 | $2.75 |
| us-west-2 | $3.00 | $12.00 | $0.319 | $2.651 |
| eu-north-1 | $2.91 | $11.65 | $0.363 | $2.992 |
| ap-northeast-1 | $3.63 | $14.52 | $0.396 | $3.311 |

A caveat that is invisible when it bites: `rates.ts` reads the region from `process.env` at module
load, while the session reads its own from `ctx.credentials`. They are the same thing in the server;
a script that injects a different region runs in one and is billed in another.

### Two limits that are the vendor's, not this bench's

- **8-minute streams.** The API reference: *"The response is returned in a stream that remains open
  for 8 minutes."* Continuing past it means reconnecting and replaying the conversation as text,
  which **this provider does not implement** — it warns at 7 minutes and reports the close honestly.
  A bench turn is seconds long, so this bites only a long free-form conversation.
- **No language parameter.** Nova has no field for one anywhere. The spoken language follows the
  voice id, so the catalog's 10 locales are a navigation aid for picking a voice and `config.language`
  is deliberately dropped rather than forwarded. A self-test check asserts no language reaches the
  wire under any spelling, because "add the language, every other provider takes one" is the
  obvious-looking change.

## Anthropic Claude Haiku (LLM leg) — wired, and NOT yet verified

Added 2026-10-25 as the third real LLM, after Gemini and OpenAI. **It has never completed a call**:
this repo has no `ANTHROPIC_API_KEY`, so no request has reached Anthropic and no catalog id has been
checked against its model listing. Everything below is read off Anthropic's own docs on 2026-10-25,
and the 66 self-test checks run against a fake written from those same docs. Read it the way the
Nova Sonic section above asks to be read.

| | |
|---|---|
| Endpoint | `POST https://api.anthropic.com/v1/messages`, `"stream": true`, SSE |
| Auth | `x-api-key` header + `anthropic-version: 2023-06-01` — never a query param |
| Models | `claude-haiku-5-5@off` / `@low` / `@medium`, and `claude-haiku-4-5` (no variant) |
| Speakable stream | `content_block_delta` with `delta.type: "text_delta"` only — `thinking_delta` / `signature_delta` never reach TTS |
| Usage | input counts on `message_start`, cumulative counts on `message_delta` — billed `source: 'vendor'` |
| Rate | Haiku 5.5 $0.10 in / $0.50 out / $0.01 cache read per 1M (prompts ≤100K); Haiku 4.5 $1 / $5 / $0.10 |

**Why Haiku only.** It is the tier Anthropic positions for latency-sensitive, high-volume work, which
is what a voice turn is. The catalog stub previously listed Opus 5 and Sonnet 5 too; they were removed
rather than switched on unpriced and unverified alongside it.

**Reasoning depth rides in the id**, as for Gemini and OpenAI. The Haiku 5.5 migration guide says
thinking is **on by default** and effort defaults to `medium`. `@off` leads the catalog as **this
repo's** choice for a voice loop, not Anthropic's advice: it is the only setting that guarantees no
thinking before the first spoken token. The guide itself says "Use effort as the lever, not
`disabled`", recommends `low` for chat, and says the model "can skip thinking entirely on simpler
requests" — so whether `@low` costs any TTFT in practice is an open question this bench exists to
answer, and nobody has measured it. `@off` sends `thinking: {"type": "disabled"}`, which the guide
documents as accepted at effort low/medium/high and a 400 at xhigh/max — the provider never pairs it
with an effort, and xhigh/max are not in the catalog. `@low` / `@medium` send
`output_config.effort` and leave thinking adaptive. Haiku 4.5 gets neither field: the guide says
effort "errors on Claude Haiku 4.5".

**Five things differ from the other two LLM legs and should not be "simplified" away:**

- **`max_tokens` is required.** The provider sends 16,000 unless told otherwise. On Haiku 5.5
  thinking counts toward that cap, and a response that spends it on thinking ends with no text, so
  the cap is sized for thinking room, not for the length of a spoken answer.
- **Haiku 5.5 never gets a temperature.** The provider sends `anthropic-version: 2023-06-01`, on which
  the migration guide says "`temperature` must be `1`, and `top_p` must be `0.99`, its default; any
  other value of either returns a 400 ... and so does any `top_k` value". Haiku 4.5 accepts sampling
  parameters, so a caller's temperature is forwarded to it, as the Gemini and OpenAI legs do.
  (Nothing in the UI sets one today.)
- **Cache counts are outside `input_tokens`.** Anthropic's prompt-caching guide: "`input_tokens` is
  the uncached remainder only. Total prompt size = `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens`". `LlmUsage` requires the opposite — `inputTokens` INCLUDES
  `cachedInputTokens` — so the provider sums them. Passing `input_tokens` through as the OpenAI leg does would drop every cache
  read from the bill.
- **A failed turn must not poison the next one.** The pipeline records a failed or textless turn — a
  529, or a Haiku 5.5 turn that spent all of `max_tokens` on thinking — as an empty assistant message.
  The provider drops empty messages and joins the same-role turns that leaves adjacent, because the
  Claude API error reference shipped with Claude Code's `claude-api` skill (`shared/error-codes.md`,
  read 2026-10-25) lists "Consecutive same-role messages" as a 400. Neither rejection has been
  observed live.
- **Usage is reported before a `max_tokens` / `refusal` error, never after.** The pipeline settles the
  LLM leg on `onError`; with a TTS whose flush finishes synchronously (Gemini TTS), reporting the error
  first billed a 16,000-token turn as an estimate of 0 tokens. A fresh-context review found both of
  these on 2026-10-25, against a local fake; the self-test and a pipeline-level test pin them.

**Known undercounts.** Cache writes bill at 1.25x input (2x for the 1-hour TTL), which `Rate` cannot
express; the provider sends no `cache_control`, so none should occur, and one that does is billed at 1x. Haiku 5.5's second
rate card — 5x on every line past a 100,000-token prompt — is not modelled; a voice turn is nowhere
near it.

**Not routed through `ANTHROPIC_BASE_URL`.** That variable is set for other tools — it was set in the
Claude Code cloud session this provider was written in (observed 2026-10-25), and anyone routing their
own Anthropic tooling through a gateway sets it — while `credentials()` hands every provider the whole
environment. Honouring it would let a bench run silently go through a proxy and corrupt the latency it
measures. The same shared environment means an `ANTHROPIC_API_KEY` exported for other tools makes this
provider ready, and every turn on it billable. The test override is `ANTHROPIC_LLM_BASE_URL`, and a
self-test check pins that the other one is ignored. Raw `fetch` rather than `@anthropic-ai/sdk` for
the related reason that the SDK retries 429/5xx on its own by default, which would put a hidden
retry inside the measured TTFT.

**To verify it** (needs `ANTHROPIC_API_KEY`):

```bash
cd backend
npm run models   # free — checks both wire ids (claude-haiku-5-5, claude-haiku-4-5) exist on the account;
                 # a dated snapshot id such as claude-haiku-4-5-20251001 counts as its alias
# one real turn through the full protocol (needs npm run dev)
STT=mock-stt LLM=anthropic-llm LLM_MODEL='claude-haiku-5-5@off' TTS=mock-tts \
  node scripts/smoke.mjs pipeline
```

Until both have been run and their output written here with a date, no row above is measured.

## Adding a provider

Two steps. Nothing else in the app changes.

**1. Flip it on in the catalog** — `backend/src/providers/catalog.ts` already lists 26 providers with
their models, voices and required env vars. Set `implemented: true` on the one you're wiring.

**2. Implement the interface and register it** — `backend/src/providers/factory.ts`:

```ts
import { DeepgramSttProvider } from './stt/DeepgramSttProvider.js';
registerStt(new DeepgramSttProvider());
```

The interfaces (`backend/src/providers/types.ts`) are deliberately small:

| Slot | Interface | You implement |
|---|---|---|
| Realtime | `RealtimeProvider` | `createSession(ctx) → VoiceSession` |
| STT | `SttProvider` | `open(opts, events) → { pushAudio, finalize, close }` |
| LLM | `LlmProvider` | `stream(opts, messages, events) → { abort }` |
| TTS | `TtsProvider` | `open(opts, events) → { pushText, flush, cancel, close }` |

Contract for every implementation:

- **Audio in and out is PCM16 LE mono @ 24 kHz.** Resample at your module's edge with
  `resamplePcm16()` against the `sampleRate` in your options.
- **Stream, don't buffer.** TTS must emit its first frame as soon as it has one; the whole point is TTFB.
- **`cancel()` / `abort()` must be immediate** — barge-in depends on it.
- **Read keys from `ctx.credentials`**, never `process.env` directly, so sessions stay swappable.

`PipelineSession` handles turn assembly, history, metric marks and barge-in for you — an STT/LLM/TTS
module only has to do its one job. Look at the `Mock*` providers as reference implementations; they
exercise every callback.

The mock providers stay registered permanently: when a real provider misbehaves, swap one slot back to
mock to find out which leg is at fault.
