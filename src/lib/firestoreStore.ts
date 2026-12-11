import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  FieldValue,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AutonomousTask,
  Conversation,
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
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import { normalizeBroadcast } from './broadcast';

const VALID_MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'preferences',
  'projects',
  'conversations',
  'user_info',
  'ongoing_tasks',
  'frequent_commands',
  'dev_history',
];

const VALID_PERSONALITY_MODES: readonly PersonalityMode[] = [
  'normal',
  'professional',
  'developer',
  'research',
  'casual',
  'voice_assistant',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Timestamp || value instanceof FieldValue || value instanceof Date) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

function clampString(val: string | undefined, max: number, fallback = ''): string {
  const s = (val ?? '').trim() || fallback.trim();
  return s.slice(0, max);
}

export async function ensureUserAccountDoc(user: User): Promise<{ removed: boolean }> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = clampString(
    user.displayName || user.email?.split('@')[0] || 'Friend',
    120,
    'Friend'
  );
  const email = clampString(user.email || `${user.uid}@user.local`, 256, `${user.uid}@user.local`);
  const photoURL = user.photoURL ? clampString(user.photoURL, 1024) : undefined;

  let exists = false;
  let removed = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
    removed = Boolean(snap.data()?.removed);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(
        ref,
        stripUndefinedDeep({
          uid: user.uid,
          displayName,
          email,
          ...(photoURL ? { photoURL } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else if (!removed) {
    try {
      await updateDoc(
        ref,
        stripUndefinedDeep({
          displayName,
          email,
          ...(photoURL ? { photoURL } : {}),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return { removed };
}

export async function syncSettingToFirestore(
  userId: string,
  key: 'profile' | 'privacy' | 'voice' | 'theme',
  payload: Record<string, unknown>
): Promise<void> {
  const path = `users/${userId}/settings/${key}`;
  const ref = doc(db, 'users', userId, 'settings', key);
  const cleanPayload = stripUndefinedDeep(payload);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: userId,
        payload: cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        payload: cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

function sanitizeConversationForFirestore(conv: Conversation) {
  const trimmedMessages = (conv.messages || []).slice(-150).map((m) =>
    stripUndefinedDeep({
      ...m,
      text: (m.text || '').slice(0, 32000),
      attachments: m.attachments?.map((a) => ({
        id: a.id,
        name: a.name,
        mimeType: a.mimeType,
        isText: Boolean(a.isText),
        wordCount: a.wordCount,
        data: a.isText ? (a.data || '').slice(0, 4000) : '',
      })),
    })
  );

  const personalityMode: PersonalityMode = VALID_PERSONALITY_MODES.includes(conv.personalityMode)
    ? conv.personalityMode
    : 'normal';

  return {
    id: conv.id,
    title: clampString(conv.title, 200, 'New Conversation'),
    pinned: Boolean(conv.pinned),
    modelId: clampString(conv.modelId, 128, 'auto'),
    personalityMode,
    messages: trimmedMessages,
  };
}

export async function syncConversationToFirestore(
  userId: string,
  conv: Conversation
): Promise<void> {
  const path = `users/${userId}/conversations/${conv.id}`;
  const ref = doc(db, 'users', userId, 'conversations', conv.id);
  const clean = sanitizeConversationForFirestore(conv);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: userId,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        title: clean.title,
        pinned: clean.pinned,
        modelId: clean.modelId,
        personalityMode: clean.personalityMode,
        messages: clean.messages,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deleteConversationFromFirestore(
  userId: string,
  convId: string
): Promise<void> {
  const path = `users/${userId}/conversations/${convId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'conversations', convId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncMemoryToFirestore(
  userId: string,
  item: MemoryItem
): Promise<void> {
  const path = `users/${userId}/memories/${item.id}`;
  const ref = doc(db, 'users', userId, 'memories', item.id);
  const content = clampString(item.content, 4000, 'Memory');
  const category: MemoryCategory = VALID_MEMORY_CATEGORIES.includes(item.category)
    ? item.category
    : 'preferences';

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: userId,
        id: item.id,
        content,
        category,
        active: Boolean(item.active),
        approved: Boolean(item.approved),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        content,
        category,
        active: Boolean(item.active),
        approved: Boolean(item.approved),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deleteMemoryFromFirestore(
  userId: string,
  memId: string
): Promise<void> {
  const path = `users/${userId}/memories/${memId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'memories', memId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncTaskToFirestore(
  userId: string,
  task: TaskItem
): Promise<void> {
  const path = `users/${userId}/tasks/${task.id}`;
  const ref = doc(db, 'users', userId, 'tasks', task.id);
  const title = clampString(task.title, 500, 'Task');
  const dueLabel = task.dueLabel?.trim() ? clampString(task.dueLabel, 120) : undefined;
  const priority = task.priority === 'high' ? 'high' : 'normal';

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(
        ref,
        stripUndefinedDeep({
          ownerId: userId,
          id: task.id,
          title,
          ...(dueLabel ? { dueLabel } : {}),
          priority,
          completed: Boolean(task.completed),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(
        ref,
        stripUndefinedDeep({
          title,
          ...(dueLabel ? { dueLabel } : {}),
          priority,
          completed: Boolean(task.completed),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deleteTaskFromFirestore(
  userId: string,
  taskId: string
): Promise<void> {
  const path = `users/${userId}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'tasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncDocumentToFirestore(
  userId: string,
  docRecord: DocumentRecord
): Promise<void> {
  const path = `users/${userId}/documents/${docRecord.id}`;
  const ref = doc(db, 'users', userId, 'documents', docRecord.id);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(ref, {
        ownerId: userId,
        id: docRecord.id,
        name: clampString(docRecord.name, 260, 'document.txt'),
        mimeType: clampString(docRecord.mimeType, 128, 'text/plain'),
        sizeBytes: Math.max(0, Number(docRecord.sizeBytes) || 0),
        wordCount: Math.max(0, Number(docRecord.wordCount) || 0),
        chunkCount: Math.max(0, Number(docRecord.chunkCount) || 0),
        indexedWithEmbeddings: Boolean(docRecord.indexedWithEmbeddings),
        summary: clampString(docRecord.summary, 4000, ''),
        extractedText: (docRecord.extractedText || '').slice(0, 200000),
        includeInContext: Boolean(docRecord.includeInContext),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        chunkCount: Math.max(0, Number(docRecord.chunkCount) || 0),
        indexedWithEmbeddings: Boolean(docRecord.indexedWithEmbeddings),
        summary: clampString(docRecord.summary, 4000, ''),
        extractedText: (docRecord.extractedText || '').slice(0, 200000),
        includeInContext: Boolean(docRecord.includeInContext),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deleteDocumentFromFirestore(
  userId: string,
  docId: string
): Promise<void> {
  const path = `users/${userId}/documents/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'documents', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncAutonomousTaskToFirestore(
  userId: string,
  task: AutonomousTask
): Promise<void> {
  const path = `users/${userId}/autonomousTasks/${task.id}`;
  const ref = doc(db, 'users', userId, 'autonomousTasks', task.id);
  const steps = stripUndefinedDeep((task.steps || []).slice(0, 20));
  const summary = task.summary?.trim() ? clampString(task.summary, 2000) : undefined;

  let snapData: { status?: string } | undefined;
  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
    snapData = snap.data() as { status?: string } | undefined;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(
        ref,
        stripUndefinedDeep({
          ownerId: userId,
          id: task.id,
          goal: clampString(task.goal, 1000, 'Task'),
          agent: clampString(task.agent, 64, 'qurio'),
          status: task.status,
          steps,
          ...(summary ? { summary } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    const existingStatus = snapData?.status;
    if (existingStatus && ['completed', 'failed', 'cancelled'].includes(existingStatus)) {
      return;
    }
    try {
      await updateDoc(
        ref,
        stripUndefinedDeep({
          status: task.status,
          steps,
          ...(summary ? { summary } : {}),
          updatedAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function deleteAutonomousTaskFromFirestore(
  userId: string,
  taskId: string
): Promise<void> {
  const path = `users/${userId}/autonomousTasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'autonomousTasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncAuditEntryToFirestore(
  userId: string,
  entry: GuardianAuditEntry
): Promise<void> {
  const path = `users/${userId}/auditLog/${entry.id}`;
  const ref = doc(db, 'users', userId, 'auditLog', entry.id);

  let exists = false;
  try {
    const snap = await getDoc(ref);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!exists) {
    try {
      await setDoc(
        ref,
        stripUndefinedDeep({
          ownerId: userId,
          id: entry.id,
          actor: clampString(entry.actor, 64, 'ATHZ'),
          action: clampString(entry.action, 128, 'action'),
          target: clampString(entry.target, 500, 'workspace'),
          decision: entry.decision,
          ...(entry.detail?.trim() ? { detail: clampString(entry.detail, 1000) } : {}),
          createdAt: serverTimestamp(),
        })
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export interface UserFirestoreSnapshot {
  profile?: Partial<UserProfile>;
  privacy?: Partial<PrivacySettings>;
  voice?: Partial<VoiceSettings>;
  theme?: 'light' | 'dark';
  conversations: Conversation[];
  memories: MemoryItem[];
  tasks: TaskItem[];
  documents: DocumentRecord[];
  autonomousTasks: AutonomousTask[];
  auditLog: GuardianAuditEntry[];
}

export async function loadUserSnapshotFromFirestore(
  userId: string
): Promise<UserFirestoreSnapshot> {
  const result: UserFirestoreSnapshot = {
    conversations: [],
    memories: [],
    tasks: [],
    documents: [],
    autonomousTasks: [],
    auditLog: [],
  };

  const [settingsRes, convRes, memRes, taskRes, docRes, autoRes] = await Promise.allSettled([
    getDocs(query(collection(db, 'users', userId, 'settings'), where('ownerId', '==', userId))),
    getDocs(query(collection(db, 'users', userId, 'conversations'), where('ownerId', '==', userId))),
    getDocs(query(collection(db, 'users', userId, 'memories'), where('ownerId', '==', userId))),
    getDocs(query(collection(db, 'users', userId, 'tasks'), where('ownerId', '==', userId))),
    getDocs(query(collection(db, 'users', userId, 'documents'), where('ownerId', '==', userId))),
    getDocs(
      query(collection(db, 'users', userId, 'autonomousTasks'), where('ownerId', '==', userId))
    ),
  ]);

  if (settingsRes.status === 'fulfilled') {
    for (const d of settingsRes.value.docs) {
      const payload = d.data()?.payload as Record<string, unknown> | undefined;
      if (!payload) continue;
      if (d.id === 'profile') result.profile = payload as Partial<UserProfile>;
      if (d.id === 'privacy') result.privacy = payload as Partial<PrivacySettings>;
      if (d.id === 'voice') result.voice = payload as Partial<VoiceSettings>;
      if (d.id === 'theme' && (payload.mode === 'light' || payload.mode === 'dark')) {
        result.theme = payload.mode;
      }
    }
  } else {
    console.warn('Firestore settings snapshot skipped:', settingsRes.reason);
  }

  if (convRes.status === 'fulfilled') {
    result.conversations = convRes.value.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          title: data.title || 'New Conversation',
          pinned: Boolean(data.pinned),
          modelId: data.modelId || 'auto',
          personalityMode: data.personalityMode || 'normal',
          messages: Array.isArray(data.messages) ? data.messages : [],
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
        } as Conversation;
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  } else {
    console.warn('Firestore conversations snapshot skipped:', convRes.reason);
  }

  if (memRes.status === 'fulfilled') {
    result.memories = memRes.value.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          content: data.content,
          category: data.category,
          active: Boolean(data.active),
          approved: Boolean(data.approved),
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
        } as MemoryItem;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } else {
    console.warn('Firestore memories snapshot skipped:', memRes.reason);
  }

  if (taskRes.status === 'fulfilled') {
    result.tasks = taskRes.value.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          title: data.title,
          dueLabel: data.dueLabel,
          priority: data.priority || 'normal',
          completed: Boolean(data.completed),
          createdAt: toMillis(data.createdAt),
        } as TaskItem;
      })
      .sort((a, b) => Number(a.completed) - Number(b.completed) || b.createdAt - a.createdAt);
  } else {
    console.warn('Firestore tasks snapshot skipped:', taskRes.reason);
  }

  if (docRes.status === 'fulfilled') {
    result.documents = docRes.value.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          name: data.name,
          mimeType: data.mimeType,
          sizeBytes: Number(data.sizeBytes) || 0,
          wordCount: Number(data.wordCount) || 0,
          chunkCount: Number(data.chunkCount) || 0,
          indexedWithEmbeddings: Boolean(data.indexedWithEmbeddings),
          summary: data.summary || '',
          extractedText: data.extractedText || '',
          includeInContext: Boolean(data.includeInContext),
          createdAt: toMillis(data.createdAt),
        } as DocumentRecord;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  } else {
    console.warn('Firestore documents snapshot skipped:', docRes.reason);
  }

  if (autoRes.status === 'fulfilled') {
    result.autonomousTasks = autoRes.value.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          goal: data.goal,
          agent: data.agent,
          status: data.status,
          steps: Array.isArray(data.steps) ? data.steps : [],
          summary: data.summary,
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
        } as AutonomousTask;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } else {
    console.warn('Firestore autonomousTasks snapshot skipped:', autoRes.reason);
  }

  return result;
}

export interface FirestoreUserDirectoryItem {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  removed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export async function fetchAllUsersForMaker(): Promise<FirestoreUserDirectoryItem[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          uid: String(data.uid || d.id),
          displayName: String(data.displayName || 'Friend'),
          email: String(data.email || ''),
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          removed: Boolean(data.removed),
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
        } as FirestoreUserDirectoryItem;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function setUserRemovedInFirestore(
  targetUid: string,
  removed: boolean
): Promise<void> {
  const path = `users/${targetUid}`;
  const ref = doc(db, 'users', targetUid);
  try {
    await updateDoc(ref, {
      removed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setGlobalBroadcastInFirestore(
  payload: GlobalBroadcast
): Promise<void> {
  const path = 'appBroadcast/global';
  const ref = doc(db, 'appBroadcast', 'global');
  try {
    await setDoc(ref, {
      id: 'global',
      message: clampString(payload.message, 280, ''),
      active: Boolean(payload.active && payload.message.trim()),
      updatedBy: clampString(payload.updatedBy || 'Author', 120, 'Author'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeGlobalBroadcast(
  onUpdate: (broadcast: GlobalBroadcast) => void
): () => void {
  const path = 'appBroadcast/global';
  const ref = doc(db, 'appBroadcast', 'global');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate({ message: '', active: false, updatedAt: 0, expiresAt: 0 });
        return;
      }
      const data = snap.data();
      const message = typeof data.message === 'string' ? data.message : '';
      const resolvedUpdatedAt =
        data.updatedAt instanceof Timestamp
          ? data.updatedAt.toMillis()
          : typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt)
            ? data.updatedAt
            : snap.metadata.hasPendingWrites
              ? Date.now()
              : 0;
      onUpdate(
        normalizeBroadcast({
          message,
          active: Boolean(data.active && message.trim()),
          updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
          updatedAt: resolvedUpdatedAt,
        })
      );
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeUserRemovalStatus(
  userId: string,
  onRemoved: (removed: boolean) => void
): () => void {
  const ref = doc(db, 'users', userId);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onRemoved(Boolean(snap.data()?.removed));
      }
    },
    () => {
      // Ignore transient snapshot errors
    }
  );
}

export async function resetUserFirestoreData(userId: string): Promise<void> {
  const deletableCollections = [
    'conversations',
    'memories',
    'tasks',
    'documents',
    'autonomousTasks',
  ] as const;

  for (const colName of deletableCollections) {
    const path = `users/${userId}/${colName}`;
    try {
      const snap = await getDocs(
        query(collection(db, 'users', userId, colName), where('ownerId', '==', userId))
      );
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  for (const key of ['profile', 'privacy', 'voice', 'theme'] as const) {
    try {
      await deleteDoc(doc(db, 'users', userId, 'settings', key));
    } catch {
      // Ignore missing setting docs
    }
  }
}

export function subscribeUserAuditAndMemories(
  userId: string,
  callbacks: {
    onMemories: (items: MemoryItem[]) => void;
    onTasks: (items: TaskItem[]) => void;
  }
): () => void {
  const memPath = `users/${userId}/memories`;
  const taskPath = `users/${userId}/tasks`;

  const unsubMem: Unsubscribe = onSnapshot(
    query(collection(db, 'users', userId, 'memories'), where('ownerId', '==', userId)),
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: data.id || d.id,
            content: data.content,
            category: data.category,
            active: Boolean(data.active),
            approved: Boolean(data.approved),
            createdAt: toMillis(data.createdAt),
            updatedAt: toMillis(data.updatedAt),
          } as MemoryItem;
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      callbacks.onMemories(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, memPath);
    }
  );

  const unsubTasks: Unsubscribe = onSnapshot(
    query(collection(db, 'users', userId, 'tasks'), where('ownerId', '==', userId)),
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: data.id || d.id,
            title: data.title,
            dueLabel: data.dueLabel,
            priority: data.priority || 'normal',
            completed: Boolean(data.completed),
            createdAt: toMillis(data.createdAt),
          } as TaskItem;
        })
        .sort((a, b) => Number(a.completed) - Number(b.completed) || b.createdAt - a.createdAt);
      callbacks.onTasks(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, taskPath);
    }
  );

  return () => {
    unsubMem();
    unsubTasks();
  };
}
