import type { ModelOption } from '../../src/types.ts';

export interface OllamaCheckResult {
  reachable: boolean;
  models: ModelOption[];
  error?: string;
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const ALLOWED_OLLAMA_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function sanitizeOllamaUrl(rawUrl?: string): string {
  const input = (rawUrl || DEFAULT_OLLAMA_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Invalid local Ollama URL. Use http://127.0.0.1:11434 or http://localhost:11434.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Local Ollama URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials are not allowed inside the Ollama URL.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_OLLAMA_HOSTS.has(hostname)) {
    throw new Error(
      'Local Ollama URL must point strictly to localhost or 127.0.0.1 for SSRF protection.'
    );
  }
  const port = parsed.port ? `:${parsed.port}` : '';
  return `${parsed.protocol}//${parsed.hostname}${port}`;
}

const OLLAMA_CACHE_TTL_MS = 15_000;
const OLLAMA_NEGATIVE_CACHE_TTL_MS = 60_000;
const ollamaCache = new Map<string, { expiresAt: number; result: OllamaCheckResult }>();
const ollamaInflight = new Map<string, Promise<OllamaCheckResult>>();

export async function inspectOllama(
  baseUrl: string,
  options?: { bypassCache?: boolean }
): Promise<OllamaCheckResult> {
  let normalized: string;
  try {
    normalized = sanitizeOllamaUrl(baseUrl);
  } catch (err) {
    return {
      reachable: false,
      models: [],
      error: err instanceof Error ? err.message : 'Invalid Ollama URL.',
    };
  }

  const now = Date.now();
  if (!options?.bypassCache) {
    const cached = ollamaCache.get(normalized);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
    const existing = ollamaInflight.get(normalized);
    if (existing) {
      return existing;
    }
  }

  const probe = (async (): Promise<OllamaCheckResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150);

    try {
      const res = await fetch(`${normalized}/api/tags`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        return {
          reachable: false,
          models: [],
          error: `Ollama responded with HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        models?: Array<{ name: string; details?: { parameter_size?: string } }>;
      };
      const models: ModelOption[] = (data.models || []).map((m) => ({
        id: `ollama:${m.name}`,
        label: m.name,
        provider: 'ollama',
        available: true,
        detail: m.details?.parameter_size
          ? `Local · ${m.details.parameter_size}`
          : 'Local Ollama',
      }));

      return {
        reachable: true,
        models,
      };
    } catch (err) {
      return {
        reachable: false,
        models: [],
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'Local Ollama server did not respond (timeout).'
            : 'Local Ollama server is not running or unreachable at this URL.',
      };
    } finally {
      clearTimeout(timer);
    }
  })();

  ollamaInflight.set(normalized, probe);
  try {
    const result = await probe;
    ollamaCache.set(normalized, {
      expiresAt: Date.now() + (result.reachable ? OLLAMA_CACHE_TTL_MS : OLLAMA_NEGATIVE_CACHE_TTL_MS),
      result,
    });
    return result;
  } finally {
    ollamaInflight.delete(normalized);
  }
}

export async function streamOllamaChat(params: {
  baseUrl: string;
  modelName: string;
  messages: OllamaChatMessage[];
  signal?: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<string> {
  const normalized = sanitizeOllamaUrl(params.baseUrl);
  const res = await fetch(`${normalized}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      model: params.modelName,
      messages: params.messages,
      stream: true,
    }),
  });

  if (!res.ok || !res.body) {
    const bodyText = await res.text().catch(() => '');
    throw new Error(
      `Ollama error (${res.status}): ${bodyText || 'Unable to stream from local model.'}`
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as {
          message?: { content?: string };
          error?: string;
        };
        if (parsed.error) {
          throw new Error(parsed.error);
        }
        const chunk = parsed.message?.content;
        if (chunk) {
          fullText += chunk;
          params.onDelta(chunk);
        }
      } catch (e) {
        if (e instanceof Error && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }

  return fullText;
}
