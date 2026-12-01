# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Grindelwald is a harness for A/B-testing voice AI providers on latency and audio quality across two
architectures — **realtime** (one native speech-to-speech model) and **pipeline**
(STT → LLM → TTS) — behind one interface so the numbers are comparable. See `README.md`
for the measured vendor findings; they are the record of what the live APIs actually
accept and should be updated when re-measured. Before writing any claim about what a vendor
does or does not accept — there, or in a catalog comment — follow the **claim-discipline**
skill: a capability claim ships only with a committed probe behind it.

Not a git repository. `backend/` and `frontend/` are two independent npm projects with no
workspace root (the root `package-lock.json` is empty).

## Commands

```bash
cd backend  && npm install && cp .env.example .env && npm run dev   # :8787
cd frontend && npm install && npm run dev                           # :5173, proxies /api + /ws to :8787
```

Typecheck and tests (there is no linter):

```bash
cd backend  && npm run typecheck        # tsc --noEmit over src/, scripts/ and test/
cd frontend && npm run typecheck
cd backend  && npm test                 # vitest: test/unit + test/integration
cd frontend && npm test                 # vitest: test/unit (node) + test/components (jsdom)
```

The Vitest suites need no key and no network beyond 127.0.0.1: backend integration tests run
providers against local fakes and boot the real server as a child process. Like the self-tests
below, a green suite is **not vendor evidence**. `backend/test/setup.ts` blanks every vendor key
and points `SESSION_DIR` at a temp dir before any module loads, so a developer's `.env` cannot
turn a test into a billed call. `.github/workflows/test.yml` runs typecheck, both suites, the
no-key self-tests, `smoke` and `render-check` (live catalog included) on every PR.

Verification scripts, all in `backend/`:

| Command | Needs a key | What it proves |
|---|---|---|
| `npm run smoke` | no | one full turn over the real WS protocol, both modes (needs `npm run dev` running) |
| `npm run auth:selftest` | no | HMAC construction, login verify, session TTL/revoke, token extraction — the admin password layer (Google sign-in is covered by `npm test`: `auth-google`, `auth-allowlist`) |
| `npm run firebase:keys` | no | the JWK set `auth-google.ts` verifies Firebase ID tokens against serves the same keys as the x509 URL Firebase's docs name — key id, modulus and exponent |
| `npm run gemini:selftest` | no | Gemini SSE/wire handling against a local fake |
| `npm run usage:selftest` | no | cost arithmetic, persistence, secret redaction — vs hand-computed vendor denominations |
| `npm run turn:selftest` | no | turn attribution: silence, barge-in, overlapping turns, TTS failure, tails |
| `npm run catalog:selftest` | no | every provider/model/language path the UI can click resolves to a non-empty selection — for the generated Murf/Cartesia tables, one the vendor was measured to take; for doc-derived entries, only one the docs describe |
| `npm run murf:selftest` | no | Murf handling against two local fakes — Gen2's WebSocket and Falcon's HTTP stream |
| `npm run recorder:selftest` | no | the conversation recorder's timeline — writes real files and reads the bytes back |
| `npm run gemini:speech:selftest` | no | Gemini TTS + Transcribe against local fakes |
| `npm run elevenlabs:selftest` | no | ElevenLabs message handling against a local fake |
| `npm run elevenlabs:buffer` | yes | re-measures rendered audio duration per `chunk_length_schedule` / `auto_mode` — the probe behind those two constants |
| `npm run openai:realtime:selftest` | no | OpenAI Realtime event handling against a local fake |
| `npm run nova:selftest` | no | Nova Sonic event handling against a local fake — note its transport is a WS stand-in, not Bedrock's HTTP/2 |
| `npm run nova:probe` | yes (AWS **and** a TTS key) | the six open Nova Sonic questions, asked of AWS directly. **Never run** — no AWS key here |
| `npm run nova:rates` | no | re-measures Nova Sonic's published per-region rates from AWS's own price list |
| `npm run openai:llm:selftest` | no | OpenAI Responses SSE + usage parsing against a local fake |
| `npm run anthropic:llm:selftest` | no | Anthropic Messages SSE + usage parsing against a local fake — the provider has never made a live call |
| `npm run models` | yes (any) | asks Google/OpenAI/Anthropic which models exist and checks every catalog id against the answer — free listing endpoints, bills nothing |
| `npm run roundtrip` | yes | any TTS → STT pair: synthesise, stream back at real time, print transcript + latency |
| `npm run realtime:probe` | yes | a realtime turn driven by real SPEECH, asserting the vendor bills audio tokens as audio — `smoke` sends text and so never bills one |
| `npm run sarvam` / `npm run cartesia` / `npm run elevenlabs` / `npm run gemini:speech` | yes | preset `roundtrip` invocations |
| `npm run gemini:live [model\|all]` | yes | real TTFT per catalog model variant |
| `npm run murf:probe` / `npm run murf:voices` | yes | re-measure Murf's WebSocket request shape + buffering (the path Gen2 takes) / regenerate its per-model voice catalog |
| `npm run murf:http:probe` | yes | asks Murf's HTTP `/v1/speech/stream` (India host, where Falcon now goes) the questions its docs leave open — status, region, bytes, cold/warm TTFB vs the global host, delivery speed, and the sentence segmentation's rendered duration and boundary gaps |
| `npm run cartesia:voices` | yes | regenerate Cartesia's 934-voice library and re-measure which languages each Sonic model accepts |
| `npm run sarvam:voices` | no (optional) | regenerate Bulbul v4 Flash's 222-persona table from Sarvam's Voices **doc page**, checked against the streaming spec's enums. We know of no voice-listing endpoint, so unlike the two above this is not vendor evidence; with `SARVAM_API_KEY` it also sends one bad speaker and diffs the live list Sarvam's docs say the 400 returns (never yet run) |

And in `frontend/`: `npm run render-check` server-renders **every panel** against a real or synthetic
session record, and — when the backend is up on :8787 — also against the live catalog, where it seeds
rigs from all 26 providers and asserts each resolves to a startable config. `tsc` did not catch this
project's last UI crash, so type-checking a component is not evidence that it renders. Extend it
whenever a component is added or `StartConfig` / `Rig` / `SessionSummary` changes shape.

Scripts are configured by env vars, not flags — `TTS`, `TTS_MODEL`, `STT`, `STT_MODEL`,
`LLM`, `LLM_MODEL`, `REALTIME`, `REALTIME_MODEL`, `VOICE`, `LANG_CODE`, `STT_LANG`,
`TTS_LANG`, `SYSTEM` (the system prompt) and `PROMPT` (the turn to say). (`LANG` is the
shell's own POSIX locale — `smoke.mjs` ignores it when it looks like one.) The mode is
`argv[2]`, not an env var. The bench's rig rail generates exactly this command line, so
these names are a contract with the UI as well as with you — `envCommandOf` in
`frontend/src/lib/rigs.ts` is pinned to them by `render-check`, because a wrong name does
not error, it silently falls back to a mock provider. To run a single case, invoke the
script directly:

```bash
cd backend
TTS=cartesia-tts TTS_MODEL=sonic-3.6 STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' \
  npx tsx scripts/roundtrip.ts "text to say" en

STT=sarvam-stt STT_MODEL='saaras:v3-realtime@fast' LLM=google-llm \
LLM_MODEL='gemini-3.1-flash-lite@minimal' TTS=sarvam-tts TTS_MODEL=bulbul:v3 \
  node scripts/smoke.mjs pipeline
```

`smoke.mjs` refuses a real provider given without its `*_MODEL` (it would silently inherit
a mock model id).

## Deployment

Production is an OCI Always Free ARM VM (`ap-hyderabad-1`) owned by Terraform in
`deploy/terraform/`. `terraform apply` re-resolves `git_ref` to a commit and redeploys,
so only pushed commits ship. State is in the private OCI bucket `grindelwald-tfstate`
(`backend.hcl`, gitignored) and holds every vendor key. SSH access for each machine that
applies comes from the committed `deploy/terraform/authorized_keys`.
The public hostname is `grindelwald.magickvoice.app` (`PUBLIC_DOMAIN`, rendered into
`nginx.https.conf`); its A record, on Cloudflare and DNS only, is the one manual step. `deployment-guide.md`
documents the same stack done by hand.

## Architecture

**Two session kinds, one interface.** `VoiceSession` (`backend/src/providers/types.ts`) is
implemented by both a native realtime provider and by `PipelineSession`. Everything above
it — `session-socket.ts`, the metrics, the frontend — is identical for both and cannot tell
which it is driving. Preserve that: anything architecture-specific belongs inside a
provider module.

**Flow:** browser `MicRecorder` → WS binary frames → `handleSocket` →
`createSession()` (factory) → `PipelineSession` fans out to STT/LLM/TTS providers → audio
back as binary frames → `AudioSink`.

Key files:

- `backend/src/shared/protocol.ts` — the wire contract, and `CANONICAL_SAMPLE_RATE`.
  **Mirrored by copy** to `frontend/src/lib/protocol.ts`; after editing it run
  `cd frontend && npm run sync-protocol`. Never hand-edit the frontend copy.
- `backend/src/providers/catalog.ts` — single source of truth for the UI's toggles (26
  providers, their models, voices, languages, `envKeys`, and `acceptsVoiceId` where the
  vendor takes voice ids the dropdown cannot enumerate — cloned or library voices).
  **Voices and languages narrow from provider to model to language**, in that order, because
  vendors genuinely differ at each step: Murf keeps a voice catalogue per model, Cartesia
  accepts a different language set per model (44 on `sonic-3.6`, 8 on `sonic-2`) and files
  934 voices under 44 languages. `voicesFor(provider, model, language)` and
  `languagesFor(provider, model)` are the only correct way to read them — never
  `entry.voices` directly. A shared library hangs off the provider as `voicesByLanguage` so
  it crosses the wire once. The vendor tables are generated (`murf-catalog.ts`,
  `cartesia-catalog.ts`, and Sarvam's doc-derived `sarvam-catalog.ts`); do not hand-edit them. Served via `GET /api/catalog`
  with readiness computed per env var. Entries are **measured, not assumed**: unsupported
  model/setting pairings are absent so the UI cannot produce a 400.
- `backend/src/providers/factory.ts` — the registration point and the only session entry
  point. It validates provider id, model id and required env vars before constructing.
- `backend/src/pipeline/PipelineSession.ts` — turn assembly, history, barge-in, metric
  marks. Provider modules do one job each and rely on this.
- `backend/src/metrics/TurnMetrics.ts` — one per turn; records monotonic marks, derives the
  comparison numbers. First occurrence of a mark wins.
- `backend/src/audio/pcm.ts` — `resamplePcm16`, `stripWavHeader`, RMS, mock tone generation.
- `backend/src/audio/vad.ts` — energy speech-end detector, for vendors that publish no
  `speech_end` event of their own.
- `backend/src/pricing/rates.ts` — every vendor rate with its source URL, the date it was read, and a
  `confidence` flag. Dated step changes (Google's promotional Flash rate) are encoded. Overridable via
  `CARTESIA_USD_PER_CREDIT` / `USD_PER_INR`.
- `backend/src/pricing/UsageLedger.ts` — one per conversation; prices each turn as it lands and sums
  the totals **from the per-turn rows**, so the summary can never disagree with the table above it.
- `backend/src/store/SessionStore.ts` — one JSON file per conversation under `data/sessions`, rewritten
  after every turn.

### Invariants

- **Audio is PCM16 LE mono @ 24 kHz (`CANONICAL_SAMPLE_RATE`) at every session boundary**,
  in both directions, always. A vendor wanting 16 kHz or µ-law is adapted inside its own
  module via `resamplePcm16()`, against the `sampleRate` in its options rather than the
  constant, so a provider stays correct if the boundary is ever reconfigured.
- **t0 for every latency number is the moment the user stopped speaking** — the
  `user_speech_end` mark, set by `beginTurn()`. Vendor server-side VAD supplies it where
  available (Sarvam `vad.speech_end`, OpenAI `speech_stopped`), the local `SpeechEndDetector`
  where not (Cartesia, Gemini, **Nova Sonic**). Same definition, different detector; keep it that way
  rather than moving t0. Nova is the case that shows why: it publishes no speech-end event, and
  its earliest turn marker (`completionStart`) only fires after its own 1.5-2.0s endpointing
  pause, so taking t0 from the vendor would charge Nova ~2s of its own turn-taking policy on
  every measurement and would move t0 whenever `endpointingSensitivity` changed.
- **Providers read keys from `ctx.credentials` / `opts.credentials`, never `process.env`**,
  so sessions stay swappable and scripts can inject. Process-level configuration is the
  exception and reads it directly: `config.ts` (port, CORS, logging), `factory.ts` and
  `catalog.ts` (readiness), `pricing/rates.ts` (FX and credit rates), `store/SessionStore.ts`
  (record directory).
- **Vendor connection setup is inside the measured window.** `tts_request_sent` is marked
  before `tts.open()`, and TTS `open()` resolves immediately with text queued until the
  socket handshake completes. Don't "optimise" by pre-connecting outside the clock.
- **Stream, don't buffer.** TTS must emit its first frame as soon as it has one; TTFB is the
  whole point. `cancel()` / `abort()` must be immediate — barge-in depends on it.
- Reasoning depth is encoded in the model id as a `@variant` suffix
  (`gemini-3.8-flash@off`), split by the provider. Support is per-model and contradicts the
  docs; `catalog.ts` lists only verified combinations.
- Mock providers stay registered permanently. When a real provider misbehaves, swap one leg
  to mock to find out which leg is at fault. They also exercise every callback, so they are
  the reference implementations for a new provider.
- **Usage is counted in the unit the vendor bills in** — STT in seconds of audio, LLM in tokens, TTS
  in characters. Only the LLM leg is denominated in tokens; flattening the others into a single
  "token" number would be a fiction. Every `LegUsage` carries `source: 'vendor' | 'local'`, and a
  locally-estimated count is never rendered as a measurement (the UI marks it `~`).
- **Every cost is carried in both USD and INR.** `LegCost.currency` names the one the vendor actually
  bills in — that figure is exact, the other went through the assumed FX rate (`USD_PER_INR`, default
  ₹94.43/$1) and is dimmed in the UI. There is no FX feed; the rate travels in every session summary
  so a stale one is visible rather than baked in.
- **A turn is only billed once it runs.** `PipelineSession` keeps an explicit `Turn` with a
  `pending` phase (t0 marked, transcript not yet known) and a `running` phase. A pending turn
  that never runs — silence, a false endpoint, an interrupt — is *abandoned*, handing its
  banked STT audio back so the next turn carries it. Billing a pending turn invents turns;
  stranding one shifts every later turn's audio **and freezes t0**, which corrupts the latency
  numbers, not just the money.
- **Audio streamed outside any turn is still metered by the vendor**, so what arrives after the
  last turn is emitted as a tail record carrying only an STT leg.
- **A conversation is recorded to one stereo WAV — left mic, right assistant** —
  `data/sessions/<recordId>.wav`, beside the JSON. Recording starts on `start_recording` (the client
  sends it when the mic opens) and ends with the conversation; toggling the mic must NOT split it.
  The recorder writes each chunk at `max(head, now)`, so pauses survive as holes — but a chunk
  that is *early* goes at the head, never at the clock, because TTS arrives faster than real time
  and seeking back would cut silence into a spoken word. That lead has to be given back on
  barge-in or every later assistant turn is displaced by it, which is what the optional
  `SessionEvents.onInterrupt` exists for: both session kinds raise it when audio already emitted
  is cut off, and the recorder truncates what was never heard. The file records when audio reached
  the **server**, the same clock as the latency marks; it is not what the user heard.
  `SESSION_AUDIO=0` disables it, `SESSION_AUDIO_MAX_MINUTES` caps it (~5.8 MB per recorded minute,
  so the cap is real protection, not a formality).
- **Session records hold no credentials.** Only the `StartConfig` (provider/model ids, the system
  prompt, language) plus usage and cost. The system prompt *is* persisted — that is deliberate,
  since it is what produced the numbers — so treat `data/sessions/` as conversation content.
  Records are ~1-3 KB per turn and kept forever unless `SESSION_MAX_RECORDS` is set.
- **Sign-in is Google (Firebase) for the team, a password for the one admin — and both end in the
  same backend session.** `auth-google.ts` verifies the Firebase ID token itself with `jose`
  (RS256, `aud`/`iss` = the project, `iat`/`auth_time` in the past) and additionally requires
  `sign_in_provider === 'google.com'` and `email_verified === true`, so an email/password Firebase
  account cannot claim an allowed address. Its keys come from the JWK URL, not the x509 URL Firebase
  documents; `npm run firebase:keys` is what says they are the same keys. A key-fetch failure is a
  503, never a 401. Then `auth-allowlist.ts` decides: `AUTH_ALLOWED_DOMAINS` (default
  `magickvoice.com`) is pinned and not removable from the UI; admin additions persist under
  `$SESSION_DIR/.auth/` (inside the volume, and not a top-level `*.json`, which the store would read
  as a conversation). An unreadable allowlist file is never overwritten — edits get a 503 — and
  memory only changes after a successful write. Revoking a token (logout, an allowlist removal,
  expiry) also **closes its open WebSockets with 4401**: the token is checked only on upgrade, and an
  open socket can start billed vendor sessions indefinitely. The Firebase user is signed out right
  after the popup — only our token is kept. **The Firebase app name must never contain `:`**
  (`firebaseAppName` in `frontend/src/lib/firebase.ts`): Google's popup handler splits
  `apiKey:appName` on `:` to find the iframe it hands the result to, and with a colon the result is
  lost to partitioned storage — sign-in then fails as `popup-closed-by-user` after the account is
  picked (it did, in production, 2026-11-26). `FIREBASE_JWKS_URL` exists for the local fake in tests;
  the server refuses to boot with a non-loopback value and Terraform refuses to set it. No real
  Firebase project has been used yet, so the tests prove our checks, not Google's token shape.
- **Errors and logs are scrubbed before they reach the browser** (`redactSecrets`). `credentials()`
  hands every provider the whole environment, so one adapter interpolating its options into an
  error message would otherwise send every key in `.env` to the client.
- **A leg with no rate on file is never priced at zero.** It is reported as unpriced and the session
  total is labelled a floor. Costing happens above the provider layer — providers report raw counts
  and never learn what anything is worth.

- **A vendor that bills audio and text tokens differently gets both rates.** Speech-to-speech
  meters in tokens like an LLM, but audio tokens cost several times text tokens in the same
  request (OpenAI: $32 vs $4 per 1M in). `LegUsage` carries `audioInputTokens` /
  `audioOutputTokens` / `cachedAudioInputTokens` and `Rate` carries `audioInput` / `audioOutput`
  / `cachedAudioInput`; each total INCLUDES its breakdown, as everywhere else. A leg reporting
  audio tokens against a single-price rate is left **unpriced**, never billed at the text rate —
  that would understate a realtime turn ~8x while still looking like a number.
- **All five late providers have now completed live calls** (2026-09-05) — `gemini-tts`,
  `gemini-stt`, `openai-realtime`, `openai-llm`, `elevenlabs-tts`. Each was doc-derived until
  then; the measured numbers and the corrections that came out of contact with the real APIs are
  in the README section "The five late providers, and what contact with the vendor changed".
  What that does NOT upgrade: every self-test in this repo still runs against a local fake that
  agrees with our hypotheses by construction, so a green suite is still not vendor evidence. The
  live checks are `roundtrip`, `smoke`, `realtime:probe` and `models`, and only those.

### AWS Nova Sonic is wired but UNVERIFIED

Added 2026-09-17 as the third IMPLEMENTED realtime provider (after the mock and OpenAI) and it has **never completed a call** — there
are no AWS credentials in this repo. It was the first `implemented: true` provider whose request
shape is entirely doc-derived (`anthropic-llm`, below, is the second), and README's "AWS Nova Sonic" section is the record of exactly
what is established and what is not. Do not quote a Nova Sonic capability as measured, and do
not let `nova:selftest`'s 119 green checks stand in for one: that fake is a WebSocket standing in
for a SigV4-signed HTTP/2 stream, so it is even further from the vendor than the other fakes are.
`npm run nova:probe` asks AWS the six open questions; run it before trusting any number.

Four things about it differ structurally from every other provider here and should not be
"simplified" away:

- **It is not a WebSocket.** The request body is an `AsyncIterable` the SDK pulls from for the
  life of the conversation; if it ever returns `done`, the session dies. Hence `EventQueue`.
- **One audio content block spans the whole conversation.** Turn boundaries come from Nova's
  endpointing, never from closing the block — closing it ends the conversation.
- **Barge-in sends nothing upstream.** Nova publishes no cancel event; the documented client
  behaviour is to flush playback and keep streaming mic audio.
- **Nova takes no language parameter.** The catalog's locales are a navigation aid for choosing
  a voice; `config.language` is deliberately dropped rather than forwarded to a field that does
  not exist.

Its rate is also the first that is **per region** (us-east-1 and ap-northeast-1 differ by 21%).
`Rate` keys on provider and model, so the region is resolved once from the environment in
`rates.ts`, and an unlisted region gets no rate at all rather than the us-east-1 numbers.

### Anthropic Claude Haiku is wired but UNVERIFIED

`anthropic-llm` (Haiku 5.5 `@off`/`@low`/`@medium`, Haiku 4.5) was added 2026-10-25 with no
`ANTHROPIC_API_KEY` in the repo and has never completed a call; README's "Anthropic Claude Haiku"
section is the record. Five things in `AnthropicLlmProvider` look simplifiable and are not:

- **Cache counts are summed into `inputTokens`.** Anthropic reports cache reads/writes OUTSIDE
  `input_tokens`; `LlmUsage` requires them inside. Passing `input_tokens` through drops cache reads
  from the bill.
- **Haiku 5.5 never gets a temperature** (Haiku 4.5 does): on `2023-06-01` it 400s on any
  temperature but 1 and any `top_k`.
- **Empty messages are dropped, and the same-role turns that leaves are joined.** The pipeline records
  a failed turn as an empty assistant message; sent as-is it would fail every later turn.
- **Usage is reported BEFORE a `max_tokens` / `refusal` error.** The pipeline settles the LLM leg on
  `onError`, so the reverse order bills the turn from an estimate when the TTS flush is synchronous.
- **The base-URL override is `ANTHROPIC_LLM_BASE_URL`, not `ANTHROPIC_BASE_URL`.** The latter is set
  for other tools (it was set in the Claude Code cloud session this was written in), and
  `credentials()` passes the whole environment, so honouring it could route a measurement through a
  proxy.

### Adding a provider

1. `implemented: true` on its `catalog.ts` entry (with correct `envKeys`).
2. Implement the slot interface from `types.ts` and `registerX(new XProvider())` in
   `factory.ts`.
3. Add a rate to `pricing/rates.ts` with its source URL and the date you read it. Skipping this is
   allowed — the leg reports as unpriced rather than as free.
4. If the vendor's API returns token counts, call `events.onUsage()` (see `GeminiLlmProvider`).
   Otherwise `PipelineSession` estimates and flags the row `local`.

Nothing else changes — the frontend renders from the catalog.

### Text buffering is a quality trap, not just a latency dial

Streaming TTS vendors expose text-aggregation knobs (`max_buffer_delay_ms`,
`min_buffer_size`). Setting the delay to `0` makes Cartesia's Sonic voice **every token as
its own utterance** — 2.6× too much audio with mangled prosody — because this pipeline
streams raw LLM tokens with no sentence aggregation upstream. Cartesia is pinned at
`250ms`. Murf's WebSocket, measured the same way, does not have the fault — word-by-word costs
14-23% extra audio at every delay including `0`, and TTFB is flat across the range — so Gen2
is left at the vendor default with only a small `min_buffer_size`, there being nothing to buy.
Falcon now goes over Murf's HTTP endpoint, which takes one complete text per request, so it is
the one provider here with sentence aggregation upstream (`segmentText` in
`MurfTtsProvider.ts`: whole sentences, at least 20 and at most 500 characters). Its rendered
duration against a one-shot reference is unmeasured — `murf:http:probe` section 7. Do not
lower any of these to chase TTFB without measuring rendered audio duration against a one-shot
reference.

### Murf: verified, and what the docs got wrong

`MurfTtsProvider` was verified against the live API over the WebSocket (2026-09-05) — Falcon
~186ms TTFB on `global.api.murf.ai`, the fastest TTS here; `gen2` ~1.75s. **Since 2026-11-05
Falcon goes to `POST https://in.api.murf.ai/v1/speech/stream` instead** (India region, HTTP,
one request per completed segment of whole sentences, never more than one in flight). The
catalog id is `falcon-2.1` and the body sends `model: "falcon-2.1"` (Murf's stream reference,
read 2026-11-30, lists that value; `falcon-2` is still accepted and uses Falcon 2.1). That path
is doc-derived and has **never completed a live call**: the ~186ms does not carry over, its TTFB
includes the LLM's time to finish a segment, and a segment boundary may be a silent gap if Murf
delivers at ~1x real time. `npm run murf:http:probe` is the check; `MURF_HTTP_URL` points it at
another region. Murf also documents `wss://in.api.murf.ai/v1/speech/stream-input` (same region,
incremental text) — switching back is a host change on the Falcon profile. `gen2` stays on the
WebSocket it was verified on, though Murf's docs now say Gen2 is decommissioned for streaming.
Three things cost a live error each (on the WebSocket) and are now fields on `MurfModelProfile`
in that file:

- **Each model has its own voice catalogue** (Falcon 137, Gen2 163, 100 shared). The other
  model's voice is rejected outright, so Murf's voices and locales hang off `ModelEntry` in
  `catalog.ts` and are read through `voicesFor()` / `languagesFor()` — a model's own list wins
  over the provider's. The lists are generated by `npm run murf:voices` into
  `src/providers/murf-catalog.ts`; do not hand-edit that file.
- **Gen2 is not served by `global.api.murf.ai`** (closes 1008). Each model carries its transport and host.
- **Murf names locales, not languages** — a bare `en` is refused, so the provider widens it to
  the first locale the model publishes for that language and drops what it cannot resolve.

Voice ids have two accepted spellings — the qualified `hi-IN-namrita` the API publishes and
the bare `Namrita` the docs use. Both resolve, both are resolved *per model*. The catalog
stores qualified ids because those are checkable against a model's list; the Voice id field
takes either.

What the file used to warn about turned out not to matter — on the WebSocket, 2026-09-05: header
and query auth, `voiceId` and `voice_id`, `falcon-2` / `FALCON` / `Falcon` are all accepted.
`npm run murf:probe` re-measures all of it plus the buffering behaviour. None of it has been
re-checked on the HTTP endpoint.
