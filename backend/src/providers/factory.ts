import type { StartConfig } from '../shared/protocol.js';
import type {
  LlmProvider,
  RealtimeProvider,
  SessionContext,
  SttProvider,
  TtsProvider,
  VoiceSession,
} from './types.js';
import { PipelineSession } from '../pipeline/PipelineSession.js';
import { findProvider, missingEnvFor } from './catalog.js';
import { MockRealtimeProvider } from './realtime/MockRealtimeProvider.js';
import { OpenAiRealtimeProvider } from './realtime/OpenAiRealtimeProvider.js';
import { NovaSonicProvider } from './realtime/NovaSonicProvider.js';
import { MockSttProvider } from './stt/MockSttProvider.js';
import { SarvamSttProvider } from './stt/SarvamSttProvider.js';
import { CartesiaSttProvider } from './stt/CartesiaSttProvider.js';
import { GeminiSttProvider } from './stt/GeminiSttProvider.js';
import { MockLlmProvider } from './llm/MockLlmProvider.js';
import { GeminiLlmProvider } from './llm/GeminiLlmProvider.js';
import { OpenAiLlmProvider } from './llm/OpenAiLlmProvider.js';
import { AnthropicLlmProvider } from './llm/AnthropicLlmProvider.js';
import { MockTtsProvider } from './tts/MockTtsProvider.js';
import { SarvamTtsProvider } from './tts/SarvamTtsProvider.js';
import { CartesiaTtsProvider } from './tts/CartesiaTtsProvider.js';
import { MurfTtsProvider } from './tts/MurfTtsProvider.js';
import { GeminiTtsProvider } from './tts/GeminiTtsProvider.js';
import { ElevenLabsTtsProvider } from './tts/ElevenLabsTtsProvider.js';

/**
 * ============================================================================
 * REGISTRATION POINT
 * ============================================================================
 * Adding a provider is two steps:
 *   1. flip `implemented: true` on its entry in catalog.ts
 *   2. register the class in the matching registry below
 * Nothing else in the app needs to change.
 */

const realtimeRegistry = new Map<string, RealtimeProvider>();
const sttRegistry = new Map<string, SttProvider>();
const llmRegistry = new Map<string, LlmProvider>();
const ttsRegistry = new Map<string, TtsProvider>();

export function registerRealtime(p: RealtimeProvider) { realtimeRegistry.set(p.id, p); }
export function registerStt(p: SttProvider) { sttRegistry.set(p.id, p); }
export function registerLlm(p: LlmProvider) { llmRegistry.set(p.id, p); }
export function registerTts(p: TtsProvider) { ttsRegistry.set(p.id, p); }

registerRealtime(new MockRealtimeProvider());
registerRealtime(new OpenAiRealtimeProvider());
registerRealtime(new NovaSonicProvider());
registerStt(new MockSttProvider());
registerStt(new SarvamSttProvider());
registerStt(new CartesiaSttProvider());
registerStt(new GeminiSttProvider());
registerLlm(new MockLlmProvider());
registerLlm(new GeminiLlmProvider());
registerLlm(new OpenAiLlmProvider());
registerLlm(new AnthropicLlmProvider());
registerTts(new MockTtsProvider());
registerTts(new SarvamTtsProvider());
registerTts(new CartesiaTtsProvider());
registerTts(new MurfTtsProvider());
registerTts(new GeminiTtsProvider());
registerTts(new ElevenLabsTtsProvider());

/** Direct lookups, for scripts that drive one leg in isolation. */
export const getRealtime = (id: string) => realtimeRegistry.get(id);
export const getStt = (id: string) => sttRegistry.get(id);
export const getTts = (id: string) => ttsRegistry.get(id);

export function registeredIds() {
  return {
    realtime: [...realtimeRegistry.keys()],
    stt: [...sttRegistry.keys()],
    llm: [...llmRegistry.keys()],
    tts: [...ttsRegistry.keys()],
  };
}

/* ------------------------------------------------------------------------- */

export class ProviderError extends Error {}

/** Builds whichever session kind the client asked for. The only entry point. */
export function createSession(ctx: SessionContext): VoiceSession {
  const { config } = ctx;

  if (config.mode === 'realtime') {
    const provider = requireFrom(realtimeRegistry, config.realtimeProviderId, 'realtime');
    const resolved = resolveStartConfig(config);
    return provider.createSession({ ...ctx, config: resolved });
  }

  const stt = requireFrom(sttRegistry, config.sttProviderId, 'stt');
  const llm = requireFrom(llmRegistry, config.llmProviderId, 'llm');
  const tts = requireFrom(ttsRegistry, config.ttsProviderId, 'tts');
  const resolved = resolveStartConfig(config);

  return new PipelineSession(ctx.sessionId, { ...ctx, config: resolved }, {
    stt,
    sttModel: resolved.sttModelId!,
    llm,
    llmModel: resolved.llmModelId!,
    tts,
    ttsModel: resolved.ttsModelId!,
  });
}

/**
 * A copy of `config` whose model ids are the ones the catalog lists now.
 * Providers are validated by `createSession` before this runs, so an unknown
 * provider still fails as an unknown provider rather than as a missing model.
 * The caller's object is not modified.
 */
function resolveStartConfig(config: StartConfig): StartConfig {
  if (config.mode === 'realtime') {
    return { ...config, realtimeModelId: requireModel(config.realtimeProviderId!, config.realtimeModelId) };
  }
  return {
    ...config,
    sttModelId: requireModel(config.sttProviderId!, config.sttModelId),
    llmModelId: requireModel(config.llmProviderId!, config.llmModelId),
    ttsModelId: requireModel(config.ttsProviderId!, config.ttsModelId),
  };
}

function requireFrom<T>(registry: Map<string, T>, id: string | undefined, kind: string): T {
  if (!id) throw new ProviderError(`No ${kind} provider selected`);
  const entry = findProvider(id);
  if (!entry) throw new ProviderError(`Unknown ${kind} provider: ${id}`);
  const impl = registry.get(id);
  if (!impl) {
    throw new ProviderError(
      `${entry.name} (${id}) is in the catalog but not wired up yet — register it in providers/factory.ts`,
    );
  }
  const missing = missingEnvFor(entry);
  if (missing.length) {
    throw new ProviderError(`${entry.name} needs ${missing.join(', ')} in the environment`);
  }
  return impl;
}

/**
 * Catalog ids that replaced an older id of the same model. A saved rig or a
 * script still naming the old id starts on the model it was already using.
 * `resolveStartConfig` writes that id onto the session's config, which is the
 * object the ledger persists.
 */
const MODEL_ALIASES: Record<string, Record<string, string>> = {
  // Murf's stream reference (read 2026-11-30) lists `falcon-2.1` and says
  // `falcon-2` is still accepted and uses Falcon 2.1. The catalog offered
  // `falcon-2` until that id moved here.
  'murf-tts': { 'falcon-2': 'falcon-2.1' },
};

function requireModel(providerId: string, modelId: string | undefined): string {
  const entry = findProvider(providerId);
  if (!entry) throw new ProviderError(`Unknown provider: ${providerId}`);
  const aliased = modelId ? MODEL_ALIASES[providerId]?.[modelId] : undefined;
  const id = aliased ?? modelId;
  if (!id) return entry.models[0].id;
  if (!entry.models.some((m) => m.id === id)) {
    throw new ProviderError(`${entry.name} has no model "${modelId}"`);
  }
  return id;
}
