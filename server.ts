import 'dotenv/config';
import { FieldValue } from 'firebase-admin/firestore';
import express, { type Response as ExpressResponse } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generateTitleWithCloud,
  isCloudConfigured,
  streamCloudChat,
  synthesizeHudGirlVoice,
} from './server/ai_models/cloud_engine.ts';
import { attachLiveVoiceWebSocket } from './server/ai_models/live_voice_bridge.ts';
import { sanitizeOllamaUrl, streamOllamaChat } from './server/ai_models/ollama_engine.ts';
import { selectAgentForTurn } from './server/athz_core/agent_orchestrator.ts';
import {
  checkRateLimit,
  clearRateFailures,
  getFirebaseAdminDb,
  hasAuthorAccess,
  isMakerEmail,
  isRateLimited,
  issueAuthorToken,
  recordRateFailure,
  requireAuth,
  requireMaker,
  verifyAuthorPasscodeValue,
} from './server/athz_core/auth.ts';
import {
  advanceAutonomousTask,
  planAutonomousTask,
} from './server/athz_core/autonomous_engine.ts';
import {
  isEmergencyStopActive,
  recordAudit,
  setEmergencyStop,
} from './server/athz_core/guardian.ts';
import {
  chunkText,
  embedQueryFast,
  embedTexts,
  rankRelevantMemories,
  retrieveRelevantChunks,
} from './server/athz_core/knowledge_brain.ts';
import { getSystemStatus, resolveRoute } from './server/athz_core/model_router.ts';
import { collectSystemTelemetry } from './server/athz_core/system_monitor.ts';
import {
  createWorkspaceDirectory,
  deleteWorkspaceEntry,
  ensureUserWorkspaceRoot,
  ensureWorkspaceRoot,
  listWorkspaceFiles,
  readWorkspaceFile,
  runApprovedWorkspaceCommand,
  scaffoldDeveloperProject,
  writeWorkspaceFile,
} from './server/athz_core/workspace_automation.ts';
import {
  clearAllWorkspaceData,
  DEFAULT_PRIVACY,
  DEFAULT_PROFILE,
  DEFAULT_VOICE,
  deleteAutonomousTaskById,
  deleteConversationById,
  deleteDocumentById,
  deleteMemoryById,
  deleteTaskById,
  getDb,
  getGlobalBroadcast,
  getSetting,
  listActiveDocumentChunks,
  listAutonomousTasks,
  listConversations,
  listDocuments,
  listGuardianAudit,
  listMemories,
  listRegisteredAppUsers,
  listTasks,
  normalizeMemoryCategory,
  replaceDocumentChunks,
  saveMessagesForConversation,
  setAppUserRemoved,
  setGlobalBroadcast,
  setSetting,
  upsertAutonomousTask,
  upsertConversation,
  upsertDocument,
  upsertMemory,
  upsertTask,
} from './server/database/db_manager.ts';
import { analyzeUploadedFile } from './server/document_engine/file_analyzer.ts';
import { buildSakhiSystemPrompt } from './server/sakhi/personality.ts';
import type {
  AgentId,
  AutonomousTask,
  ChatMessage,
  Conversation,
  DocumentRecord,
  GroundingSource,
  MemoryItem,
  PersonalityMode,
  PrivacySettings,
  RagCitation,
  TaskItem,
  ThinkingDepth,
  ToolAction,
  UserProfile,
  VoiceSettings,
} from './src/types.ts';
import type { GlobalBroadcast } from './src/types.ts';
import { BROADCAST_TTL_MS, normalizeBroadcast } from './src/lib/broadcast.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function logSafely(event: string, meta?: Record<string, unknown>): void {
  const line = meta ? `${event} ${JSON.stringify(meta)}` : event;
  console.log(`[ATHZ] ${line}`);
}

function unwrapErrorDetails(rawMsg: string): { code?: number; status?: string; message: string } {
  let current = rawMsg.trim();
  let code: number | undefined;
  let status: string | undefined;

  for (let depth = 0; depth < 3; depth++) {
    if (!(current.startsWith('{') && current.endsWith('}'))) break;
    try {
      const parsed = JSON.parse(current) as Record<string, unknown>;
      const nested =
        parsed.error && typeof parsed.error === 'object'
          ? (parsed.error as Record<string, unknown>)
          : parsed;
      if (typeof nested.code === 'number') code = nested.code;
      if (typeof nested.status === 'string') status = nested.status;
      if (typeof nested.message === 'string' && nested.message.trim()) {
        current = nested.message.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return { code, status, message: current };
}

function formatErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const { code, status, message } = unwrapErrorDetails(raw);
  const combinedUpper = `${raw} ${message} ${status || ''}`.toUpperCase();

  if (
    code === 503 ||
    combinedUpper.includes('UNAVAILABLE') ||
    combinedUpper.includes('HIGH DEMAND') ||
    combinedUpper.includes('SERVICE UNAVAILABLE') ||
    combinedUpper.includes('503')
  ) {
    return 'ATHZ Cloud is temporarily busy due to high demand. Please tap Retry in a few seconds, or switch to a local Ollama model in Settings.';
  }
  if (
    code === 401 ||
    code === 403 ||
    combinedUpper.includes('API_KEY_INVALID') ||
    combinedUpper.includes('API KEY NOT VALID') ||
    combinedUpper.includes('UNAUTHENTICATED') ||
    combinedUpper.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
    combinedUpper.includes('PERMISSION_DENIED')
  ) {
    return 'Cloud API key is invalid or expired. Check GEMINI_API_KEY in AI Studio Settings > Secrets and re-publish, or switch to a local Ollama model.';
  }
  if (
    code === 429 ||
    combinedUpper.includes('RESOURCE_EXHAUSTED') ||
    combinedUpper.includes('RATE LIMIT')
  ) {
    return 'Cloud rate limit reached. Wait a moment and tap Retry, or switch to a local Ollama model.';
  }
  if (code === 500 || combinedUpper.includes('INTERNAL')) {
    return 'ATHZ Cloud encountered a temporary server error. Please tap Retry in a moment.';
  }
  if (
    combinedUpper.includes('ECONNREFUSED') ||
    combinedUpper.includes('FETCH FAILED') ||
    combinedUpper.includes('ENOTFOUND')
  ) {
    return 'Unable to reach the AI engine right now. Check your network or local Ollama server and try again.';
  }
  return message || 'Unable to generate a response right now.';
}

async function executeToolActionServer(
  userId: string,
  action: ToolAction,
  tasks: TaskItem[],
  decision: 'allowed' | 'approved_by_user'
): Promise<string> {
  if (action.type === 'save_memory' && action.payload.content) {
    const now = Date.now();
    const [vec] = await embedTexts([action.payload.content]);
    upsertMemory(userId, {
      id: uid('mem'),
      content: action.payload.content,
      category: normalizeMemoryCategory(action.payload.category || 'preferences'),
      active: true,
      approved: true,
      embedding: vec,
      createdAt: now,
      updatedAt: now,
    });
    recordAudit(userId, {
      actor: 'ATHZ_MEMORY',
      action: 'save_memory',
      target: action.payload.content.slice(0, 80),
      decision,
    });
    return 'Saved to private memory.';
  }
  if (action.type === 'add_task' && action.payload.title) {
    upsertTask(userId, {
      id: uid('task'),
      title: action.payload.title,
      dueLabel: action.payload.dueLabel,
      priority: action.payload.priority || 'normal',
      completed: false,
      createdAt: Date.now(),
    });
    return 'Added to personal tasks.';
  }
  if (action.type === 'complete_task' && action.payload.taskIdOrTitle) {
    const q = action.payload.taskIdOrTitle.toLowerCase();
    for (const t of tasks) {
      if (t.id === action.payload.taskIdOrTitle || t.title.toLowerCase().includes(q)) {
        upsertTask(userId, { ...t, completed: true });
      }
    }
    return 'Marked task complete.';
  }
  if (action.type === 'workspace_mkdir' && action.payload.path) {
    return createWorkspaceDirectory(userId, action.payload.path, 'ATHZ_AUTOMATION');
  }
  if (action.type === 'workspace_write_file' && action.payload.path) {
    return writeWorkspaceFile(
      userId,
      action.payload.path,
      action.payload.content || '',
      'ATHZ_AUTOMATION'
    );
  }
  if (action.type === 'workspace_run_command' && action.payload.command) {
    const res = await runApprovedWorkspaceCommand(userId, action.payload.command);
    return `Exit ${res.exitCode}: ${(res.stdout || res.stderr || 'Done').slice(0, 300)}`;
  }
  return 'Executed.';
}

function isValidRecordId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function sanitizePrivacySettings(
  raw: unknown,
  strictUrl = true
): PrivacySettings {
  const input = raw && typeof raw === 'object' ? (raw as Partial<PrivacySettings>) : {};
  let safeOllamaUrl = DEFAULT_PRIVACY.ollamaUrl;
  if (typeof input.ollamaUrl === 'string' && input.ollamaUrl.trim()) {
    if (strictUrl) {
      safeOllamaUrl = sanitizeOllamaUrl(input.ollamaUrl);
    } else {
      try {
        safeOllamaUrl = sanitizeOllamaUrl(input.ollamaUrl);
      } catch {
        safeOllamaUrl = DEFAULT_PRIVACY.ollamaUrl;
      }
    }
  }
  const routingMode =
    input.routingMode === 'local' || input.routingMode === 'cloud' || input.routingMode === 'auto'
      ? input.routingMode
      : DEFAULT_PRIVACY.routingMode;

  return {
    memoryEnabled: input.memoryEnabled !== undefined ? Boolean(input.memoryEnabled) : DEFAULT_PRIVACY.memoryEnabled,
    allowWebSearch: input.allowWebSearch !== undefined ? Boolean(input.allowWebSearch) : DEFAULT_PRIVACY.allowWebSearch,
    allowLocalModelRouting:
      input.allowLocalModelRouting !== undefined
        ? Boolean(input.allowLocalModelRouting)
        : DEFAULT_PRIVACY.allowLocalModelRouting,
    askBeforeSensitiveTools:
      input.askBeforeSensitiveTools !== undefined
        ? Boolean(input.askBeforeSensitiveTools)
        : DEFAULT_PRIVACY.askBeforeSensitiveTools,
    askBeforeWorkspaceCommands:
      input.askBeforeWorkspaceCommands !== undefined
        ? Boolean(input.askBeforeWorkspaceCommands)
        : DEFAULT_PRIVACY.askBeforeWorkspaceCommands,
    storeHistoryLocally:
      input.storeHistoryLocally !== undefined
        ? Boolean(input.storeHistoryLocally)
        : DEFAULT_PRIVACY.storeHistoryLocally,
    ollamaUrl: safeOllamaUrl,
    routingMode,
    preferredModelId:
      typeof input.preferredModelId === 'string' && input.preferredModelId.trim()
        ? input.preferredModelId.trim().slice(0, 128)
        : DEFAULT_PRIVACY.preferredModelId,
  };
}

async function startServer() {
  getDb();
  ensureWorkspaceRoot();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const isProd = process.env.NODE_ENV === 'production';
  const scriptSrc = isProd
    ? "'self' https://apis.google.com https://accounts.google.com https://www.gstatic.com"
    : "'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com https://www.gstatic.com";

  const cspDirectives = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://www.gstatic.com",
    "media-src 'self' data: blob:",
    "connect-src 'self' ws: wss: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com wss://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://accounts.google.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
  ].join('; ');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', cspDirectives);
    next();
  });

  app.use(express.json({ limit: '25mb' }));

  app.get('/google0c4002c53c5b958c.html', (_req, res) => {
    res.type('text/html; charset=utf-8').send('google-site-verification: google0c4002c53c5b958c.html');
  });

  app.get('/robots.txt', (req, res) => {
    const host = req.get('x-forwarded-host') || req.get('host') || '';
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const sitemapLine = host ? `\nSitemap: ${proto}://${host}/sitemap.xml` : '';
    res
      .type('text/plain; charset=utf-8')
      .send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /maker${sitemapLine}\n`);
  });

  app.get('/sitemap.xml', (req, res) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const baseUrl = `${proto}://${host}`;
    res.type('application/xml; charset=utf-8').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${baseUrl}/</loc>\n` +
        `    <changefreq>weekly</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`
    );
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, ecosystem: 'Athzu — ATHZ Intelligence' });
  });

  // General per-IP rate limiting across interactive API endpoints
  app.use('/api', (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const limit = checkRateLimit(`api:${ip}`, 240, 60_000);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  });

  // All interactive workspace & intelligence endpoints require verified Firebase ID token
  app.use('/api', requireAuth);

  // Live Author-to-All Broadcast Subscribers (SSE)
  const broadcastSubscribers = new Set<ExpressResponse>();
  let broadcastExpiryTimer: ReturnType<typeof setTimeout> | null = null;

  const pushBroadcastToClients = (payload: GlobalBroadcast) => {
    const normalized = normalizeBroadcast(payload);
    const frame = `data: ${JSON.stringify({ broadcast: normalized, livePush: true })}\n\n`;
    for (const clientRes of Array.from(broadcastSubscribers)) {
      try {
        clientRes.write(frame);
      } catch {
        broadcastSubscribers.delete(clientRes);
      }
    }
  };

  const scheduleBroadcastExpiry = (payload: GlobalBroadcast) => {
    if (broadcastExpiryTimer) {
      clearTimeout(broadcastExpiryTimer);
      broadcastExpiryTimer = null;
    }
    const normalized = normalizeBroadcast(payload);
    if (!normalized.active || !normalized.expiresAt) return;
    const delayMs = Math.max(0, normalized.expiresAt - Date.now());
    broadcastExpiryTimer = setTimeout(async () => {
      broadcastExpiryTimer = null;
      const expiredPayload: GlobalBroadcast = {
        message: '',
        active: false,
        updatedBy: normalized.updatedBy || 'Author',
        updatedAt: Date.now(),
        expiresAt: 0,
      };
      setGlobalBroadcast(expiredPayload);
      pushBroadcastToClients(expiredPayload);
      try {
        await getFirebaseAdminDb().doc('appBroadcast/global').set({
          id: 'global',
          message: '',
          active: false,
          updatedBy: expiredPayload.updatedBy || 'Author',
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch {
        // Optional when running without Admin credentials locally
      }
    }, delayMs + 250);
  };

  const readBroadcastWithFirestoreFallback = async (): Promise<GlobalBroadcast> => {
    const local = getGlobalBroadcast();
    if (local.updatedAt > 0) {
      if (local.active) scheduleBroadcastExpiry(local);
      return local;
    }
    try {
      const snap = await getFirebaseAdminDb().doc('appBroadcast/global').get();
      if (snap.exists) {
        const data = snap.data() || {};
        const message = typeof data.message === 'string' ? data.message : '';
        const updatedAt =
          typeof data.updatedAt?.toMillis === 'function'
            ? data.updatedAt.toMillis()
            : Number(data.updatedAt) || 0;
        const hydrated = normalizeBroadcast({
          message,
          active: Boolean(data.active && message.trim()),
          updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
          updatedAt: updatedAt || Date.now(),
        });
        setGlobalBroadcast(hydrated);
        if (hydrated.active) scheduleBroadcastExpiry(hydrated);
        return hydrated;
      }
    } catch {
      // Firestore Admin optional when running without service credentials locally
    }
    return local;
  };

  // Maker / Author controls
  app.get('/api/broadcast', async (_req, res) => {
    const broadcast = await readBroadcastWithFirestoreFallback();
    res.json({ broadcast });
  });

  app.get('/api/broadcast/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const current = await readBroadcastWithFirestoreFallback();
    res.write(`data: ${JSON.stringify({ broadcast: current, livePush: false })}\n\n`);

    broadcastSubscribers.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepalive);
        broadcastSubscribers.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepalive);
      broadcastSubscribers.delete(res);
    });
  });

  app.post('/api/author/verify', (req, res) => {
    const uid = req.authUser!.uid;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const failBucket = `author_fail:${ip}:${uid}`;
    const lock = isRateLimited(failBucket, 5, 10 * 60_000);
    if (lock.limited) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed Author attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }

    const { passcode } = (req.body || {}) as { passcode?: string };
    const alreadyAuthorized = hasAuthorAccess(req);
    const passcodeValid =
      typeof passcode === 'string' &&
      passcode.trim().length > 0 &&
      verifyAuthorPasscodeValue(passcode);

    if (alreadyAuthorized || passcodeValid) {
      clearRateFailures(failBucket);
      res.json({ ok: true, authorToken: issueAuthorToken(uid) });
      return;
    }

    if (typeof passcode === 'string' && passcode.trim().length > 0) {
      recordRateFailure(failBucket, 5, 10 * 60_000);
      res.status(403).json({ error: 'Incorrect Author passcode.' });
      return;
    }

    res.status(403).json({ error: 'Author verification required.' });
  });

  app.get('/api/maker/users', requireMaker, async (_req, res) => {
    res.json({
      users: listRegisteredAppUsers(),
      broadcast: await readBroadcastWithFirestoreFallback(),
    });
  });

  app.get('/api/author/users', requireMaker, async (_req, res) => {
    res.json({
      users: listRegisteredAppUsers(),
      broadcast: await readBroadcastWithFirestoreFallback(),
    });
  });

  app.post('/api/author/broadcast', requireMaker, async (req, res) => {
    const body = (req.body || {}) as { message?: string; active?: boolean };
    const cleanMsg = String(body.message || '').trim().slice(0, 280);
    const active = body.active !== undefined ? Boolean(body.active && cleanMsg) : Boolean(cleanMsg);
    const now = Date.now();
    const payload: GlobalBroadcast = {
      message: active ? cleanMsg : '',
      active,
      updatedBy: req.authUser?.email || 'Author',
      updatedAt: now,
      expiresAt: active ? now + BROADCAST_TTL_MS : 0,
    };
    setGlobalBroadcast(payload);
    scheduleBroadcastExpiry(payload);
    pushBroadcastToClients(payload);

    // Best-effort server-side Firestore write so even passcode-only Authors sync globally across devices
    try {
      await getFirebaseAdminDb().doc('appBroadcast/global').set({
        id: 'global',
        message: payload.message,
        active: payload.active,
        updatedBy: payload.updatedBy,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch {
      // Maker client SDK also writes to Firestore when signed in as Maker
    }

    res.json({ ok: true, broadcast: payload });
  });

  app.delete('/api/author/users/:uid', requireMaker, (req, res) => {
    const targetUid = String(req.params.uid || '').trim();
    if (!isValidRecordId(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    if (targetUid === req.authUser?.uid) {
      res.status(400).json({ error: 'You cannot remove your own active Author session.' });
      return;
    }
    const existingUser = listRegisteredAppUsers().find((u) => u.uid === targetUid);
    if (existingUser && isMakerEmail(existingUser.email)) {
      res.status(400).json({ error: 'Cannot remove the primary Maker account.' });
      return;
    }
    setAppUserRemoved(targetUid, true);
    clearAllWorkspaceData(targetUid);
    recordAudit(req.authUser!.uid, {
      actor: 'AUTHOR',
      action: 'remove_app_user',
      target: existingUser?.email || targetUid,
      decision: 'allowed',
    });
    res.json({ ok: true, users: listRegisteredAppUsers() });
  });

  app.post('/api/author/users/:uid/restore', requireMaker, (req, res) => {
    const targetUid = String(req.params.uid || '').trim();
    if (!isValidRecordId(targetUid)) {
      res.status(400).json({ error: 'Valid target user ID is required.' });
      return;
    }
    setAppUserRemoved(targetUid, false);
    res.json({ ok: true, users: listRegisteredAppUsers() });
  });

  app.post('/api/workspace/hydrate', (req, res) => {
    const userId = req.authUser!.uid;
    ensureUserWorkspaceRoot(userId);
    const data = (req.body || {}) as Partial<{
      profile: UserProfile;
      privacy: PrivacySettings;
      voice: VoiceSettings;
      theme: 'light' | 'dark';
      memories: MemoryItem[];
      tasks: TaskItem[];
      documents: DocumentRecord[];
      autonomousTasks: AutonomousTask[];
      conversations: Conversation[];
    }>;

    if (data.profile && typeof data.profile === 'object') {
      setSetting(userId, 'profile', { ...DEFAULT_PROFILE, ...data.profile });
    }
    if (data.privacy && typeof data.privacy === 'object') {
      setSetting(userId, 'privacy', sanitizePrivacySettings(data.privacy, false));
    }
    if (data.voice && typeof data.voice === 'object') {
      setSetting(userId, 'voice', { ...DEFAULT_VOICE, ...data.voice });
    }
    if (data.theme === 'light' || data.theme === 'dark') {
      setSetting(userId, 'theme', { mode: data.theme });
    }

    const existingMemIds = new Set(listMemories(userId).map((m) => m.id));
    for (const m of Array.isArray(data.memories) ? data.memories.slice(0, 500) : []) {
      if (m && isValidRecordId(m.id) && !existingMemIds.has(m.id)) upsertMemory(userId, m);
    }

    const existingTaskIds = new Set(listTasks(userId).map((t) => t.id));
    for (const t of Array.isArray(data.tasks) ? data.tasks.slice(0, 500) : []) {
      if (t && isValidRecordId(t.id) && !existingTaskIds.has(t.id)) upsertTask(userId, t);
    }

    const existingDocIds = new Set(listDocuments(userId).map((d) => d.id));
    for (const d of Array.isArray(data.documents) ? data.documents.slice(0, 100) : []) {
      if (d && isValidRecordId(d.id) && !existingDocIds.has(d.id)) {
        upsertDocument(userId, d);
        if (d.extractedText) {
          const chunks = chunkText(d.id, d.name, d.extractedText);
          replaceDocumentChunks(userId, d.id, chunks);
        }
      }
    }

    const existingAutoIds = new Set(listAutonomousTasks(userId).map((a) => a.id));
    for (const a of Array.isArray(data.autonomousTasks) ? data.autonomousTasks.slice(0, 100) : []) {
      if (a && isValidRecordId(a.id) && !existingAutoIds.has(a.id)) upsertAutonomousTask(userId, a);
    }

    const existingConvIds = new Set(listConversations(userId).map((c) => c.id));
    for (const c of Array.isArray(data.conversations) ? data.conversations.slice(0, 200) : []) {
      if (c && isValidRecordId(c.id) && !existingConvIds.has(c.id)) {
        upsertConversation(userId, c);
        if (Array.isArray(c.messages)) {
          saveMessagesForConversation(userId, c.id, c.messages.slice(0, 200));
        }
      }
    }

    res.json({ ok: true, isAuthorHeader: hasAuthorAccess(req) });
  });

  app.get('/api/bootstrap', async (req, res) => {
    const userId = req.authUser!.uid;
    ensureUserWorkspaceRoot(userId);
    const defaultNamedProfile: UserProfile = {
      ...DEFAULT_PROFILE,
      name: req.authUser?.name ? req.authUser.name.split(' ')[0] : '',
    };
    const profile = getSetting<UserProfile>(userId, 'profile', defaultNamedProfile);
    const privacy = getSetting<PrivacySettings>(userId, 'privacy', DEFAULT_PRIVACY);
    const voice = getSetting<VoiceSettings>(userId, 'voice', DEFAULT_VOICE);
    const theme = getSetting<{ mode: 'light' | 'dark' }>(userId, 'theme', { mode: 'dark' }).mode;
    const conversations = listConversations(userId);
    const memories = listMemories(userId);
    const tasks = listTasks(userId);
    const documents = listDocuments(userId);
    const autonomousTasks = listAutonomousTasks(userId);
    const auditLog = listGuardianAudit(userId);
    const emergencyStopActive = isEmergencyStopActive(userId);
    const broadcast = await readBroadcastWithFirestoreFallback();

    res.json({
      profile,
      privacy,
      voice,
      theme,
      conversations,
      memories,
      tasks,
      documents,
      autonomousTasks,
      auditLog,
      emergencyStopActive,
      broadcast,
      cloudConfigured: isCloudConfigured(),
    });
  });

  app.get('/api/status', async (req, res) => {
    const userId = req.authUser!.uid;
    const clientOnline = req.query.online !== 'false';
    const bypassCache = req.query.refresh === '1';
    const privacy = getSetting<PrivacySettings>(userId, 'privacy', DEFAULT_PRIVACY);
    const base = await getSystemStatus(userId, privacy, clientOnline, bypassCache);
    res.json({
      ...base,
      emergencyStopActive: isEmergencyStopActive(userId),
    });
  });

  app.get('/api/telemetry', async (req, res) => {
    const userId = req.authUser!.uid;
    const clientOnline = req.query.online !== 'false';
    const privacy = getSetting<PrivacySettings>(userId, 'privacy', DEFAULT_PRIVACY);
    const status = await getSystemStatus(userId, privacy, clientOnline);
    const telemetry = collectSystemTelemetry({
      networkOnline: clientOnline,
      ollamaReachable: status.ollamaReachable,
    });
    res.json(telemetry);
  });

  app.put('/api/settings/:key', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { key } = req.params;
      if (!['profile', 'privacy', 'voice', 'theme'].includes(key)) {
        res.status(400).json({ error: 'Unknown settings key' });
        return;
      }
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid settings payload.' });
        return;
      }
      if (key === 'privacy') {
        const sanitized = sanitizePrivacySettings(req.body, true);
        setSetting(userId, key, sanitized);
      } else if (key === 'theme') {
        const mode = (req.body as { mode?: unknown }).mode;
        setSetting(userId, key, { mode: mode === 'light' ? 'light' : 'dark' });
      } else {
        setSetting(userId, key, req.body);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings update.' });
    }
  });

  // Conversations CRUD
  app.put('/api/conversations/:id', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const conv = req.body as Conversation;
      upsertConversation(userId, { ...conv, id: req.params.id });
      if (Array.isArray(conv.messages)) {
        saveMessagesForConversation(userId, req.params.id, conv.messages);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.delete('/api/conversations/:id', (req, res) => {
    const userId = req.authUser!.uid;
    deleteConversationById(userId, req.params.id);
    res.json({ ok: true });
  });

  // Memories CRUD (with automatic vector embedding when online)
  app.post('/api/memories', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const item = req.body as MemoryItem;
      const [vec] = await embedTexts([item.content]);
      const saved: MemoryItem = {
        ...item,
        category: normalizeMemoryCategory(item.category),
        embedding: vec,
      };
      upsertMemory(userId, saved);
      res.json({ ok: true, item: saved });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.put('/api/memories/:id', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const raw = req.body as MemoryItem;
      const [vec] = await embedTexts([raw.content]);
      const item: MemoryItem = {
        ...raw,
        id: req.params.id,
        category: normalizeMemoryCategory(raw.category),
        embedding: vec ?? raw.embedding,
      };
      upsertMemory(userId, item);
      res.json({ ok: true, item });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.delete('/api/memories/:id', (req, res) => {
    const userId = req.authUser!.uid;
    deleteMemoryById(userId, req.params.id);
    res.json({ ok: true });
  });

  // Personal Tasks CRUD
  app.post('/api/tasks', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const task = req.body as TaskItem;
      upsertTask(userId, task);
      res.json({ ok: true, task });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.put('/api/tasks/:id', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const task = { ...(req.body as TaskItem), id: req.params.id };
      upsertTask(userId, task);
      res.json({ ok: true, task });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const userId = req.authUser!.uid;
    deleteTaskById(userId, req.params.id);
    res.json({ ok: true });
  });

  // Knowledge Brain (Document Indexing + Embeddings RAG)
  app.post('/api/documents/analyze', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { name, mimeType, base64Data, rawText, saveToLibrary } = req.body as {
        name: string;
        mimeType: string;
        base64Data: string;
        rawText?: string;
        saveToLibrary?: boolean;
      };

      const analyzed = await analyzeUploadedFile({
        name,
        mimeType,
        base64Data: base64Data || '',
        rawText,
      });

      const docId = uid('doc');
      const chunks = chunkText(docId, analyzed.name, analyzed.extractedText);
      const embeddings =
        saveToLibrary !== false ? await embedTexts(chunks.map((c) => c.text)) : [];
      const indexedChunks = chunks.map((c, idx) => ({
        ...c,
        embedding: embeddings[idx],
      }));

      const doc: DocumentRecord = {
        id: docId,
        name: analyzed.name,
        mimeType: analyzed.mimeType,
        sizeBytes: analyzed.sizeBytes,
        wordCount: analyzed.wordCount,
        chunkCount: indexedChunks.length,
        indexedWithEmbeddings: embeddings.some(Boolean),
        summary: analyzed.summary,
        extractedText: analyzed.extractedText,
        includeInContext: true,
        createdAt: Date.now(),
      };

      if (saveToLibrary !== false) {
        upsertDocument(userId, doc);
        replaceDocumentChunks(userId, docId, indexedChunks);
        recordAudit(userId, {
          actor: 'ATHZ_MEMORY',
          action: 'document_indexed',
          target: doc.name,
          decision: 'allowed',
          detail: `${doc.chunkCount} chunks (${doc.indexedWithEmbeddings ? 'vector + lexical' : 'lexical'}).`,
        });
      }

      logSafely('document_analyzed', { mimeType: doc.mimeType, words: doc.wordCount });
      res.json({ document: doc });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to parse uploaded document.',
      });
    }
  });

  app.post('/api/knowledge/search', async (req, res) => {
    const userId = req.authUser!.uid;
    const { query, online } = req.body as { query: string; online?: boolean };
    const chunks = listActiveDocumentChunks(userId);
    const citations = await retrieveRelevantChunks({
      query: query || '',
      chunks,
      allowCloudEmbedding: online !== false,
      topK: 6,
    });
    res.json({ citations });
  });

  app.put('/api/documents/:id', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const doc = { ...(req.body as DocumentRecord), id: req.params.id };
      upsertDocument(userId, doc);
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Forbidden' });
    }
  });

  app.delete('/api/documents/:id', (req, res) => {
    const userId = req.authUser!.uid;
    deleteDocumentById(userId, req.params.id);
    res.json({ ok: true });
  });

  // Autonomous Multi-Step Tasks
  app.post('/api/autonomous-tasks/plan', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { goal } = req.body as { goal: string };
      if (!goal?.trim()) {
        res.status(400).json({ error: 'Goal is required.' });
        return;
      }
      const task = await planAutonomousTask(userId, goal.trim());
      res.json({ task });
    } catch (err) {
      res.status(500).json({ error: formatErrorMessage(err) });
    }
  });

  app.post('/api/autonomous-tasks/:id/execute', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { approvedStepId } = req.body as { approvedStepId?: string };
      const existing = listAutonomousTasks(userId).find((t) => t.id === req.params.id);
      if (!existing) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      const updated = await advanceAutonomousTask(userId, existing, approvedStepId);
      res.json({ task: updated, auditLog: listGuardianAudit(userId) });
    } catch (err) {
      res.status(500).json({ error: formatErrorMessage(err) });
    }
  });

  app.post('/api/autonomous-tasks/:id/cancel', (req, res) => {
    const userId = req.authUser!.uid;
    const existing = listAutonomousTasks(userId).find((t) => t.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const cancelled: AutonomousTask = {
      ...existing,
      status: 'cancelled',
      summary: 'Cancelled by user.',
      updatedAt: Date.now(),
    };
    upsertAutonomousTask(userId, cancelled);
    recordAudit(userId, {
      actor: 'USER',
      action: 'autonomous_task_cancelled',
      target: existing.goal.slice(0, 80),
      decision: 'denied_by_user',
    });
    res.json({ task: cancelled, auditLog: listGuardianAudit(userId) });
  });

  app.delete('/api/autonomous-tasks/:id', (req, res) => {
    const userId = req.authUser!.uid;
    deleteAutonomousTaskById(userId, req.params.id);
    res.json({ ok: true });
  });

  // Sandboxed Workspace & Developer Mode APIs (strictly scoped to athz_workspace/{uid}/)
  app.get('/api/workspace/files', (req, res) => {
    const userId = req.authUser!.uid;
    res.json({ files: listWorkspaceFiles(userId, '.') });
  });

  app.get('/api/workspace/file', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const p = String(req.query.path || '');
      const content = readWorkspaceFile(userId, p);
      res.json({ path: p, content });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Read error' });
    }
  });

  app.put('/api/workspace/file', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { path: p, content } = req.body as { path: string; content: string };
      const msg = writeWorkspaceFile(userId, p, content ?? '', 'USER');
      res.json({
        ok: true,
        message: msg,
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Write error' });
    }
  });

  app.post('/api/workspace/mkdir', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { path: p } = req.body as { path: string };
      const msg = createWorkspaceDirectory(userId, p, 'USER');
      res.json({
        ok: true,
        message: msg,
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Mkdir error' });
    }
  });

  app.delete('/api/workspace/file', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const p = String(req.query.path || '');
      const msg = deleteWorkspaceEntry(userId, p, 'USER');
      res.json({
        ok: true,
        message: msg,
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete error' });
    }
  });

  app.post('/api/workspace/scaffold', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { projectName, template } = req.body as {
        projectName: string;
        template: 'python' | 'esp32' | 'arduino' | 'matlab';
      };
      const created = scaffoldDeveloperProject(userId, { projectName, template });
      res.json({
        ok: true,
        created,
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Scaffold failed' });
    }
  });

  app.post('/api/workspace/run', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { command } = req.body as { command: string };
      const result = await runApprovedWorkspaceCommand(userId, command);
      res.json({
        ...result,
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Command rejected' });
    }
  });

  // ATHZ Guardian Controls & Chat Tool Approval Executor
  app.get('/api/guardian/audit', (req, res) => {
    const userId = req.authUser!.uid;
    res.json({
      auditLog: listGuardianAudit(userId),
      emergencyStopActive: isEmergencyStopActive(userId),
    });
  });

  app.post('/api/guardian/emergency-stop', (req, res) => {
    const userId = req.authUser!.uid;
    const { active } = req.body as { active: boolean };
    setEmergencyStop(userId, Boolean(active));
    res.json({
      emergencyStopActive: isEmergencyStopActive(userId),
      auditLog: listGuardianAudit(userId),
    });
  });

  app.post('/api/tools/execute', async (req, res) => {
    try {
      const userId = req.authUser!.uid;
      const { action } = (req.body || {}) as { action?: ToolAction };
      if (!action || typeof action !== 'object' || !action.type || !action.payload) {
        res.status(400).json({ error: 'Valid tool action payload is required.' });
        return;
      }
      const result = await executeToolActionServer(
        userId,
        action,
        listTasks(userId),
        'approved_by_user'
      );
      res.json({
        ok: true,
        result,
        memories: listMemories(userId),
        tasks: listTasks(userId),
        files: listWorkspaceFiles(userId, '.'),
        auditLog: listGuardianAudit(userId),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Execution failed' });
    }
  });

  // Workspace Backup / Import / Reset (strictly per userId)
  app.post('/api/workspace/reset', (req, res) => {
    const userId = req.authUser!.uid;
    clearAllWorkspaceData(userId);
    res.json({ ok: true });
  });

  app.post('/api/workspace/import', (req, res) => {
    try {
      const userId = req.authUser!.uid;
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Invalid workspace backup payload.' });
        return;
      }
      const data = req.body as Partial<{
        profile: UserProfile;
        privacy: PrivacySettings;
        voice: VoiceSettings;
        memories: MemoryItem[];
        tasks: TaskItem[];
        documents: DocumentRecord[];
        conversations: Conversation[];
      }>;

      const sanitizedPrivacy = data.privacy
        ? sanitizePrivacySettings(data.privacy, true)
        : undefined;

      clearAllWorkspaceData(userId);
      if (data.profile && typeof data.profile === 'object') {
        setSetting(userId, 'profile', { ...DEFAULT_PROFILE, ...data.profile });
      }
      if (sanitizedPrivacy) setSetting(userId, 'privacy', sanitizedPrivacy);
      if (data.voice && typeof data.voice === 'object') {
        setSetting(userId, 'voice', { ...DEFAULT_VOICE, ...data.voice });
      }
      for (const m of Array.isArray(data.memories) ? data.memories.slice(0, 500) : []) {
        if (m && isValidRecordId(m.id)) upsertMemory(userId, m);
      }
      for (const t of Array.isArray(data.tasks) ? data.tasks.slice(0, 500) : []) {
        if (t && isValidRecordId(t.id)) upsertTask(userId, t);
      }
      for (const d of Array.isArray(data.documents) ? data.documents.slice(0, 100) : []) {
        if (d && isValidRecordId(d.id)) upsertDocument(userId, d);
      }
      for (const c of Array.isArray(data.conversations) ? data.conversations.slice(0, 200) : []) {
        if (c && isValidRecordId(c.id)) {
          upsertConversation(userId, c);
          saveMessagesForConversation(userId, c.id, Array.isArray(c.messages) ? c.messages.slice(0, 200) : []);
        }
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid workspace import.' });
    }
  });

  // Centralized ATHZ Intelligence Engine Chat Streaming
  app.post('/api/chat', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const sendEvent = (data: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const userId = req.authUser!.uid;
      const {
        conversationId,
        messages: rawMessages = [],
        requestedModelId = 'auto',
        requestedAgent = 'auto',
        personalityMode = 'normal',
        thinkingDepth = 'medium',
        useWebSearch = false,
        clientOnline = true,
      } = (req.body || {}) as {
        conversationId: string;
        messages: ChatMessage[];
        requestedModelId?: string;
        requestedAgent?: AgentId;
        personalityMode?: PersonalityMode;
        thinkingDepth?: ThinkingDepth;
        useWebSearch?: boolean;
        clientOnline?: boolean;
      };

      const messages = (Array.isArray(rawMessages) ? rawMessages.slice(-100) : []).filter(
        (m) =>
          m &&
          (m.role === 'user' || m.role === 'assistant') &&
          !m.error &&
          (Boolean(m.text && m.text.trim()) || (m.attachments && m.attachments.length > 0))
      );
      if (conversationId && !isValidRecordId(conversationId)) {
        sendEvent({ type: 'error', message: 'Invalid conversation identifier.' });
        res.end();
        return;
      }

      const defaultNamedProfile: UserProfile = {
        ...DEFAULT_PROFILE,
        name: req.authUser?.name ? req.authUser.name.split(' ')[0] : '',
      };
      const profile = getSetting<UserProfile>(userId, 'profile', defaultNamedProfile);
      const privacy = getSetting<PrivacySettings>(userId, 'privacy', DEFAULT_PRIVACY);
      const allMemories = listMemories(userId);
      const tasks = listTasks(userId);
      const documents = listDocuments(userId);
      const allChunks = listActiveDocumentChunks(userId);
      const emergencyStopActive = isEmergencyStopActive(userId);

      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
      const userQuery = lastUserMsg?.text || '';

      const activeAgent = selectAgentForTurn({
        requestedAgent,
        personalityMode,
        userText: userQuery,
        attachments: lastUserMsg?.attachments,
      });

      const effectiveRequested =
        requestedModelId && requestedModelId !== 'auto'
          ? requestedModelId
          : privacy.preferredModelId;
      const mayUseCloudEmbedding =
        clientOnline &&
        privacy.routingMode !== 'local' &&
        !effectiveRequested.startsWith('ollama:') &&
        isCloudConfigured();

      const activeApprovedMemories = allMemories.filter((m) => m.active && m.approved);
      const needsEmbeddingLookup =
        mayUseCloudEmbedding &&
        Boolean(userQuery.trim()) &&
        (allChunks.some((c) => c.embedding && c.embedding.length > 0) ||
          (activeApprovedMemories.length > 15 &&
            activeApprovedMemories.some((m) => m.embedding && m.embedding.length > 0)));

      // Run routing probe & single timeout-bounded query embedding concurrently
      const [route, precomputedQueryEmbedding] = await Promise.all([
        resolveRoute({
          privacy,
          requestedModelId,
          clientOnline,
        }),
        needsEmbeddingLookup ? embedQueryFast(userQuery, 400) : Promise.resolve(undefined),
      ]);

      sendEvent({
        type: 'meta',
        modelUsed: route.modelLabel,
        agentUsed: activeAgent.id,
        provider: route.provider,
        isOfflineRoute: route.isOfflineRoute,
      });

      const allowCloudEmbedding = !route.isOfflineRoute && clientOnline;
      const [ragCitations, rankedMemories] = await Promise.all([
        retrieveRelevantChunks({
          query: userQuery,
          chunks: allChunks,
          allowCloudEmbedding,
          precomputedQueryEmbedding,
          topK: 5,
        }),
        rankRelevantMemories({
          query: userQuery,
          memories: allMemories,
          allowCloudEmbedding,
          precomputedQueryEmbedding,
          limit: 15,
        }),
      ]);

      if (ragCitations.length > 0) {
        sendEvent({ type: 'citations', citations: ragCitations });
      }

      logSafely('chat_routed', {
        agent: activeAgent.id,
        mode: personalityMode,
        provider: route.provider,
        ragHits: ragCitations.length,
      });

      const effectiveWebSearch =
        !route.isOfflineRoute && Boolean(useWebSearch) && privacy.allowWebSearch;

      const includeWorkspaceTools =
        personalityMode === 'developer' ||
        activeAgent.id === 'developer' ||
        /(workspace|file|folder|directory|mkdir|code|script|command|python|node|pytest|arduino|esp32|matlab)/i.test(
          userQuery
        );

      const workspaceFileNames = includeWorkspaceTools
        ? listWorkspaceFiles(userId, '.').map((f) =>
            f.isDirectory ? `${f.relativePath}/` : f.relativePath
          )
        : [];

      const systemPrompt = buildSakhiSystemPrompt({
        profile,
        personalityMode,
        activeAgent,
        privacy,
        memories: rankedMemories,
        tasks,
        documents,
        ragCitations,
        workspaceFileNames,
        activeModelLabel: route.modelLabel,
        isOfflineMode: route.isOfflineRoute,
        emergencyStopActive,
      });

      let fullText = '';
      const actions: ToolAction[] = [];
      let sources: GroundingSource[] = [];

      if (route.provider === 'ollama') {
        const ollamaMessages = [
          { role: 'system' as const, content: systemPrompt },
          ...messages.map((m) => {
            const imageAttachments = (m.attachments || [])
              .filter((a) => !a.isText && a.mimeType.startsWith('image/'))
              .map((a) => a.data);
            const textAttachments = (m.attachments || [])
              .filter((a) => a.isText)
              .map((a) => `Attached file "${a.name}":\n${a.data}`)
              .join('\n\n');
            const combined = [textAttachments, m.text].filter(Boolean).join('\n\n');
            return {
              role: m.role,
              content: combined || ' ',
              ...(imageAttachments.length > 0 ? { images: imageAttachments } : {}),
            };
          }),
        ];

        fullText = await streamOllamaChat({
          baseUrl: privacy.ollamaUrl,
          modelName: route.modelId,
          messages: ollamaMessages,
          signal: abortController.signal,
          onDelta: (delta) => sendEvent({ type: 'delta', text: delta }),
        });
      } else {
        fullText = await streamCloudChat({
          messages: messages.map((m) => ({
            role: m.role,
            text: m.text,
            attachments: m.attachments,
          })),
          systemInstruction: systemPrompt,
          thinkingDepth,
          useWebSearch: effectiveWebSearch,
          includeWorkspaceTools,
          privacy,
          emergencyStopActive,
          signal: abortController.signal,
          onDelta: (delta) => sendEvent({ type: 'delta', text: delta }),
          onAction: async (action) => {
            if (!action.requiresApproval) {
              try {
                action.executionResult = await executeToolActionServer(
                  userId,
                  action,
                  tasks,
                  'allowed'
                );
              } catch (e) {
                action.executionResult = e instanceof Error ? e.message : 'Failed';
              }
            }
            actions.push(action);
            sendEvent({ type: 'action', action });
          },
          onSources: (srcs) => {
            sources = srcs;
            sendEvent({ type: 'sources', sources: srcs });
          },
        });
      }

      if (privacy.storeHistoryLocally && conversationId && !abortController.signal.aborted) {
        const existing = listConversations(userId).find((c) => c.id === conversationId);
        const baseConv: Conversation = existing || {
          id: conversationId,
          title: userQuery.trim().slice(0, 42) || 'New Conversation',
          pinned: false,
          modelId: requestedModelId,
          personalityMode,
          messages: [],
          createdAt: messages[0]?.createdAt || Date.now(),
          updatedAt: Date.now(),
        };
        const assistantMsg: ChatMessage = {
          id: uid('msg'),
          role: 'assistant',
          text: fullText,
          actions: actions.length > 0 ? actions : undefined,
          sources: sources.length > 0 ? sources : undefined,
          citations: ragCitations.length > 0 ? ragCitations : undefined,
          agentUsed: activeAgent.id,
          modelUsed: route.modelLabel,
          createdAt: Date.now(),
        };
        upsertConversation(userId, { ...baseConv, updatedAt: Date.now() });
        saveMessagesForConversation(userId, conversationId, [...messages, assistantMsg]);
      }

      sendEvent({ type: 'done' });
      res.end();
    } catch (err) {
      if (!abortController.signal.aborted) {
        sendEvent({ type: 'error', message: formatErrorMessage(err) });
      }
      res.end();
    }
  });

  app.post('/api/summarize-title', async (req, res) => {
    try {
      const { userMessage, assistantMessage } = req.body as {
        userMessage: string;
        assistantMessage: string;
      };
      const title = await generateTitleWithCloud(userMessage, assistantMessage);
      res.json({ title: title || 'New Conversation' });
    } catch {
      res.json({ title: 'New Conversation' });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text } = req.body as { text?: string };
      const cleaned = typeof text === 'string' ? text.trim() : '';
      if (!cleaned) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      if (!isCloudConfigured()) {
        res.status(503).json({ error: 'Cloud TTS unavailable; using device voice fallback.' });
        return;
      }
      const audio = await synthesizeHudGirlVoice(cleaned);
      res.json(audio);
    } catch (err) {
      res.status(503).json({ error: formatErrorMessage(err) });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const httpServer = http.createServer(app);
  attachLiveVoiceWebSocket(httpServer);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: hmrDisabled ? false : { server: httpServer },
        watch: hmrDisabled ? null : {},
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    logSafely('server_started', { port: PORT });
  });
}

startServer();
