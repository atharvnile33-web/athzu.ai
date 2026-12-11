import { CLOUD_MODEL_ID, isCloudConfigured } from '../ai_models/cloud_engine.ts';
import { inspectOllama } from '../ai_models/ollama_engine.ts';
import { isEmergencyStopActive } from './guardian.ts';
import type { ModelOption, PrivacySettings, SystemStatus } from '../../src/types.ts';

export interface RouteDecision {
  provider: 'ollama' | 'gemini';
  modelId: string;
  modelLabel: string;
  isOfflineRoute: boolean;
}

export async function getSystemStatus(
  userId: string,
  privacy: PrivacySettings,
  clientOnline: boolean,
  bypassCache = false
): Promise<SystemStatus> {
  const ollama = privacy.allowLocalModelRouting
    ? await inspectOllama(privacy.ollamaUrl, { bypassCache })
    : { reachable: false, models: [], error: 'Local routing paused in privacy settings.' };

  const cloudAvailable = clientOnline && isCloudConfigured();

  const models: ModelOption[] = [
    ...ollama.models,
    {
      id: `cloud:${CLOUD_MODEL_ID}`,
      label: 'ATHZ Cloud Engine',
      provider: 'gemini',
      available: cloudAvailable,
      detail: cloudAvailable ? 'Cloud · Grounded & Multimodal' : 'Offline or API key missing',
    },
  ];

  return {
    online: clientOnline,
    ollamaReachable: ollama.reachable,
    ollamaUrl: privacy.ollamaUrl,
    ollamaError: ollama.error,
    cloudConfigured: isCloudConfigured(),
    emergencyStopActive: isEmergencyStopActive(userId),
    models,
  };
}

export async function resolveRoute(params: {
  privacy: PrivacySettings;
  requestedModelId: string;
  clientOnline: boolean;
}): Promise<RouteDecision> {
  const { privacy, requestedModelId, clientOnline } = params;

  const effectiveRequest =
    requestedModelId && requestedModelId !== 'auto'
      ? requestedModelId
      : privacy.preferredModelId;

  // Immediate 0ms route when Cloud is explicitly selected
  if (privacy.routingMode === 'cloud' || effectiveRequest.startsWith('cloud:')) {
    if (!clientOnline) {
      throw new Error(
        'Cloud engine requires an active internet connection. Switch to a local Ollama model or Auto mode.'
      );
    }
    if (!isCloudConfigured()) {
      throw new Error(
        'GEMINI_API_KEY is not configured in Settings > Secrets.'
      );
    }
    return {
      provider: 'gemini',
      modelId: CLOUD_MODEL_ID,
      modelLabel: 'ATHZ Cloud',
      isOfflineRoute: false,
    };
  }

  const ollama = privacy.allowLocalModelRouting
    ? await inspectOllama(privacy.ollamaUrl)
    : { reachable: false, models: [], error: 'Local model routing is disabled in settings.' };

  // Explicit Ollama selection
  if (effectiveRequest.startsWith('ollama:')) {
    const modelName = effectiveRequest.replace('ollama:', '');
    if (!ollama.reachable) {
      throw new Error(
        `Local model "${modelName}" is unavailable because Ollama is not reachable at ${privacy.ollamaUrl}. Start Ollama locally or switch to Auto / Cloud.`
      );
    }
    const found = ollama.models.find((m) => m.label === modelName);
    if (!found && ollama.models.length > 0) {
      throw new Error(
        `Model "${modelName}" is not installed in Ollama. Available local models: ${ollama.models
          .map((m) => m.label)
          .join(', ')}.`
      );
    }
    return {
      provider: 'ollama',
      modelId: modelName,
      modelLabel: `Local Ollama (${modelName})`,
      isOfflineRoute: true,
    };
  }

  // Local-only routing mode
  if (privacy.routingMode === 'local') {
    if (!ollama.reachable || ollama.models.length === 0) {
      throw new Error(
        ollama.reachable
          ? 'Ollama is running, but no local models are installed yet. Run "ollama pull llama3.2" or switch routing to Auto.'
          : `Offline-only mode is active, but Ollama was not detected at ${privacy.ollamaUrl}. Start Ollama locally or allow cloud fallback in Settings.`
      );
    }
    const first = ollama.models[0];
    return {
      provider: 'ollama',
      modelId: first.label,
      modelLabel: `Local Ollama (${first.label})`,
      isOfflineRoute: true,
    };
  }

  // Explicit Cloud selection or Auto routing
  if (privacy.routingMode === 'auto' && ollama.reachable && ollama.models.length > 0 && !clientOnline) {
    const first = ollama.models[0];
    return {
      provider: 'ollama',
      modelId: first.label,
      modelLabel: `Local Ollama (${first.label})`,
      isOfflineRoute: true,
    };
  }

  if (privacy.routingMode === 'auto' && effectiveRequest === 'auto' && ollama.reachable && ollama.models.length > 0) {
    // Prefer local Ollama first when available for privacy-first local intelligence!
    const first = ollama.models[0];
    return {
      provider: 'ollama',
      modelId: first.label,
      modelLabel: `Local Ollama (${first.label})`,
      isOfflineRoute: true,
    };
  }

  // Cloud fallback / selection
  if (!clientOnline) {
    throw new Error(
      'You are offline and no local Ollama model is running. Start Ollama locally to continue offline conversations.'
    );
  }
  if (!isCloudConfigured()) {
    throw new Error(
      'No local Ollama model is available and GEMINI_API_KEY is not configured in Settings > Secrets.'
    );
  }

  return {
    provider: 'gemini',
    modelId: CLOUD_MODEL_ID,
    modelLabel: 'ATHZ Cloud',
    isOfflineRoute: false,
  };
}
