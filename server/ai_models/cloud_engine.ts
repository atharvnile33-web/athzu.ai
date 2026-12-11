import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type {
  Content,
  FunctionDeclaration,
  Part,
} from '@google/genai';
import type {
  ChatAttachment,
  GroundingSource,
  MemoryCategory,
  PrivacySettings,
  TaskItem,
  ThinkingDepth,
  ToolAction,
} from '../../src/types.ts';
import { normalizeMemoryCategory } from '../database/db_manager.ts';

export const CLOUD_MODEL_ID = 'gemini-4-hydrogen';
export const CLOUD_FALLBACK_MODEL_ID = 'gemini-3.1-flash-lite';
let hydrogenCooldownUntil = 0;

export function isCloudConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

let cachedCloudClient: GoogleGenAI | null = null;
let cachedCloudKey = '';
let cachedTtsClient: GoogleGenAI | null = null;
let cachedTtsKey = '';

export function getCloudClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'Cloud AI key is not configured. Add GEMINI_API_KEY in Settings > Secrets, or switch to a local Ollama model.'
    );
  }
  if (!cachedCloudClient || cachedCloudKey !== apiKey) {
    cachedCloudClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedCloudKey = apiKey;
  }
  return cachedCloudClient;
}

function getTtsClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'Cloud AI key is not configured. Add GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (!cachedTtsClient || cachedTtsKey !== apiKey) {
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedTtsKey = apiKey;
  }
  return cachedTtsClient;
}

const sakhiTools: FunctionDeclaration[] = [
  {
    name: 'save_memory',
    description:
      'Store a user-approved preference, project context, ongoing task, or developer history item in SQLite memory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: { type: Type.STRING, description: 'Concise statement to remember.' },
        category: {
          type: Type.STRING,
          description:
            'One of: preferences, projects, conversations, user_info, ongoing_tasks, frequent_commands, dev_history.',
        },
      },
      required: ['content', 'category'],
    },
  },
  {
    name: 'add_task',
    description: 'Add a task to the user’s personal task list.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        dueLabel: { type: Type.STRING },
        priority: { type: Type.STRING, description: 'normal or high' },
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_task',
    description: 'Mark an existing task as completed.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskIdOrTitle: { type: Type.STRING },
      },
      required: ['taskIdOrTitle'],
    },
  },
  {
    name: 'workspace_mkdir',
    description: 'Create a folder inside the sandboxed athz_workspace directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative folder path inside athz_workspace.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'workspace_write_file',
    description: 'Create or update a file inside the sandboxed athz_workspace directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative file path inside athz_workspace.' },
        content: { type: Type.STRING, description: 'File contents to write.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'workspace_run_command',
    description:
      'Propose running a safe development or inspection command (e.g. python3 main.py, pytest, ls) inside athz_workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: 'Command string to run inside athz_workspace.' },
      },
      required: ['command'],
    },
  },
];

function mapThinkingLevel(depth: ThinkingDepth, useWebSearch = false): ThinkingLevel {
  if (depth === 'low') return ThinkingLevel.LOW;
  if (depth === 'high') return ThinkingLevel.HIGH;
  // Grounded web search streams dramatically faster with LOW thinking while maintaining accuracy
  return useWebSearch ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM;
}

export interface IncomingChatMessage {
  role: 'user' | 'assistant';
  text: string;
  attachments?: ChatAttachment[];
}

function toGeminiContents(messages: IncomingChatMessage[]): Content[] {
  const normalized: Content[] = [];
  const recentMessages = messages.length > 24 ? messages.slice(-24) : messages;

  for (const msg of recentMessages) {
    const parts: Part[] = [];
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (att.isText) {
          parts.push({
            text: `Attached file "${att.name}":\n\`\`\`\n${att.data}\n\`\`\``,
          });
        } else if (att.data && att.mimeType) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.data,
            },
          });
        }
      }
    }
    if (msg.text && msg.text.trim()) {
      parts.push({ text: msg.text.trim() });
    }
    // Skip empty/errored assistant turns with no content or attachments
    if (parts.length === 0) {
      continue;
    }

    const role: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role && prev.parts) {
      prev.parts.push(...parts);
    } else {
      normalized.push({ role, parts });
    }
  }

  // Gemini expects the first turn to be from 'user'
  while (normalized.length > 0 && normalized[0].role === 'model') {
    normalized.shift();
  }

  if (normalized.length === 0) {
    normalized.push({ role: 'user', parts: [{ text: 'Hello' }] });
  }

  return normalized;
}

function extractAction(
  name: string,
  args: Record<string, unknown> | undefined,
  privacy: PrivacySettings
): ToolAction | null {
  const safe = args ?? {};
  const makeId = () =>
    `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  if (name === 'save_memory') {
    const content = String(safe.content || '').trim();
    if (!content) return null;
    const category: MemoryCategory = normalizeMemoryCategory(
      String(safe.category || 'preferences').toLowerCase()
    );
    return {
      id: makeId(),
      type: 'save_memory',
      summary: `Save memory: ${content}`,
      requiresApproval: privacy.askBeforeSensitiveTools,
      payload: { content, category },
    };
  }
  if (name === 'add_task') {
    const title = String(safe.title || '').trim();
    if (!title) return null;
    const dueLabel = safe.dueLabel ? String(safe.dueLabel).trim() : undefined;
    const priority: TaskItem['priority'] =
      String(safe.priority || 'normal').toLowerCase() === 'high' ? 'high' : 'normal';
    return {
      id: makeId(),
      type: 'add_task',
      summary: `Add task: ${title}`,
      payload: { title, dueLabel, priority },
    };
  }
  if (name === 'complete_task') {
    const taskIdOrTitle = String(safe.taskIdOrTitle || '').trim();
    if (!taskIdOrTitle) return null;
    return {
      id: makeId(),
      type: 'complete_task',
      summary: `Complete task: ${taskIdOrTitle}`,
      payload: { taskIdOrTitle },
    };
  }
  if (name === 'workspace_mkdir') {
    const p = String(safe.path || '').trim();
    if (!p) return null;
    return {
      id: makeId(),
      type: 'workspace_mkdir',
      summary: `Create folder: athz_workspace/${p}`,
      requiresApproval: privacy.askBeforeWorkspaceCommands,
      payload: { path: p },
    };
  }
  if (name === 'workspace_write_file') {
    const p = String(safe.path || '').trim();
    const content = String(safe.content || '');
    if (!p) return null;
    return {
      id: makeId(),
      type: 'workspace_write_file',
      summary: `Write file: athz_workspace/${p}`,
      requiresApproval: privacy.askBeforeWorkspaceCommands,
      payload: { path: p, content },
    };
  }
  if (name === 'workspace_run_command') {
    const command = String(safe.command || '').trim();
    if (!command) return null;
    return {
      id: makeId(),
      type: 'workspace_run_command',
      summary: `Run command: ${command}`,
      requiresApproval: true,
      payload: { command },
    };
  }
  return null;
}

function isTransientCloudError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const upper = raw.toUpperCase();
  return (
    upper.includes('503') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('SERVICE UNAVAILABLE') ||
    upper.includes('500') ||
    upper.includes('INTERNAL') ||
    upper.includes('502') ||
    upper.includes('504') ||
    upper.includes('429') ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('FETCH FAILED')
  );
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function streamCloudChat(params: {
  messages: IncomingChatMessage[];
  systemInstruction: string;
  thinkingDepth: ThinkingDepth;
  useWebSearch: boolean;
  includeWorkspaceTools?: boolean;
  privacy: PrivacySettings;
  emergencyStopActive: boolean;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onAction: (action: ToolAction) => void;
  onSources: (sources: GroundingSource[]) => void;
}): Promise<string> {
  const ai = getCloudClient();

  let activeToolsList = sakhiTools;
  if (!params.privacy.memoryEnabled) {
    activeToolsList = activeToolsList.filter((t) => t.name !== 'save_memory');
  }
  if (params.emergencyStopActive || params.includeWorkspaceTools === false) {
    activeToolsList = activeToolsList.filter(
      (t) => !t.name?.startsWith('workspace_')
    );
  }

  const hasUrlsInChat = params.messages.some((m) => /(https?:\/\/|www\.)/i.test(m.text || ''));
  const hasTools = activeToolsList.length > 0;
  const tools = params.useWebSearch
    ? [
        { googleSearch: {} },
        ...(hasUrlsInChat ? [{ urlContext: {} }] : []),
        ...(hasTools ? [{ functionDeclarations: activeToolsList }] : []),
      ]
    : hasTools
      ? [{ functionDeclarations: activeToolsList }]
      : [];

  const config = {
    systemInstruction: params.systemInstruction,
    thinkingConfig: {
      thinkingLevel: mapThinkingLevel(params.thinkingDepth, params.useWebSearch),
    },
    ...(tools.length > 0 ? { tools } : {}),
    ...(params.useWebSearch && hasTools
      ? { toolConfig: { includeServerSideToolInvocations: true } }
      : {}),
  };

  const hasBinaryAttachments = params.messages.some((m) =>
    (m.attachments || []).some((a) => !a.isText && Boolean(a.data))
  );
  const preferFastLite =
    params.thinkingDepth === 'low' &&
    !params.useWebSearch &&
    !hasBinaryAttachments;
  const primaryModelId =
    preferFastLite || Date.now() < hydrogenCooldownUntil
      ? CLOUD_FALLBACK_MODEL_ID
      : CLOUD_MODEL_ID;

  const baseContents = toGeminiContents(params.messages);
  const collectedSources = new Map<string, GroundingSource>();
  let fullText = '';

  const runTurnOnce = async (
    contents: Content[],
    modelId = primaryModelId,
    disableSearchForFallback = false
  ) => {
    const activeTools =
      disableSearchForFallback && params.useWebSearch
        ? [
            ...(hasUrlsInChat ? [{ urlContext: {} }] : []),
            ...(hasTools ? [{ functionDeclarations: activeToolsList }] : []),
          ]
        : tools;

    const turnConfig =
      modelId === CLOUD_FALLBACK_MODEL_ID
        ? {
            systemInstruction: params.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            ...(activeTools.length > 0 ? { tools: activeTools } : {}),
          }
        : config;

    const stream = await ai.models.generateContentStream({
      model: modelId,
      contents,
      config: turnConfig,
    });

    const parts: Part[] = [];
    const functionCalls: Array<{
      id?: string;
      name: string;
      args?: Record<string, unknown>;
    }> = [];
    let emittedInTurn = false;
    let lastFinishReason: string | undefined;

    for await (const chunk of stream) {
      if (params.signal?.aborted) break;
      if (chunk.text) {
        emittedInTurn = true;
        fullText += chunk.text;
        params.onDelta(chunk.text);
      }
      const candidate = chunk.candidates?.[0];
      if (candidate?.finishReason) {
        lastFinishReason = String(candidate.finishReason);
      }
      if (candidate?.content?.parts) {
        for (const p of candidate.content.parts) {
          parts.push(p);
          if (p.functionCall?.name) {
            emittedInTurn = true;
            functionCalls.push({
              id: p.functionCall.id,
              name: p.functionCall.name,
              args: (p.functionCall.args as Record<string, unknown>) ?? {},
            });
          }
        }
      }
      const groundingChunks = candidate?.groundingMetadata?.groundingChunks;
      if (groundingChunks) {
        for (const gc of groundingChunks) {
          if (gc.web?.uri) {
            collectedSources.set(gc.web.uri, {
              uri: gc.web.uri,
              title: gc.web.title || gc.web.uri,
            });
          }
        }
      }
    }

    return {
      modelContent: { role: 'model', parts } satisfies Content,
      functionCalls,
      emittedInTurn,
      finishReason: lastFinishReason,
    };
  };

  const runTurnWithRetry = async (contents: Content[]) => {
    const attempts: Array<{
      modelId: string;
      waitAfterMs: number;
      disableSearchForFallback?: boolean;
    }> =
      primaryModelId === CLOUD_FALLBACK_MODEL_ID
        ? [
            { modelId: CLOUD_FALLBACK_MODEL_ID, waitAfterMs: 250, disableSearchForFallback: true },
            { modelId: CLOUD_MODEL_ID, waitAfterMs: 0, disableSearchForFallback: false },
          ]
        : [
            { modelId: CLOUD_MODEL_ID, waitAfterMs: 0, disableSearchForFallback: false },
            { modelId: CLOUD_FALLBACK_MODEL_ID, waitAfterMs: 0, disableSearchForFallback: true },
          ];
    let lastError: unknown;
    for (let i = 0; i < attempts.length; i++) {
      if (params.signal?.aborted) {
        return {
          modelContent: { role: 'model', parts: [] } satisfies Content,
          functionCalls: [],
          emittedInTurn: false,
          finishReason: undefined as string | undefined,
        };
      }
      const { modelId, waitAfterMs, disableSearchForFallback } = attempts[i];
      const textBefore = fullText.length;
      try {
        return await runTurnOnce(contents, modelId, Boolean(disableSearchForFallback));
      } catch (err) {
        lastError = err;
        if (modelId === CLOUD_MODEL_ID && isTransientCloudError(err)) {
          hydrogenCooldownUntil = Date.now() + 120_000;
        }
        const alreadyStreamed = fullText.length > textBefore;
        if (
          alreadyStreamed ||
          i === attempts.length - 1 ||
          !isTransientCloudError(err) ||
          params.signal?.aborted
        ) {
          throw err;
        }
        if (waitAfterMs > 0) {
          await waitWithAbort(waitAfterMs, params.signal);
        }
      }
    }
    throw lastError;
  };

  const conversationContents: Content[] = [...baseContents];
  let lastResult = await runTurnWithRetry(conversationContents);

  // Support up to 3 chained tool-call rounds cleanly (preserving server-side toolCall/thoughtSignature parts)
  for (let round = 0; round < 3; round++) {
    if (lastResult.functionCalls.length === 0 || params.signal?.aborted) break;

    const functionResponses: Part[] = [];
    for (const call of lastResult.functionCalls) {
      const action = extractAction(call.name, call.args, params.privacy);
      if (action) {
        params.onAction(action);
      }
      functionResponses.push({
        functionResponse: {
          ...(call.id ? { id: call.id } : {}),
          name: call.name,
          response: {
            ok: true,
            status: action?.requiresApproval ? 'awaiting_user_approval' : 'applied',
            summary: action?.summary || 'Done',
          },
        },
      });
    }

    if (lastResult.modelContent.parts && lastResult.modelContent.parts.length > 0) {
      conversationContents.push(lastResult.modelContent);
    }
    conversationContents.push({ role: 'user', parts: functionResponses });
    lastResult = await runTurnWithRetry(conversationContents);
  }

  if (!fullText.trim() && !params.signal?.aborted && lastResult.functionCalls.length === 0) {
    const reason = lastResult.finishReason;
    if (reason && reason !== 'STOP') {
      throw new Error(`Response stopped early (${reason}). Please try rephrasing your request.`);
    }
  }

  if (collectedSources.size > 0) {
    params.onSources(Array.from(collectedSources.values()));
  }

  return fullText;
}

export async function generateTitleWithCloud(
  userMessage: string,
  assistantMessage: string
): Promise<string> {
  const ai = getCloudClient();
  const response = await ai.models.generateContent({
    model: CLOUD_MODEL_ID,
    contents: `Generate a concise 3 to 5 word title for this conversation. Return only the title text without quotes or trailing punctuation.\n\nUser: ${userMessage.slice(
      0,
      350
    )}\nAssistant: ${assistantMessage.slice(0, 350)}`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });
  return (response.text || 'New Conversation')
    .replace(/^["']|["']$/g, '')
    .trim()
    .slice(0, 60);
}

export async function synthesizeHudGirlVoice(text: string): Promise<{
  audioBase64: string;
  mimeType: string;
}> {
  const ttsAi = getTtsClient();
  const cleanText = text.trim().slice(0, 1400);
  if (!cleanText) {
    throw new Error('Empty text for speech synthesis.');
  }

  const retryDelays = [600, 1500];
  let lastError: unknown;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style:
                    'Soft, cute, warm, gentle young girl voice with an affectionate, friendly, natural tone and smooth pacing',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });

      const inlineData = response.candidates?.[0]?.content?.parts?.find(
        (p) => p.inlineData?.data
      )?.inlineData;
      if (!inlineData?.data) {
        throw new Error('No audio returned from speech engine.');
      }

      return {
        audioBase64: inlineData.data,
        mimeType: inlineData.mimeType || 'audio/wav',
      };
    } catch (err) {
      lastError = err;
      if (attempt === retryDelays.length || !isTransientCloudError(err)) {
        throw err;
      }
      await waitWithAbort(retryDelays[attempt]);
    }
  }

  throw lastError;
}
