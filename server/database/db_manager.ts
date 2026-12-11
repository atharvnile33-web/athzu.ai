import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AutonomousTask,
  ChatMessage,
  Conversation,
  DocumentChunk,
  DocumentRecord,
  GlobalBroadcast,
  GuardianAuditEntry,
  MemoryCategory,
  MemoryItem,
  PersonalityMode,
  PrivacySettings,
  TaskItem,
  UserProfile,
  VoiceSettings,
} from '../../src/types.ts';
import { normalizeBroadcast } from '../../src/lib/broadcast.ts';

const DB_PATH = path.resolve(process.cwd(), 'athz_sakhi.db');

export const DEFAULT_PROFILE: UserProfile = {
  name: '',
  role: '',
  preferredLanguage: 'English',
  personalityMode: 'normal',
  customInstructions: '',
  frontPageStyle: 'horizon',
};

export const DEFAULT_PRIVACY: PrivacySettings = {
  memoryEnabled: true,
  allowWebSearch: false,
  allowLocalModelRouting: true,
  askBeforeSensitiveTools: true,
  askBeforeWorkspaceCommands: true,
  storeHistoryLocally: true,
  ollamaUrl: 'http://127.0.0.1:11434',
  routingMode: 'auto',
  preferredModelId: 'auto',
};

export const DEFAULT_VOICE: VoiceSettings = {
  sttEnabled: true,
  ttsEnabled: true,
  autoSpeak: false,
  wakeWordEnabled: false,
  wakePhrase: 'hey sakhi',
  voiceName: '',
  rate: 1.0,
  pitch: 1.0,
};

let db: DatabaseSync | null = null;

function ensureColumn(
  conn: DatabaseSync,
  table: string,
  column: string,
  definition: string
): void {
  const cols = conn.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function getDb(): DatabaseSync {
  if (db) return db;
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      title TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      model_id TEXT NOT NULL DEFAULT 'auto',
      personality_mode TEXT NOT NULL DEFAULT 'normal',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      attachments_json TEXT,
      sources_json TEXT,
      citations_json TEXT,
      actions_json TEXT,
      agent_used TEXT,
      model_used TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      content TEXT NOT NULL,
      category TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      approved INTEGER NOT NULL DEFAULT 1,
      embedding_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      title TEXT NOT NULL,
      due_label TEXT,
      priority TEXT NOT NULL DEFAULT 'normal',
      completed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      word_count INTEGER NOT NULL,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      indexed_with_embeddings INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL,
      extracted_text TEXT NOT NULL,
      include_in_context INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      document_name TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      text TEXT NOT NULL,
      embedding_json TEXT,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS autonomous_tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      goal TEXT NOT NULL,
      agent TEXT NOT NULL,
      status TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      summary TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guardian_audit (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '__legacy_unassigned__',
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      decision TEXT NOT NULL,
      detail TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value_json TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE TABLE IF NOT EXISTS app_users (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      picture TEXT,
      first_seen_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 1,
      removed INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
  `);

  ensureColumn(db, 'conversations', 'personality_mode', "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn(db, 'conversations', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'messages', 'citations_json', 'TEXT');
  ensureColumn(db, 'messages', 'agent_used', 'TEXT');
  ensureColumn(db, 'messages', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'memories', 'embedding_json', 'TEXT');
  ensureColumn(db, 'memories', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'tasks', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'documents', 'chunk_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'documents', 'indexed_with_embeddings', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'documents', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'document_chunks', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'autonomous_tasks', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'guardian_audit', 'user_id', "TEXT NOT NULL DEFAULT '__legacy_unassigned__'");
  ensureColumn(db, 'app_users', 'removed', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chunks_user ON document_chunks(user_id, document_id);
    CREATE INDEX IF NOT EXISTS idx_auto_user ON autonomous_tasks(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_user ON guardian_audit(user_id, created_at DESC);
  `);

  return db;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getSetting<T>(userId: string, key: string, fallback: T): T {
  const conn = getDb();
  const row = conn
    .prepare('SELECT value_json FROM user_settings WHERE user_id = ? AND key = ?')
    .get(userId, key) as { value_json?: string } | undefined;
  if (!row?.value_json) return fallback;
  return { ...fallback, ...safeJsonParse<Partial<T>>(row.value_json, {}) };
}

export function setSetting<T>(userId: string, key: string, value: T): void {
  const conn = getDb();
  conn
    .prepare(
      'INSERT INTO user_settings (user_id, key, value_json) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json'
    )
    .run(userId, key, JSON.stringify(value));
}

export function listConversations(userId: string): Conversation[] {
  const conn = getDb();
  const convRows = conn
    .prepare(
      'SELECT id, title, pinned, model_id, personality_mode, created_at, updated_at FROM conversations WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    pinned: number;
    model_id: string;
    personality_mode: PersonalityMode | null;
    created_at: number;
    updated_at: number;
  }>;

  const msgStmt = conn.prepare(
    'SELECT id, role, text, attachments_json, sources_json, citations_json, actions_json, agent_used, model_used, error, created_at FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC'
  );

  return convRows.map((c) => {
    const msgRows = msgStmt.all(c.id, userId) as Array<{
      id: string;
      role: 'user' | 'assistant';
      text: string;
      attachments_json: string | null;
      sources_json: string | null;
      citations_json: string | null;
      actions_json: string | null;
      agent_used: string | null;
      model_used: string | null;
      error: string | null;
      created_at: number;
    }>;

    const messages: ChatMessage[] = msgRows.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      attachments: safeJsonParse(m.attachments_json, undefined),
      sources: safeJsonParse(m.sources_json, undefined),
      citations: safeJsonParse(m.citations_json, undefined),
      actions: safeJsonParse(m.actions_json, undefined),
      agentUsed: (m.agent_used as ChatMessage['agentUsed']) || undefined,
      modelUsed: m.model_used || undefined,
      error: m.error || undefined,
      createdAt: m.created_at,
    }));

    return {
      id: c.id,
      title: c.title,
      pinned: Boolean(c.pinned),
      modelId: c.model_id,
      personalityMode: c.personality_mode || 'normal',
      messages,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    };
  });
}

export function upsertConversation(userId: string, conv: Conversation): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM conversations WHERE id = ?')
    .get(conv.id) as { user_id: string } | undefined;
  if (ownerRow && ownerRow.user_id !== userId) {
    throw new Error('Unauthorized conversation access.');
  }

  conn
    .prepare(
      `INSERT INTO conversations (id, user_id, title, pinned, model_id, personality_mode, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         pinned = excluded.pinned,
         model_id = excluded.model_id,
         personality_mode = excluded.personality_mode,
         updated_at = excluded.updated_at`
    )
    .run(
      conv.id,
      userId,
      conv.title,
      conv.pinned ? 1 : 0,
      conv.modelId || 'auto',
      conv.personalityMode || 'normal',
      conv.createdAt,
      conv.updatedAt
    );
}

export function saveMessagesForConversation(
  userId: string,
  conversationId: string,
  messages: ChatMessage[]
): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM conversations WHERE id = ?')
    .get(conversationId) as { user_id: string } | undefined;
  if (!ownerRow || ownerRow.user_id !== userId) {
    throw new Error('Unauthorized conversation write.');
  }

  conn
    .prepare('DELETE FROM messages WHERE conversation_id = ? AND user_id = ?')
    .run(conversationId, userId);
  const insert = conn.prepare(
    `INSERT INTO messages (id, conversation_id, user_id, role, text, attachments_json, sources_json, citations_json, actions_json, agent_used, model_used, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const m of messages) {
    insert.run(
      m.id,
      conversationId,
      userId,
      m.role,
      m.text,
      m.attachments ? JSON.stringify(m.attachments) : null,
      m.sources ? JSON.stringify(m.sources) : null,
      m.citations ? JSON.stringify(m.citations) : null,
      m.actions ? JSON.stringify(m.actions) : null,
      m.agentUsed || null,
      m.modelUsed || null,
      m.error || null,
      m.createdAt
    );
  }
}

export function deleteConversationById(userId: string, id: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(id, userId);
}

const LEGACY_CATEGORY_MAP: Record<string, MemoryCategory> = {
  user_preferences: 'preferences',
  frequent_info: 'user_info',
  projects: 'projects',
  conversation_context: 'conversations',
  personalization: 'preferences',
};

export function normalizeMemoryCategory(raw: string): MemoryCategory {
  if (raw in LEGACY_CATEGORY_MAP) return LEGACY_CATEGORY_MAP[raw];
  const valid: MemoryCategory[] = [
    'preferences',
    'projects',
    'conversations',
    'user_info',
    'ongoing_tasks',
    'frequent_commands',
    'dev_history',
  ];
  return valid.includes(raw as MemoryCategory) ? (raw as MemoryCategory) : 'preferences';
}

export function listMemories(userId: string): MemoryItem[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      'SELECT id, content, category, active, approved, embedding_json, created_at, updated_at FROM memories WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    content: string;
    category: string;
    active: number;
    approved: number;
    embedding_json: string | null;
    created_at: number;
    updated_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    content: r.content,
    category: normalizeMemoryCategory(r.category),
    active: Boolean(r.active),
    approved: Boolean(r.approved),
    embedding: safeJsonParse<number[] | undefined>(r.embedding_json, undefined),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function upsertMemory(userId: string, item: MemoryItem): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM memories WHERE id = ?')
    .get(item.id) as { user_id: string } | undefined;
  if (ownerRow && ownerRow.user_id !== userId) {
    throw new Error('Unauthorized memory access.');
  }

  conn
    .prepare(
      `INSERT INTO memories (id, user_id, content, category, active, approved, embedding_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         content = excluded.content,
         category = excluded.category,
         active = excluded.active,
         approved = excluded.approved,
         embedding_json = COALESCE(excluded.embedding_json, memories.embedding_json),
         updated_at = excluded.updated_at`
    )
    .run(
      item.id,
      userId,
      item.content,
      normalizeMemoryCategory(item.category),
      item.active ? 1 : 0,
      item.approved ? 1 : 0,
      item.embedding ? JSON.stringify(item.embedding) : null,
      item.createdAt,
      item.updatedAt
    );
}

export function deleteMemoryById(userId: string, id: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, userId);
}

export function listTasks(userId: string): TaskItem[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      'SELECT id, title, due_label, priority, completed, created_at FROM tasks WHERE user_id = ? ORDER BY completed ASC, created_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    due_label: string | null;
    priority: 'normal' | 'high';
    completed: number;
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    dueLabel: r.due_label || undefined,
    priority: r.priority,
    completed: Boolean(r.completed),
    createdAt: r.created_at,
  }));
}

export function upsertTask(userId: string, task: TaskItem): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM tasks WHERE id = ?')
    .get(task.id) as { user_id: string } | undefined;
  if (ownerRow && ownerRow.user_id !== userId) {
    throw new Error('Unauthorized task access.');
  }

  conn
    .prepare(
      `INSERT INTO tasks (id, user_id, title, due_label, priority, completed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         due_label = excluded.due_label,
         priority = excluded.priority,
         completed = excluded.completed`
    )
    .run(
      task.id,
      userId,
      task.title,
      task.dueLabel || null,
      task.priority,
      task.completed ? 1 : 0,
      task.createdAt
    );
}

export function deleteTaskById(userId: string, id: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(id, userId);
}

export function listDocuments(userId: string): DocumentRecord[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      'SELECT id, name, mime_type, size_bytes, word_count, chunk_count, indexed_with_embeddings, summary, extracted_text, include_in_context, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    word_count: number;
    chunk_count: number;
    indexed_with_embeddings: number;
    summary: string;
    extracted_text: string;
    include_in_context: number;
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    wordCount: r.word_count,
    chunkCount: r.chunk_count,
    indexedWithEmbeddings: Boolean(r.indexed_with_embeddings),
    summary: r.summary,
    extractedText: r.extracted_text,
    includeInContext: Boolean(r.include_in_context),
    createdAt: r.created_at,
  }));
}

export function upsertDocument(userId: string, doc: DocumentRecord): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM documents WHERE id = ?')
    .get(doc.id) as { user_id: string } | undefined;
  if (ownerRow && ownerRow.user_id !== userId) {
    throw new Error('Unauthorized document access.');
  }

  conn
    .prepare(
      `INSERT INTO documents (id, user_id, name, mime_type, size_bytes, word_count, chunk_count, indexed_with_embeddings, summary, extracted_text, include_in_context, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         chunk_count = excluded.chunk_count,
         indexed_with_embeddings = excluded.indexed_with_embeddings,
         summary = excluded.summary,
         extracted_text = excluded.extracted_text,
         include_in_context = excluded.include_in_context`
    )
    .run(
      doc.id,
      userId,
      doc.name,
      doc.mimeType,
      doc.sizeBytes,
      doc.wordCount,
      doc.chunkCount,
      doc.indexedWithEmbeddings ? 1 : 0,
      doc.summary,
      doc.extractedText,
      doc.includeInContext ? 1 : 0,
      doc.createdAt
    );
}

export function deleteDocumentById(userId: string, id: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM documents WHERE id = ? AND user_id = ?').run(id, userId);
}

export function replaceDocumentChunks(
  userId: string,
  documentId: string,
  chunks: DocumentChunk[]
): void {
  const conn = getDb();
  conn
    .prepare('DELETE FROM document_chunks WHERE document_id = ? AND user_id = ?')
    .run(documentId, userId);
  const insert = conn.prepare(
    `INSERT INTO document_chunks (id, document_id, user_id, document_name, chunk_index, text, embedding_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const ch of chunks) {
    insert.run(
      ch.id,
      ch.documentId,
      userId,
      ch.documentName,
      ch.chunkIndex,
      ch.text,
      ch.embedding ? JSON.stringify(ch.embedding) : null
    );
  }
}

export function listActiveDocumentChunks(userId: string): DocumentChunk[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT dc.id, dc.document_id, dc.document_name, dc.chunk_index, dc.text, dc.embedding_json
       FROM document_chunks dc
       INNER JOIN documents d ON d.id = dc.document_id
       WHERE d.user_id = ? AND dc.user_id = ? AND d.include_in_context = 1
       ORDER BY dc.document_id, dc.chunk_index ASC`
    )
    .all(userId, userId) as Array<{
    id: string;
    document_id: string;
    document_name: string;
    chunk_index: number;
    text: string;
    embedding_json: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    documentId: r.document_id,
    documentName: r.document_name,
    chunkIndex: r.chunk_index,
    text: r.text,
    embedding: safeJsonParse<number[] | undefined>(r.embedding_json, undefined),
  }));
}

export function listAutonomousTasks(userId: string): AutonomousTask[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      'SELECT id, goal, agent, status, steps_json, summary, created_at, updated_at FROM autonomous_tasks WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    goal: string;
    agent: AutonomousTask['agent'];
    status: AutonomousTask['status'];
    steps_json: string;
    summary: string | null;
    created_at: number;
    updated_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    goal: r.goal,
    agent: r.agent,
    status: r.status,
    steps: safeJsonParse(r.steps_json, []),
    summary: r.summary || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function upsertAutonomousTask(userId: string, task: AutonomousTask): void {
  const conn = getDb();
  const ownerRow = conn
    .prepare('SELECT user_id FROM autonomous_tasks WHERE id = ?')
    .get(task.id) as { user_id: string } | undefined;
  if (ownerRow && ownerRow.user_id !== userId) {
    throw new Error('Unauthorized autonomous task access.');
  }

  conn
    .prepare(
      `INSERT INTO autonomous_tasks (id, user_id, goal, agent, status, steps_json, summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         steps_json = excluded.steps_json,
         summary = excluded.summary,
         updated_at = excluded.updated_at`
    )
    .run(
      task.id,
      userId,
      task.goal,
      task.agent,
      task.status,
      JSON.stringify(task.steps),
      task.summary || null,
      task.createdAt,
      task.updatedAt
    );
}

export function deleteAutonomousTaskById(userId: string, id: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM autonomous_tasks WHERE id = ? AND user_id = ?').run(id, userId);
}

export function listGuardianAudit(userId: string, limit = 80): GuardianAuditEntry[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      'SELECT id, actor, action, target, decision, detail, created_at FROM guardian_audit WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(userId, limit) as Array<{
    id: string;
    actor: string;
    action: string;
    target: string;
    decision: GuardianAuditEntry['decision'];
    detail: string | null;
    created_at: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    actor: r.actor,
    action: r.action,
    target: r.target,
    decision: r.decision,
    detail: r.detail || undefined,
    createdAt: r.created_at,
  }));
}

export function appendGuardianAudit(userId: string, entry: GuardianAuditEntry): void {
  const conn = getDb();
  conn
    .prepare(
      `INSERT INTO guardian_audit (id, user_id, actor, action, target, decision, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.id,
      userId,
      entry.actor,
      entry.action,
      entry.target,
      entry.decision,
      entry.detail || null,
      entry.createdAt
    );
}

export function clearAllWorkspaceData(userId: string): void {
  const conn = getDb();
  conn.prepare('DELETE FROM messages WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM conversations WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM memories WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM tasks WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM document_chunks WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM documents WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM autonomous_tasks WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM guardian_audit WHERE user_id = ?').run(userId);
  conn.prepare('DELETE FROM user_settings WHERE user_id = ?').run(userId);
}

export interface RegisteredAppUserRecord {
  uid: string;
  email: string;
  name: string;
  picture?: string;
  firstSeenAt: number;
  lastSeenAt: number;
  requestCount: number;
  conversationCount: number;
  memoryCount: number;
  taskCount: number;
  documentCount: number;
  removed: boolean;
}

export function upsertAppUserRegistry(user: {
  uid: string;
  email: string;
  name: string;
  picture?: string;
}): void {
  const conn = getDb();
  const now = Date.now();
  conn
    .prepare(
      `INSERT INTO app_users (uid, email, name, picture, first_seen_at, last_seen_at, request_count, removed)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0)
       ON CONFLICT(uid) DO UPDATE SET
         email = CASE WHEN excluded.email <> '' THEN excluded.email ELSE app_users.email END,
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE app_users.name END,
         picture = COALESCE(excluded.picture, app_users.picture),
         last_seen_at = excluded.last_seen_at,
         request_count = app_users.request_count + 1`
    )
    .run(user.uid, user.email || '', user.name || 'Friend', user.picture || null, now, now);
}

export function isAppUserRemoved(uid: string): boolean {
  const conn = getDb();
  const row = conn
    .prepare('SELECT removed FROM app_users WHERE uid = ?')
    .get(uid) as { removed?: number } | undefined;
  return Boolean(row?.removed);
}

export function setAppUserRemoved(uid: string, removed: boolean): void {
  const conn = getDb();
  const existing = conn.prepare('SELECT uid FROM app_users WHERE uid = ?').get(uid) as
    | { uid?: string }
    | undefined;
  const now = Date.now();
  if (existing?.uid) {
    conn
      .prepare('UPDATE app_users SET removed = ? WHERE uid = ?')
      .run(removed ? 1 : 0, uid);
  } else {
    conn
      .prepare(
        `INSERT INTO app_users (uid, email, name, picture, first_seen_at, last_seen_at, request_count, removed)
         VALUES (?, '', 'Removed User', NULL, ?, ?, 0, ?)`
      )
      .run(uid, now, now, removed ? 1 : 0);
  }
}

export function listRegisteredAppUsers(): RegisteredAppUserRecord[] {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT
         u.uid,
         u.email,
         u.name,
         u.picture,
         u.first_seen_at,
         u.last_seen_at,
         u.request_count,
         COALESCE(u.removed, 0) AS removed,
         (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.uid) AS conversation_count,
         (SELECT COUNT(*) FROM memories m WHERE m.user_id = u.uid) AS memory_count,
         (SELECT COUNT(*) FROM tasks t WHERE t.user_id = u.uid) AS task_count,
         (SELECT COUNT(*) FROM documents d WHERE d.user_id = u.uid) AS document_count
       FROM app_users u
       ORDER BY u.last_seen_at DESC`
    )
    .all() as Array<{
    uid: string;
    email: string;
    name: string;
    picture: string | null;
    first_seen_at: number;
    last_seen_at: number;
    request_count: number;
    removed: number;
    conversation_count: number;
    memory_count: number;
    task_count: number;
    document_count: number;
  }>;

  return rows.map((r) => ({
    uid: r.uid,
    email: r.email,
    name: r.name,
    picture: r.picture || undefined,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    requestCount: Number(r.request_count) || 0,
    conversationCount: Number(r.conversation_count) || 0,
    memoryCount: Number(r.memory_count) || 0,
    taskCount: Number(r.task_count) || 0,
    documentCount: Number(r.document_count) || 0,
    removed: Boolean(r.removed),
  }));
}

export function getGlobalBroadcast(): GlobalBroadcast {
  const conn = getDb();
  const row = conn
    .prepare("SELECT value_json FROM app_meta WHERE key = 'global_broadcast'")
    .get() as { value_json?: string } | undefined;
  if (!row?.value_json) {
    return { message: '', active: false, updatedAt: 0, expiresAt: 0 };
  }
  const parsed = safeJsonParse<Partial<GlobalBroadcast>>(row.value_json, {});
  const normalized = normalizeBroadcast(parsed);
  if (parsed.active && !normalized.active) {
    setGlobalBroadcast(normalized);
  }
  return normalized;
}

export function setGlobalBroadcast(payload: GlobalBroadcast): void {
  const normalized = normalizeBroadcast(payload);
  const conn = getDb();
  conn
    .prepare(
      "INSERT INTO app_meta (key, value_json) VALUES ('global_broadcast', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json"
    )
    .run(JSON.stringify(normalized));
}
