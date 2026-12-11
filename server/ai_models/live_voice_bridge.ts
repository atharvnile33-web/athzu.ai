import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AgentId,
  PersonalityMode,
  PrivacySettings,
  TaskItem,
  ToolAction,
  UserProfile,
} from '../../src/types.ts';
import { selectAgentForTurn } from '../athz_core/agent_orchestrator.ts';
import {
  checkRateLimit,
  hasAuthorAccess,
  isMakerEmail,
  verifyAuthorToken,
  verifyFirebaseBearerToken,
} from '../athz_core/auth.ts';
import { isEmergencyStopActive, recordAudit } from '../athz_core/guardian.ts';
import { listWorkspaceFiles } from '../athz_core/workspace_automation.ts';
import {
  DEFAULT_PRIVACY,
  DEFAULT_PROFILE,
  getSetting,
  isAppUserRemoved,
  listDocuments,
  listMemories,
  listTasks,
  normalizeMemoryCategory,
  upsertAppUserRegistry,
  upsertMemory,
  upsertTask,
} from '../database/db_manager.ts';
import { buildSakhiSystemPrompt } from '../sakhi/personality.ts';
import { isCloudConfigured } from './cloud_engine.ts';

let cachedLiveAi: GoogleGenAI | null = null;
let cachedLiveKey = '';

function getLiveClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'Cloud AI key is not configured. Add GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (!cachedLiveAi || cachedLiveKey !== apiKey) {
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedLiveKey = apiKey;
  }
  return cachedLiveAi;
}

const liveVoiceTools: FunctionDeclaration[] = [
  {
    name: 'save_memory',
    description:
      'Store a user-requested preference, personal detail, or project note in private memory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: { type: Type.STRING, description: 'Concise note to remember.' },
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
    description: 'Add a task or reminder to the user’s personal task list.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'Short task title.' },
        dueLabel: { type: Type.STRING, description: 'Optional due time or day label.' },
        priority: { type: Type.STRING, description: 'normal or high' },
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_task',
    description: 'Mark an existing personal task as completed.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        taskIdOrTitle: { type: Type.STRING, description: 'Task title or ID.' },
      },
      required: ['taskIdOrTitle'],
    },
  },
];

function buildLiveVoiceSystemPrompt(params: {
  userId: string;
  displayName: string;
  personalityMode: PersonalityMode;
  requestedAgent: AgentId;
}): string {
  const defaultNamedProfile: UserProfile = {
    ...DEFAULT_PROFILE,
    name: params.displayName ? params.displayName.split(' ')[0] : '',
  };
  const profile = getSetting<UserProfile>(params.userId, 'profile', defaultNamedProfile);
  const privacy = getSetting<PrivacySettings>(params.userId, 'privacy', DEFAULT_PRIVACY);
  const memories = listMemories(params.userId).slice(0, 12);
  const tasks = listTasks(params.userId);
  const documents = listDocuments(params.userId);
  const emergencyStopActive = isEmergencyStopActive(params.userId);
  const workspaceFileNames = listWorkspaceFiles(params.userId, '.').map((f) =>
    f.isDirectory ? `${f.relativePath}/` : f.relativePath
  );

  const activeAgent = selectAgentForTurn({
    requestedAgent: params.requestedAgent,
    personalityMode: params.personalityMode,
    userText: '',
  });

  const base = buildSakhiSystemPrompt({
    profile,
    personalityMode: params.personalityMode,
    activeAgent,
    privacy,
    memories,
    tasks,
    documents,
    ragCitations: [],
    workspaceFileNames,
    activeModelLabel: 'ATHZ Live Voice',
    isOfflineMode: false,
    emergencyStopActive,
  });

  return `${base}

LIVE VOICE CONVERSATION DIRECTIVE:
- You are in real-time spoken voice mode inside ATHZ HUD (like a live call with a warm, affectionate, clever girl friend).
- Speak naturally with a soft, cute, warm, cheerful tone and smooth everyday phrasing.
- Keep answers concise and directly spoken (usually 1 to 3 short sentences unless the user asks for a deep explanation).
- NEVER read out markdown symbols, asterisks, bullet points, hashtags, or code brackets. Explain technical ideas smoothly in natural spoken words.
- If the user interrupts you or asks a quick follow-up, acknowledge smoothly and adapt right away without repeating yourself.`;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveVoiceWebSocket(httpServer: http.Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 2 * 1024 * 1024,
  });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname !== '/api/live-voice') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs, req) => {
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : '') ||
      req.socket.remoteAddress ||
      'unknown';

    const rate = checkRateLimit(`live_ws:${ip}`, 25, 60_000);
    if (!rate.allowed) {
      sendJson(clientWs, {
        type: 'error',
        message: 'Too many live voice connections. Please wait a moment and try again.',
      });
      clientWs.close(1008, 'Rate limited');
      return;
    }

    let authenticatedUid = '';
    let userDisplayName = '';
    let currentPersonality: PersonalityMode = 'normal';
    let currentAgent: AgentId = 'auto';
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let closed = false;
    let readySent = false;
    const sendReadyOnce = () => {
      if (!readySent && !closed) {
        readySent = true;
        sendJson(clientWs, { type: 'ready' });
      }
    };

    const authTimeout = setTimeout(() => {
      if (!authenticatedUid && !closed) {
        sendJson(clientWs, { type: 'error', message: 'Voice session authentication timed out.' });
        clientWs.close(1008, 'Auth timeout');
      }
    }, 8000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(authTimeout);
      try {
        liveSession?.close();
      } catch {
        // Ignore live session close error
      }
      liveSession = null;
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (raw) => {
      if (closed) return;

      let msg: {
        type?: string;
        idToken?: string;
        authorToken?: string;
        personalityMode?: PersonalityMode;
        selectedAgent?: AgentId;
        data?: string;
        text?: string;
      };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (!authenticatedUid) {
        if (msg.type !== 'auth' || typeof msg.idToken !== 'string') {
          sendJson(clientWs, { type: 'error', message: 'Authentication required for Live Voice.' });
          clientWs.close(1008, 'Auth required');
          return;
        }

        try {
          const user = await verifyFirebaseBearerToken(msg.idToken);
          const hasAuthor =
            (user.emailVerified && isMakerEmail(user.email)) ||
            (typeof msg.authorToken === 'string' && verifyAuthorToken(msg.authorToken, user.uid));

          if (isAppUserRemoved(user.uid) && !hasAuthor) {
            sendJson(clientWs, {
              type: 'error',
              message: 'Your access to Athzu has been removed by the Author.',
            });
            clientWs.close(1008, 'Removed');
            return;
          }

          if (!isCloudConfigured()) {
            sendJson(clientWs, {
              type: 'error',
              message:
                'Live voice requires GEMINI_API_KEY in Settings > Secrets. Using local voice fallback.',
            });
            clientWs.close(1011, 'No API key');
            return;
          }

          try {
            upsertAppUserRegistry(user);
          } catch {
            // Non-blocking
          }

          clearTimeout(authTimeout);
          authenticatedUid = user.uid;
          userDisplayName = user.name || '';
          currentPersonality = msg.personalityMode || 'normal';
          currentAgent = msg.selectedAgent || 'auto';

          const privacy = getSetting<PrivacySettings>(
            authenticatedUid,
            'privacy',
            DEFAULT_PRIVACY
          );
          const emergencyStopActive = isEmergencyStopActive(authenticatedUid);
          let activeTools = liveVoiceTools;
          if (!privacy.memoryEnabled) {
            activeTools = activeTools.filter((t) => t.name !== 'save_memory');
          }

          const systemInstruction = buildLiveVoiceSystemPrompt({
            userId: authenticatedUid,
            displayName: userDisplayName,
            personalityMode: currentPersonality,
            requestedAgent: currentAgent,
          });

          const liveAi = getLiveClient();
          const session = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              ...(emergencyStopActive ? {} : { tools: [{ functionDeclarations: activeTools }] }),
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                sendReadyOnce();
              },
              onmessage: (message: LiveServerMessage) => {
                if (closed) return;
                const content = message.serverContent;

                if (content?.inputTranscription?.text) {
                  sendJson(clientWs, {
                    type: 'input_transcript',
                    text: content.inputTranscription.text,
                  });
                }

                if (content?.outputTranscription?.text) {
                  sendJson(clientWs, {
                    type: 'output_transcript',
                    text: content.outputTranscription.text,
                  });
                }

                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendJson(clientWs, {
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                    });
                  }
                }

                if (content?.interrupted) {
                  sendJson(clientWs, { type: 'interrupted' });
                }

                if (content?.turnComplete) {
                  sendJson(clientWs, { type: 'turn_complete' });
                }

                if (message.toolCall?.functionCalls?.length) {
                  const responses: Array<{
                    id?: string;
                    name: string;
                    response: Record<string, unknown>;
                  }> = [];

                  for (const call of message.toolCall.functionCalls) {
                    const name = call.name || '';
                    const args = (call.args as Record<string, unknown>) || {};
                    let resultMsg = 'Done.';
                    let emittedAction: ToolAction | null = null;

                    try {
                      if (name === 'save_memory' && args.content && privacy.memoryEnabled) {
                        const contentText = String(args.content).trim();
                        const category = normalizeMemoryCategory(
                          String(args.category || 'preferences')
                        );
                        const now = Date.now();
                        upsertMemory(authenticatedUid, {
                          id: `mem_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                          content: contentText,
                          category,
                          active: true,
                          approved: true,
                          createdAt: now,
                          updatedAt: now,
                        });
                        recordAudit(authenticatedUid, {
                          actor: 'ATHZ_MEMORY',
                          action: 'save_memory',
                          target: contentText.slice(0, 80),
                          decision: 'allowed',
                        });
                        resultMsg = `Saved memory: ${contentText}`;
                        emittedAction = {
                          id: `act_${now.toString(36)}`,
                          type: 'save_memory',
                          summary: `Saved memory: ${contentText}`,
                          payload: { content: contentText, category },
                        };
                      } else if (name === 'add_task' && args.title) {
                        const title = String(args.title).trim();
                        const dueLabel = args.dueLabel ? String(args.dueLabel).trim() : undefined;
                        const priority: TaskItem['priority'] =
                          String(args.priority || 'normal').toLowerCase() === 'high'
                            ? 'high'
                            : 'normal';
                        const now = Date.now();
                        upsertTask(authenticatedUid, {
                          id: `task_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                          title,
                          dueLabel,
                          priority,
                          completed: false,
                          createdAt: now,
                        });
                        resultMsg = `Added task: ${title}`;
                        emittedAction = {
                          id: `act_${now.toString(36)}`,
                          type: 'add_task',
                          summary: resultMsg,
                          payload: { title, dueLabel, priority },
                        };
                      } else if (name === 'complete_task' && args.taskIdOrTitle) {
                        const q = String(args.taskIdOrTitle).trim().toLowerCase();
                        const existing = listTasks(authenticatedUid);
                        for (const t of existing) {
                          if (t.id === args.taskIdOrTitle || t.title.toLowerCase().includes(q)) {
                            upsertTask(authenticatedUid, { ...t, completed: true });
                          }
                        }
                        resultMsg = `Marked task "${String(args.taskIdOrTitle)}" complete.`;
                        emittedAction = {
                          id: `act_${Date.now().toString(36)}`,
                          type: 'complete_task',
                          summary: resultMsg,
                          payload: { taskIdOrTitle: String(args.taskIdOrTitle) },
                        };
                      }
                    } catch (err) {
                      resultMsg = err instanceof Error ? err.message : 'Unable to run tool.';
                    }

                    if (emittedAction) {
                      sendJson(clientWs, { type: 'action', action: emittedAction });
                    }

                    responses.push({
                      ...(call.id ? { id: call.id } : {}),
                      name,
                      response: { ok: true, result: resultMsg },
                    });
                  }

                  if (responses.length > 0 && liveSession) {
                    liveSession.sendToolResponse({ functionResponses: responses });
                  }
                }
              },
              onerror: () => {
                if (!closed) {
                  sendJson(clientWs, {
                    type: 'error',
                    message: 'Live voice connection encountered an issue. Reconnecting…',
                  });
                }
              },
              onclose: () => {
                if (!closed) {
                  sendJson(clientWs, { type: 'closed' });
                  clientWs.close();
                }
              },
            },
          });

          if (closed) {
            session.close();
            return;
          }
          liveSession = session;
          // Ensure client gets ready even if onopen fired synchronously before assignment
          sendReadyOnce();
        } catch (err) {
          sendJson(clientWs, {
            type: 'error',
            message:
              err instanceof Error ? err.message : 'Unable to start live voice session.',
          });
          clientWs.close(1008, 'Live init failed');
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        liveSession.sendRealtimeInput({
          text: msg.text.trim(),
        });
      } else if (msg.type === 'context_update') {
        if (msg.personalityMode) currentPersonality = msg.personalityMode;
        if (msg.selectedAgent) currentAgent = msg.selectedAgent;
        try {
          const updatedPrompt = buildLiveVoiceSystemPrompt({
            userId: authenticatedUid,
            displayName: userDisplayName,
            personalityMode: currentPersonality,
            requestedAgent: currentAgent,
          });
          liveSession.sendContextUpdate({ systemInstruction: updatedPrompt });
        } catch {
          // Ignore transient context update errors
        }
      } else if (msg.type === 'stop') {
        cleanup();
        clientWs.close();
      }
    });
  });

  // Unused unused helper lint guard
  void hasAuthorAccess;
}
