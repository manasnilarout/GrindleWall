import type { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { CANONICAL_SAMPLE_RATE, type ClientMessage, type ServerMessage } from '../shared/protocol.js';
import { createSession, ProviderError } from '../providers/factory.js';
import type { SessionEvents, VoiceSession } from '../providers/types.js';
import { credentials, config, redactSecrets } from '../config.js';
import { UsageLedger } from '../pricing/UsageLedger.js';
import { sessionStore } from '../store/SessionStore.js';
import { SessionRecorder } from '../audio/SessionRecorder.js';

/**
 * Live sockets and the work that must finish after they close — provider
 * teardown plus `SessionRecorder.stop()`, which is what turns the `.mic` /
 * `.bot` temps into the stereo WAV. `docker stop` / Cloud Run SIGTERM has to
 * wait for these or a mid-call replace leaves the temps and no recording.
 */
const live = new Set<{ ws: WebSocket; finish: () => Promise<void> }>();

export async function drainLiveSockets(timeoutMs = 8_000): Promise<void> {
  const entries = [...live];
  for (const { ws } of entries) {
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close(1001, 'server shutting down');
    }
  }
  await Promise.race([
    Promise.all(entries.map((e) => e.finish())),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

/**
 * One WebSocket == one voice session. Text frames are JSON control messages,
 * binary frames are raw PCM16 in both directions.
 */
export function handleSocket(ws: WebSocket): void {
  const socketId = randomUUID().slice(0, 8);
  let session: VoiceSession | undefined;
  let ledger: UsageLedger | undefined;
  let recorder: SessionRecorder | undefined;
  let audioBytesIn = 0;

  const send = (msg: ServerMessage) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const sendAudio = (chunk: Buffer) => {
    if (ws.readyState === ws.OPEN) ws.send(chunk, { binary: true });
  };

  /**
   * Persisted after every turn, not just at the end, so a conversation that is
   * never formally ended — closed tab, lost connection, crash — still leaves its
   * token counts on disk.
   */
  const persist = (): Promise<void> => {
    if (!ledger || ledger.turnCount === 0) return Promise.resolve();
    return sessionStore.save(ledger.summary()).catch((err) => {
      console.error(`[${socketId}] failed to persist session:`, err);
    });
  };

  const events: SessionEvents = {
    onUserTranscript: (text, final, turnId) => send({ type: 'transcript', role: 'user', text, final, turnId }),
    onAssistantTranscript: (text, final, turnId) =>
      send({ type: 'transcript', role: 'assistant', text, final, turnId }),
    onAudio: (chunk) => {
      recorder?.writeAssistant(chunk);
      sendAudio(chunk);
    },
    onInterrupt: () => recorder?.interrupt(),
    onTurnStart: (turnId) => send({ type: 'turn_start', turnId }),
    onTurnEnd: (turnId) => send({ type: 'turn_end', turnId }),
    onMetrics: (turnId, marks, derived) => {
      // Banks the whole breakdown, TTFA included — not just TTFA, so a record
      // read back later can still say which leg was slow.
      ledger?.noteLatency(derived);
      send({ type: 'metrics', turnId, marks, derived });
    },
    onUsage: (turnId, legs) => {
      if (!ledger) {
        // A provider that drains asynchronously can report after the ledger is
        // gone. Nothing can be billed at that point, but it must not vanish.
        console.warn(`[${socketId}] usage for turn ${turnId} arrived after the conversation was closed out`);
        return;
      }
      send({ type: 'usage', turnId, usage: ledger.record(turnId, legs) });
      persist();
    },
    onLog: (level, message) => {
      console.log(`[${socketId}] ${level}: ${message}`);
      send({ type: 'log', level, message: redactSecrets(message) });
    },
    onError: (err) => {
      console.error(`[${socketId}] session error:`, err);
      send({ type: 'error', message: redactSecrets(err.message) });
    },
  };

  /**
   * Closes the recording before the summary is built, so the WAV is on disk by
   * the time the client is told the conversation is over. Never allowed to
   * throw: losing the audio must not also cost the bill.
   */
  const closeRecording = async () => {
    if (!recorder) return;
    const rec = recorder;
    recorder = undefined;
    try {
      const result = await rec.stop();
      if (!result) return;
      /*
       * A conversation with no turns files no JSON — nothing ran, so there is
       * nothing to bill. Keeping its WAV would leave a file that `list()` cannot
       * see and `prune()` therefore never deletes, so `SESSION_MAX_RECORDS`
       * would silently stop bounding the directory that audio, not JSON, fills.
       * The recording and the record live and die together.
       */
      if ((ledger?.turnCount ?? 0) === 0) {
        await unlink(result.path).catch(() => {});
        return;
      }
      const seconds = (result.durationMs / 1000).toFixed(1);
      console.log(`[${socketId}] recorded ${seconds}s to ${result.path}`);
      if (result.truncated) {
        send({
          type: 'log',
          level: 'warn',
          // The sanitised number, not the raw env var: a junk value capped the
          // recorder at the default while telling the user it was capped at the junk.
          message: `Recording hit the ${config.recordAudioMaxMinutes}-minute cap and was closed early.`,
        });
      }
    } catch (err) {
      console.error(`[${socketId}] recording failed:`, err);
      send({ type: 'log', level: 'warn', message: `Audio was not recorded: ${redactSecrets((err as Error).message)}` });
    }
  };

  /**
   * Closes the providers, bills the conversation, files it, and reports back.
   * `notifyClosed` is false when another session is about to take its place —
   * the client still gets the report, but not a closure it did not ask for.
   */
  const finalize = async (reason: string, notifyClosed: boolean) => {
    await session?.close();
    session = undefined;
    await closeRecording();
    if (ledger) {
      const summary = ledger.summary();
      if (summary.turnCount > 0) {
        await sessionStore.save(summary).catch((err: Error) => {
          console.error(`[${socketId}] could not file the conversation:`, err.message);
          send({
            type: 'log',
            level: 'warn',
            message: `Conversation was not saved: ${redactSecrets(err.message)}`,
          });
        });
      }
      send({ type: 'session_summary', summary });
      ledger = undefined;
    }
    if (notifyClosed) send({ type: 'session_closed', reason });
  };

  ws.on('message', async (data, isBinary) => {
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      audioBytesIn += buf.length;
      if (config.logAudio && audioBytesIn % (CANONICAL_SAMPLE_RATE * 2) < buf.length) {
        console.log(`[${socketId}] mic ${(audioBytesIn / 2 / CANONICAL_SAMPLE_RATE).toFixed(1)}s`);
      }
      recorder?.writeMic(buf);
      session?.pushAudio(buf);
      return;
    }

    let msg: ClientMessage;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      send({ type: 'error', message: 'Malformed control message' });
      return;
    }
    // Valid JSON that is not an object (`null`, a number, a string) is no
    // message at all; ignored, like an unknown type.
    if (typeof msg !== 'object' || msg === null) return;

    switch (msg.type) {
      case 'start': {
        // Starting again over a live session ends the old conversation properly
        // rather than abandoning it: it is already on disk, but without this the
        // client never receives its report and its endedAt stays at the last turn.
        if (session || ledger) await finalize('replaced', false);
        try {
          session = createSession({
            sessionId: socketId,
            config: msg.config,
            events,
            credentials: credentials(),
          });
          // The session's config, not `msg.config`: model ids there are the ones
          // the catalog lists now, and the usage legs are priced under those
          // same ids. Persisting the raw start message would record both.
          ledger = new UsageLedger(socketId, session.mode, session.label, session.config);
          // Named for the record it belongs to, so <recordId>.wav sits beside
          // <recordId>.json. Armed here, but silent until the mic is opened.
          recorder = config.recordAudio
            ? new SessionRecorder(ledger.recordId, {
                dir: config.sessionDir,
                maxMinutes: config.recordAudioMaxMinutes,
              })
            : undefined;
          await session.start();
          send({
            type: 'session_started',
            sessionId: session.id,
            mode: session.mode,
            sampleRate: CANONICAL_SAMPLE_RATE,
            label: session.label,
          });
        } catch (err) {
          session = undefined;
          ledger = undefined;
          // Stopped, not merely dropped. It has not been armed yet on this path
          // — `start_recording` arrives later — but dropping a reference is how
          // a recorder with open channels leaks, and that should not depend on
          // the order two lines above happen to be in.
          await recorder?.stop().catch(() => undefined);
          recorder = undefined;
          const message = err instanceof ProviderError ? err.message : `Failed to start session: ${(err as Error).message}`;
          console.error(`[${socketId}] start failed:`, err);
          send({ type: 'error', message: redactSecrets(message) });
        }
        break;
      }
      case 'user_text':
        if (typeof msg.text === 'string') session?.sendText(msg.text);
        break;
      case 'start_recording': {
        if (!recorder) break;
        const rec = recorder;
        try {
          await rec.start();
        } catch (err) {
          // Costs the recording, not the conversation: dropped, so the rest of
          // it goes unrecorded and the end of it does not report this twice.
          if (recorder === rec) recorder = undefined;
          console.error(`[${socketId}] recording failed to start:`, err);
          send({ type: 'log', level: 'warn', message: `Audio is not being recorded: ${redactSecrets((err as Error).message)}` });
        }
        break;
      }
      case 'commit_audio':
        session?.commitAudio();
        break;
      case 'interrupt':
        session?.interrupt();
        break;
      case 'end_conversation':
        await finalize('ended', true);
        break;
      case 'stop':
        await session?.close();
        session = undefined;
        await closeRecording();
        persist();
        ledger = undefined;
        send({ type: 'session_closed' });
        break;
    }
  });

  let finished: Promise<void> | undefined;
  const finish = (): Promise<void> => {
    finished ??= (async () => {
      await session?.close();
      session = undefined;
      // A closed tab still gets its audio filed, the same way it still gets billed.
      await closeRecording();
      // The socket is gone, so the summary cannot be delivered — but it is still filed.
      await persist();
      ledger = undefined;
      live.delete(entry);
      console.log(`[${socketId}] socket closed`);
    })();
    return finished;
  };
  const entry = { ws, finish };
  live.add(entry);

  ws.on('close', () => {
    void finish();
  });

  ws.on('error', (err) => console.error(`[${socketId}] socket error:`, err));
}
