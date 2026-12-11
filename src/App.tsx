/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Megaphone, Menu, Settings, ShieldAlert } from 'lucide-react';
import { AthzHud } from './components/AthzHud';
import { AthzuMakerApp } from './components/AthzuMakerApp';
import { AuthGate } from './components/AuthGate';
import { AuthorConsoleView } from './components/AuthorConsoleView';
import { ChatView } from './components/ChatView';
import { DeveloperView } from './components/DeveloperView';
import { KnowledgeView } from './components/KnowledgeView';
import { MemoryView } from './components/MemoryView';
import { MonitorView } from './components/MonitorView';
import { ProfileView } from './components/ProfileView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { TasksView } from './components/TasksView';
import { VoiceView } from './components/VoiceView';
import { uid } from './hooks/usePersistentState';
import {
  auth,
  authFetch,
  clearAuthorSession,
  getStoredSessionRole,
  hasSelectedSessionRole,
  isMakerUser,
  setAuthorSession,
  signOutAccount,
} from './lib/firebase';
import {
  deleteAutonomousTaskFromFirestore,
  deleteConversationFromFirestore,
  deleteDocumentFromFirestore,
  deleteMemoryFromFirestore,
  deleteTaskFromFirestore,
  ensureUserAccountDoc,
  loadUserSnapshotFromFirestore,
  resetUserFirestoreData,
  subscribeGlobalBroadcast,
  subscribeUserAuditAndMemories,
  subscribeUserRemovalStatus,
  syncAutonomousTaskToFirestore,
  syncConversationToFirestore,
  syncDocumentToFirestore,
  syncMemoryToFirestore,
  syncSettingToFirestore,
  syncTaskToFirestore,
} from './lib/firestoreStore';
import { getBroadcastExpiresAt, normalizeBroadcast } from './lib/broadcast';
import type {
  AgentId,
  AutonomousTask,
  ChatAttachment,
  ChatMessage,
  Conversation,
  DocumentRecord,
  FrontPageStyle,
  GlobalBroadcast,
  GroundingSource,
  GuardianAuditEntry,
  InterfaceMode,
  MemoryCategory,
  MemoryItem,
  PersonalityMode,
  PrivacySettings,
  RagCitation,
  SystemStatus,
  SystemTelemetry,
  TaskItem,
  ThinkingDepth,
  ToolAction,
  UserProfile,
  VoiceSettings,
  WorkspaceView,
} from './types';

const DEFAULT_PROFILE: UserProfile = {
  name: '',
  role: '',
  preferredLanguage: 'English',
  personalityMode: 'normal',
  customInstructions: '',
  frontPageStyle: 'horizon',
};

const DEFAULT_PRIVACY: PrivacySettings = {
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

const DEFAULT_VOICE: VoiceSettings = {
  sttEnabled: true,
  ttsEnabled: true,
  autoSpeak: false,
  wakeWordEnabled: false,
  wakePhrase: 'hey sakhi',
  voiceName: '',
  rate: 1.0,
  pitch: 1.0,
};

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
      }) => void)
    | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function createEmptyConversation(personalityMode: PersonalityMode = 'normal'): Conversation {
  const now = Date.now();
  return {
    id: uid('conv'),
    title: 'New Conversation',
    pinned: false,
    modelId: 'auto',
    personalityMode,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;
  const [sessionRoleSelected, setSessionRoleSelected] = useState<boolean>(() =>
    hasSelectedSessionRole()
  );
  const [loaded, setLoaded] = useState(false);
  const [isAuthorMode, setIsAuthorMode] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [globalBroadcast, setGlobalBroadcast] = useState<GlobalBroadcast>({
    message: '',
    active: false,
    updatedAt: 0,
    expiresAt: 0,
  });
  const [broadcastClock, setBroadcastClock] = useState(() => Date.now());
  const liveBroadcast = useMemo(
    () => normalizeBroadcast(globalBroadcast, broadcastClock),
    [globalBroadcast, broadcastClock]
  );
  const [makerRoute, setMakerRoute] = useState<boolean>(
    typeof window !== 'undefined' && window.location.pathname.startsWith('/maker')
  );

  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [privacy, setPrivacy] = useState<PrivacySettings>(DEFAULT_PRIVACY);
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(DEFAULT_VOICE);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [interfaceMode, setInterfaceMode] = useState<InterfaceMode>('desktop');

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [autonomousTasks, setAutonomousTasks] = useState<AutonomousTask[]>([]);
  const [auditLog, setAuditLog] = useState<GuardianAuditEntry[]>([]);
  const [emergencyStopActive, setEmergencyStopActive] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([
    createEmptyConversation('normal'),
  ]);
  const [activeConversationId, setActiveConversationId] = useState<string>('');

  const [activeView, setActiveView] = useState<WorkspaceView>('chat');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [thinkingDepth, setThinkingDepth] = useState<ThinkingDepth>('low');
  const [selectedModelId, setSelectedModelId] = useState<string>('auto');
  const [selectedAgent, setSelectedAgent] = useState<AgentId>('auto');
  const [personalityMode, setPersonalityMode] = useState<PersonalityMode>('normal');

  const [wakeWordListening, setWakeWordListening] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [cpuTrace, setCpuTrace] = useState<number[]>([]);

  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [systemStatus, setSystemStatus] = useState<SystemStatus>({
    online: true,
    ollamaReachable: false,
    ollamaUrl: DEFAULT_PRIVACY.ollamaUrl,
    cloudConfigured: false,
    emergencyStopActive: false,
    models: [],
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const wakeWindowUntilRef = useRef<number>(0);
  const hudAudioRef = useRef<HTMLAudioElement | null>(null);
  const hudAudioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  const frontPageStyle: FrontPageStyle = profile.frontPageStyle || 'horizon';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    const onPopState = () => {
      setMakerRoute(window.location.pathname.startsWith('/maker'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openAthzuApp = useCallback(() => {
    window.history.pushState({}, '', '/');
    setMakerRoute(false);
  }, []);

  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Track authenticated Firebase user
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthReady(true);
      if (!user) {
        setSessionRoleSelected(false);
        setLoaded(false);
        setIsAuthorMode(false);
        setProfile(DEFAULT_PROFILE);
        setPrivacy(DEFAULT_PRIVACY);
        setVoiceSettings(DEFAULT_VOICE);
        setMemories([]);
        setTasks([]);
        setDocuments([]);
        setAutonomousTasks([]);
        setAuditLog([]);
        const fresh = createEmptyConversation('normal');
        setConversations([fresh]);
        setActiveConversationId(fresh.id);
        setActiveView('chat');
        setInterfaceMode('desktop');
      } else {
        setSessionRoleSelected(hasSelectedSessionRole());
        setAuthNotice(null);
      }
    });
    return () => unsub();
  }, []);

  const persistSetting = useCallback(
    (key: 'profile' | 'privacy' | 'voice' | 'theme', val: Record<string, unknown>) => {
      const userId = auth.currentUser?.uid;
      if (userId) {
        syncSettingToFirestore(userId, key, val).catch(() => {});
      }
      authFetch(`/api/settings/${key}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(val),
      }).catch(() => {});
    },
    []
  );

  const persistConversation = useCallback(
    (conv: Conversation) => {
      if (!privacy.storeHistoryLocally) return;
      const userId = auth.currentUser?.uid;
      if (userId) {
        syncConversationToFirestore(userId, conv).catch(() => {});
      }
      authFetch(`/api/conversations/${conv.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(conv),
      }).catch(() => {});
    },
    [privacy.storeHistoryLocally]
  );

  const handleChangeFrontPageStyle = (style: FrontPageStyle) => {
    const next = { ...profile, frontPageStyle: style };
    setProfile(next);
    persistSetting('profile', next as unknown as Record<string, unknown>);
  };

  const refreshSystemStatus = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const res = await authFetch(
        `/api/status?online=${browserOnline ? 'true' : 'false'}&refresh=1`
      );
      if (res.ok) {
        const data = (await res.json()) as SystemStatus;
        setSystemStatus(data);
        setEmergencyStopActive(Boolean(data.emergencyStopActive));
      }
    } catch {
      setSystemStatus((prev) => ({ ...prev, online: browserOnline }));
    }
  }, [browserOnline]);

  const refreshGuardianAudit = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const res = await authFetch('/api/guardian/audit');
      if (res.ok) {
        const data = (await res.json()) as {
          auditLog: GuardianAuditEntry[];
          emergencyStopActive: boolean;
        };
        setAuditLog(data.auditLog || []);
        setEmergencyStopActive(Boolean(data.emergencyStopActive));
      }
    } catch {
      // Ignore refresh failure
    }
  }, []);

  const refreshMemoriesAndTasks = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const res = await authFetch('/api/bootstrap');
      if (res.ok) {
        const data = (await res.json()) as {
          memories: MemoryItem[];
          tasks: TaskItem[];
          auditLog: GuardianAuditEntry[];
        };
        const userId = auth.currentUser.uid;
        if (data.memories) {
          setMemories(data.memories);
          for (const m of data.memories) {
            syncMemoryToFirestore(userId, m).catch(() => {});
          }
        }
        if (data.tasks) {
          setTasks(data.tasks);
          for (const t of data.tasks) {
            syncTaskToFirestore(userId, t).catch(() => {});
          }
        }
        setAuditLog(data.auditLog || []);
      }
    } catch {
      // Ignore refresh failure
    }
  }, []);

  // Hydrate authenticated user's isolated data from Firestore + Backend
  const currentUserUid = currentUser?.uid ?? null;
  useEffect(() => {
    const activeUser = currentUserRef.current;
    if (!authReady || !activeUser || !currentUserUid || !sessionRoleSelected) return;
    let active = true;
    let abortedEarly = false;
    let unsubscribeCollections: (() => void) | undefined;
    let unsubscribeBroadcast: (() => void) | undefined;
    let unsubscribeRemoval: (() => void) | undefined;
    const safetyTimer = setTimeout(() => {
      if (active && !abortedEarly) {
        setLoaded(true);
      }
    }, 7000);

    (async () => {
      try {
        const storedRole = getStoredSessionRole();
        if (storedRole === 'author') {
          const verifyRes = await withTimeout(
            authFetch('/api/author/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            }).catch(() => null),
            5000,
            null
          );
          const verifyPayload = verifyRes
            ? ((await verifyRes.json().catch(() => ({}))) as { authorToken?: string })
            : {};
          if (!verifyRes || !verifyRes.ok || !verifyPayload.authorToken) {
            abortedEarly = true;
            if (active) {
              setAuthNotice('Author session expired or verification required. Enter Author passcode or continue as a User.');
              clearAuthorSession();
              setIsAuthorMode(false);
              setLoaded(false);
              setSessionRoleSelected(false);
            }
            return;
          }
          setAuthorSession('author', verifyPayload.authorToken);
          if (active) setIsAuthorMode(true);
        } else if (active) {
          setIsAuthorMode(false);
        }

        const [acctStatus, fsSnap, apiRes] = await Promise.all([
          withTimeout(
            ensureUserAccountDoc(activeUser).catch(() => ({ removed: false })),
            4500,
            { removed: false }
          ),
          withTimeout(
            loadUserSnapshotFromFirestore(activeUser.uid).catch(() => null),
            5000,
            null
          ),
          withTimeout(authFetch('/api/bootstrap').catch(() => null), 5500, null),
        ]);

        if (!active) return;

        if (acctStatus.removed && !isMakerUser(activeUser) && storedRole !== 'author') {
          abortedEarly = true;
          setAuthNotice('Your access to Athzu has been removed by the Author.');
          setLoaded(false);
          setSessionRoleSelected(false);
          await signOutAccount();
          return;
        }

        if (apiRes && apiRes.status === 403) {
          const errPayload = (await apiRes.json().catch(() => ({}))) as { code?: string };
          if (errPayload.code === 'USER_REMOVED') {
            abortedEarly = true;
            setAuthNotice('Your access to Athzu has been removed by the Author.');
            setLoaded(false);
            setSessionRoleSelected(false);
            await signOutAccount();
            return;
          }
        }

        const apiData =
          apiRes && apiRes.ok
            ? ((await apiRes.json()) as {
                profile: UserProfile;
                privacy: PrivacySettings;
                voice: VoiceSettings;
                theme: 'light' | 'dark';
                conversations: Conversation[];
                memories: MemoryItem[];
                tasks: TaskItem[];
                documents: DocumentRecord[];
                autonomousTasks: AutonomousTask[];
                auditLog: GuardianAuditEntry[];
                emergencyStopActive: boolean;
                broadcast?: GlobalBroadcast;
                cloudConfigured?: boolean;
              })
            : null;

        if (apiData?.broadcast) {
          const next = normalizeBroadcast(apiData.broadcast);
          setGlobalBroadcast((prev) => (next.updatedAt >= prev.updatedAt ? next : prev));
        }

        const googleFirstName = activeUser.displayName?.trim().split(/\s+/)[0] || '';
        const mergedProfile: UserProfile = {
          ...DEFAULT_PROFILE,
          ...(apiData?.profile || {}),
          ...(fsSnap?.profile || {}),
          name:
            fsSnap?.profile?.name ||
            apiData?.profile?.name ||
            googleFirstName,
        };
        const mergedPrivacy: PrivacySettings = {
          ...DEFAULT_PRIVACY,
          ...(apiData?.privacy || {}),
          ...(fsSnap?.privacy || {}),
        };
        const mergedVoice: VoiceSettings = {
          ...DEFAULT_VOICE,
          ...(apiData?.voice || {}),
          ...(fsSnap?.voice || {}),
        };
        const mergedTheme = fsSnap?.theme || apiData?.theme || 'dark';

        setProfile(mergedProfile);
        setPersonalityMode(mergedProfile.personalityMode || 'normal');
        setPrivacy(mergedPrivacy);
        if (mergedPrivacy.preferredModelId) {
          setSelectedModelId(mergedPrivacy.preferredModelId);
        }
        setVoiceSettings(mergedVoice);
        setTheme(mergedTheme);

        const mergedMemories =
          fsSnap && fsSnap.memories.length > 0 ? fsSnap.memories : apiData?.memories || [];
        const mergedTasks =
          fsSnap && fsSnap.tasks.length > 0 ? fsSnap.tasks : apiData?.tasks || [];
        const mergedDocs =
          fsSnap && fsSnap.documents.length > 0 ? fsSnap.documents : apiData?.documents || [];
        const mergedAuto =
          fsSnap && fsSnap.autonomousTasks.length > 0
            ? fsSnap.autonomousTasks
            : apiData?.autonomousTasks || [];
        const mergedConversations =
          fsSnap && fsSnap.conversations.length > 0
            ? fsSnap.conversations
            : apiData?.conversations || [];

        // Rehydrate ephemeral server SQLite with Firestore data (critical across container restarts)
        if (fsSnap) {
          authFetch('/api/workspace/hydrate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              profile: mergedProfile,
              privacy: mergedPrivacy,
              voice: mergedVoice,
              theme: mergedTheme,
              memories: fsSnap.memories,
              tasks: fsSnap.tasks,
              documents: fsSnap.documents,
              autonomousTasks: fsSnap.autonomousTasks,
              conversations: fsSnap.conversations,
            }),
          }).catch(() => {});
        }

        setMemories(mergedMemories);
        setTasks(mergedTasks);
        setDocuments(mergedDocs);
        setAutonomousTasks(mergedAuto);
        setAuditLog(apiData?.auditLog || []);
        setEmergencyStopActive(Boolean(apiData?.emergencyStopActive));
        if (typeof apiData?.cloudConfigured === 'boolean') {
          setSystemStatus((prev) => ({
            ...prev,
            cloudConfigured: Boolean(apiData.cloudConfigured),
          }));
        }

        if (mergedConversations.length > 0) {
          setConversations(mergedConversations);
          setActiveConversationId(mergedConversations[0].id);
        } else {
          const fresh = createEmptyConversation(mergedProfile.personalityMode || 'normal');
          setConversations([fresh]);
          setActiveConversationId(fresh.id);
        }

        let initialFsMemEmitted = false;
        let initialFsTaskEmitted = false;
        unsubscribeCollections = subscribeUserAuditAndMemories(activeUser.uid, {
          onMemories: (items) => {
            if (!active) return;
            if (!initialFsMemEmitted) {
              initialFsMemEmitted = true;
              if (items.length > 0) setMemories(items);
              return;
            }
            setMemories(items);
          },
          onTasks: (items) => {
            if (!active) return;
            if (!initialFsTaskEmitted) {
              initialFsTaskEmitted = true;
              if (items.length > 0) setTasks(items);
              return;
            }
            setTasks(items);
          },
        });

        let initialBroadcastSnap = true;
        unsubscribeBroadcast = subscribeGlobalBroadcast((b) => {
          if (!active) return;
          const next = normalizeBroadcast(b);
          if (initialBroadcastSnap) {
            initialBroadcastSnap = false;
            setGlobalBroadcast((prev) => (next.updatedAt >= prev.updatedAt ? next : prev));
            return;
          }
          // Live Firestore snapshot update from Maker
          setGlobalBroadcast(next);
        });

        unsubscribeRemoval = subscribeUserRemovalStatus(activeUser.uid, (removed) => {
          if (removed && !isMakerUser(activeUser) && storedRole !== 'author') {
            setAuthNotice('Your access to Athzu has been removed by the Author.');
            void signOutAccount();
          }
        });
      } finally {
        clearTimeout(safetyTimer);
        if (active && !abortedEarly) setLoaded(true);
      }
    })();

    return () => {
      active = false;
      clearTimeout(safetyTimer);
      unsubscribeCollections?.();
      unsubscribeBroadcast?.();
      unsubscribeRemoval?.();
    };
  }, [authReady, currentUserUid, sessionRoleSelected]);

  // Real-time SSE broadcast stream + focus/reconnect sync for all Author & User sessions
  useEffect(() => {
    if (!loaded || !currentUser || !browserOnline) return;
    let active = true;
    let abortCtrl: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const syncBroadcastOnce = async () => {
      try {
        const res = await authFetch('/api/broadcast');
        if (res.ok && active) {
          const data = (await res.json()) as { broadcast?: GlobalBroadcast };
          if (data.broadcast) {
            const next = normalizeBroadcast(data.broadcast);
            setGlobalBroadcast((prev) => (next.updatedAt >= prev.updatedAt ? next : prev));
          }
        }
      } catch {
        // Ignore transient poll error
      }
    };

    const connectStream = async () => {
      if (!active) return;
      abortCtrl?.abort();
      const ctrl = new AbortController();
      abortCtrl = ctrl;
      try {
        const res = await authFetch('/api/broadcast/stream', { signal: ctrl.signal });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const line = frame.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            try {
              const parsed = JSON.parse(line.slice(6)) as {
                broadcast?: GlobalBroadcast;
                livePush?: boolean;
              };
              if (parsed.broadcast && active) {
                const nextBroadcast = normalizeBroadcast(parsed.broadcast);
                if (parsed.livePush) {
                  setGlobalBroadcast(nextBroadcast);
                } else {
                  setGlobalBroadcast((prev) =>
                    nextBroadcast.updatedAt >= prev.updatedAt ? nextBroadcast : prev
                  );
                }
              }
            } catch {
              // Ignore malformed SSE frame
            }
          }
        }
      } catch {
        // Reconnect shortly if still mounted and online
      }
      if (active) {
        reconnectTimer = setTimeout(() => {
          if (active) void connectStream();
        }, 4000);
      }
    };

    void connectStream();

    const onFocusOrVisible = () => {
      if (document.visibilityState !== 'hidden') {
        setBroadcastClock(Date.now());
        void syncBroadcastOnce();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const fallbackPollId = setInterval(() => {
      setBroadcastClock(Date.now());
      void syncBroadcastOnce();
    }, 20000);

    return () => {
      active = false;
      abortCtrl?.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallbackPollId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [loaded, currentUser, browserOnline]);

  // Client-side exact 12-hour auto-expiration timer (removes broadcast automatically even offline or idle)
  useEffect(() => {
    if (!globalBroadcast.active || !globalBroadcast.message.trim()) return;
    const expiresAt = getBroadcastExpiresAt(globalBroadcast);
    if (expiresAt <= 0) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      setBroadcastClock(Date.now());
      setGlobalBroadcast((prev) =>
        prev.active ? { ...prev, message: '', active: false, expiresAt: 0 } : prev
      );
      return;
    }
    const timer = setTimeout(() => {
      const now = Date.now();
      setBroadcastClock(now);
      setGlobalBroadcast((prev) => ({
        ...prev,
        message: '',
        active: false,
        expiresAt: 0,
      }));
    }, remaining + 250);
    return () => clearTimeout(timer);
  }, [globalBroadcast]);

  const handleBroadcastUpdated = useCallback((next: GlobalBroadcast) => {
    setGlobalBroadcast(normalizeBroadcast(next));
  }, []);

  useEffect(() => {
    if (loaded && currentUser) {
      refreshSystemStatus();
    }
  }, [loaded, currentUser, browserOnline, privacy.ollamaUrl, privacy.allowLocalModelRouting, refreshSystemStatus]);

  useEffect(() => {
    if (!loaded || !currentUser || interfaceMode !== 'desktop') return;
    let active = true;
    const poll = async () => {
      try {
        const res = await authFetch(`/api/telemetry?online=${browserOnline ? 'true' : 'false'}`);
        if (res.ok && active) {
          const data = (await res.json()) as SystemTelemetry;
          setTelemetry(data);
          setCpuTrace((prev) => [...prev.slice(-23), data.cpuUsagePercent]);
        }
      } catch {
        // Keep last sample
      }
    };
    poll();
    const id = setInterval(poll, 3500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [loaded, currentUser, interfaceMode, browserOnline]);

  const activeConversation = useMemo(
    () =>
      conversations.find((c) => c.id === activeConversationId) ||
      conversations[0] ||
      createEmptyConversation(personalityMode),
    [conversations, activeConversationId, personalityMode]
  );

  const activeMemoryCount = useMemo(
    () => memories.filter((m) => m.active && m.approved).length,
    [memories]
  );
  const openTaskCount = useMemo(() => tasks.filter((t) => !t.completed).length, [tasks]);
  const activeDocumentCount = useMemo(
    () => documents.filter((d) => d.includeInContext).length,
    [documents]
  );

  const stopSpeaking = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (hudAudioRef.current) {
      hudAudioRef.current.pause();
      hudAudioRef.current.currentTime = 0;
      hudAudioRef.current = null;
    }
    if (hudAudioUrlRef.current) {
      URL.revokeObjectURL(hudAudioUrlRef.current);
      hudAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const handleSignOut = async () => {
    abortControllerRef.current?.abort();
    stopSpeaking();
    setWakeWordListening(false);
    setSessionRoleSelected(false);
    await signOutAccount();
  };

  const handleOpenRoleGate = () => {
    abortControllerRef.current?.abort();
    stopSpeaking();
    setWakeWordListening(false);
    clearAuthorSession();
    setIsAuthorMode(false);
    setSessionRoleSelected(false);
    setLoaded(false);
  };

  const speakText = useCallback(
    (text: string) => {
      if (!voiceSettings.ttsEnabled || typeof window === 'undefined') {
        return;
      }

      stopSpeaking();

      const plain = text
        .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
        .replace(/[#*_`>]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain) return;

      const speakWithBrowserVoice = (spoken: string, useHudGirlTone: boolean) => {
        if (!('speechSynthesis' in window)) {
          setIsSpeaking(false);
          return;
        }
        const utterance = new SpeechSynthesisUtterance(spoken);
        const voices = window.speechSynthesis.getVoices();

        if (useHudGirlTone) {
          const femaleVoice = (() => {
            const preferredNames = [
              'ava',
              'aria',
              'jenny',
              'emma',
              'samantha',
              'sara',
              'sonia',
              'libby',
              'clara',
              'chloe',
              'allison',
              'karen',
              'moira',
              'tessa',
              'veena',
              'victoria',
              'zira',
              'hazel',
              'susan',
              'kate',
              'serena',
              'google us english',
              'google uk english female',
              'female',
            ];
            const maleHints = [
              'david',
              'mark',
              'daniel',
              'alex',
              'fred',
              'george',
              'guy',
              'ryan',
              'thomas',
              'oliver',
              'arthur',
              'james',
              'male',
            ];
            let best: SpeechSynthesisVoice | null = null;
            let bestScore = -999;
            for (const v of voices) {
              const lower = `${v.name} ${v.lang}`.toLowerCase();
              let score = 0;
              if (v.lang.toLowerCase().startsWith('en')) score += 10;
              if (lower.includes('natural') || lower.includes('neural') || lower.includes('online')) {
                score += 12;
              }
              for (let i = 0; i < preferredNames.length; i++) {
                if (lower.includes(preferredNames[i])) {
                  score += 30 - Math.min(i, 20);
                  break;
                }
              }
              for (const m of maleHints) {
                if (lower.includes(m)) {
                  score -= 40;
                  break;
                }
              }
              if (score > bestScore) {
                bestScore = score;
                best = v;
              }
            }
            return best;
          })();

          if (femaleVoice) utterance.voice = femaleVoice;
          utterance.pitch = 1.15;
          utterance.rate = 0.96;
          utterance.volume = 0.95;
        } else {
          utterance.rate = voiceSettings.rate || 1.0;
          utterance.pitch = voiceSettings.pitch || 1.0;
          if (voiceSettings.voiceName) {
            const match = voices.find((v) => v.name === voiceSettings.voiceName);
            if (match) utterance.voice = match;
          }
        }

        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);
        window.speechSynthesis.speak(utterance);
      };

      const isHud = interfaceMode === 'hud';
      if (isHud && browserOnline && systemStatus.cloudConfigured) {
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        setIsSpeaking(true);

        void (async () => {
          try {
            const res = await authFetch('/api/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({ text: plain }),
            });
            if (!res.ok || controller.signal.aborted) {
              if (!controller.signal.aborted) {
                speakWithBrowserVoice(plain, true);
              }
              return;
            }
            const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
            if (!data.audioBase64 || controller.signal.aborted) {
              if (!controller.signal.aborted) {
                speakWithBrowserVoice(plain, true);
              }
              return;
            }
            const binary = atob(data.audioBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            const blobUrl = URL.createObjectURL(
              new Blob([bytes], { type: data.mimeType || 'audio/wav' })
            );
            hudAudioUrlRef.current = blobUrl;
            const audio = new Audio(blobUrl);
            hudAudioRef.current = audio;
            audio.onplay = () => setIsSpeaking(true);
            audio.onended = () => {
              if (hudAudioRef.current === audio) hudAudioRef.current = null;
              if (hudAudioUrlRef.current === blobUrl) {
                URL.revokeObjectURL(blobUrl);
                hudAudioUrlRef.current = null;
              }
              setIsSpeaking(false);
            };
            audio.onerror = () => {
              if (hudAudioRef.current === audio) hudAudioRef.current = null;
              if (hudAudioUrlRef.current === blobUrl) {
                URL.revokeObjectURL(blobUrl);
                hudAudioUrlRef.current = null;
              }
              speakWithBrowserVoice(plain, true);
            };
            await audio.play();
          } catch (err) {
            if ((err as Error)?.name !== 'AbortError' && !controller.signal.aborted) {
              speakWithBrowserVoice(plain, true);
            }
          } finally {
            if (ttsAbortRef.current === controller) {
              ttsAbortRef.current = null;
            }
          }
        })();
        return;
      }

      speakWithBrowserVoice(plain, isHud);
    },
    [
      voiceSettings,
      interfaceMode,
      browserOnline,
      systemStatus.cloudConfigured,
      stopSpeaking,
    ]
  );

  const streamAssistantReply = useCallback(
    async (
      convSnapshot: Conversation,
      historyForModel: ChatMessage[],
      assistantMessageId: string
    ) => {
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsStreaming(true);

      let fullText = '';
      let lastAgent: AgentId | undefined;
      let lastModelUsed: string | undefined;
      let lastCitations: RagCitation[] | undefined;
      let lastSources: GroundingSource[] | undefined;
      const collectedActions: ToolAction[] = [];

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== convSnapshot.id) return conv;
            return {
              ...conv,
              updatedAt: Date.now(),
              messages: conv.messages.map((m) =>
                m.id === assistantMessageId ? { ...m, ...patch } : m
              ),
            };
          })
        );
      };

      try {
        const response = await authFetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            conversationId: convSnapshot.id,
            messages: historyForModel,
            requestedModelId: selectedModelId,
            requestedAgent: selectedAgent,
            personalityMode,
            thinkingDepth,
            useWebSearch,
            clientOnline: browserOnline,
          }),
        });

        if (!response.ok || !response.body) {
          let errMsg = `Request failed (${response.status})`;
          try {
            const payload = (await response.json()) as { error?: string; code?: string };
            if (payload.code === 'USER_REMOVED') {
              setAuthNotice(
                payload.error || 'Your access to Athzu has been removed by the Author.'
              );
              void signOutAccount();
            }
            if (payload.error) {
              errMsg = payload.error;
            }
          } catch {
            // Keep default message
          }
          throw new Error(errMsg);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const raw of events) {
            const line = raw.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            try {
              const payload = JSON.parse(line.slice(6)) as {
                type: string;
                text?: string;
                modelUsed?: string;
                agentUsed?: AgentId;
                citations?: RagCitation[];
                action?: ToolAction;
                sources?: GroundingSource[];
                message?: string;
              };

              if (payload.type === 'meta') {
                if (payload.modelUsed) lastModelUsed = payload.modelUsed;
                if (payload.agentUsed) lastAgent = payload.agentUsed;
                patchAssistant({
                  ...(payload.modelUsed ? { modelUsed: payload.modelUsed } : {}),
                  ...(payload.agentUsed ? { agentUsed: payload.agentUsed } : {}),
                });
              } else if (payload.type === 'citations' && payload.citations) {
                lastCitations = payload.citations;
                patchAssistant({ citations: payload.citations });
              } else if (payload.type === 'delta' && payload.text) {
                fullText += payload.text;
                patchAssistant({ text: fullText });
              } else if (payload.type === 'action' && payload.action) {
                collectedActions.push(payload.action);
                patchAssistant({ actions: [...collectedActions] });
                if (!payload.action.requiresApproval) {
                  refreshMemoriesAndTasks();
                }
              } else if (payload.type === 'sources' && payload.sources) {
                lastSources = payload.sources;
                patchAssistant({ sources: payload.sources });
              } else if (payload.type === 'error' && payload.message) {
                patchAssistant({ error: payload.message });
              }
            } catch {
              // Ignore malformed SSE event
            }
          }
        }

        // Persist finalized assistant reply into Firestore for multi-device continuity
        if (privacy.storeHistoryLocally && fullText.trim() && auth.currentUser) {
          const finalConv: Conversation = {
            ...convSnapshot,
            updatedAt: Date.now(),
            messages: [
              ...historyForModel,
              {
                id: assistantMessageId,
                role: 'assistant',
                text: fullText,
                ...(collectedActions.length > 0 ? { actions: collectedActions } : {}),
                ...(lastSources ? { sources: lastSources } : {}),
                ...(lastCitations ? { citations: lastCitations } : {}),
                ...(lastAgent ? { agentUsed: lastAgent } : {}),
                ...(lastModelUsed ? { modelUsed: lastModelUsed } : {}),
                createdAt: Date.now(),
              },
            ],
          };
          syncConversationToFirestore(auth.currentUser.uid, finalConv).catch(() => {});
        }

        if ((voiceSettings.autoSpeak || interfaceMode === 'hud') && fullText.trim()) {
          speakText(fullText);
        }

        const firstUser = historyForModel.find((m) => m.role === 'user');
        if (firstUser && fullText.trim() && historyForModel.length <= 2 && browserOnline) {
          authFetch('/api/summarize-title', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userMessage: firstUser.text || 'Uploaded document',
              assistantMessage: fullText,
            }),
          })
            .then((r) => r.json())
            .then((data: { title?: string }) => {
              if (!data.title) return;
              setConversations((prev) =>
                prev.map((c) => {
                  if (c.id !== convSnapshot.id) return c;
                  const updated = { ...c, title: data.title || c.title };
                  persistConversation(updated);
                  return updated;
                })
              );
            })
            .catch(() => {});
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          patchAssistant({
            error:
              err instanceof Error
                ? err.message
                : 'Unable to reach ATHZ Intelligence Engine.',
          });
        }
      } finally {
        abortControllerRef.current = null;
        setIsStreaming(false);
      }
    },
    [
      selectedModelId,
      selectedAgent,
      personalityMode,
      thinkingDepth,
      useWebSearch,
      browserOnline,
      privacy.storeHistoryLocally,
      voiceSettings.autoSpeak,
      interfaceMode,
      speakText,
      persistConversation,
      refreshMemoriesAndTasks,
    ]
  );

  const handleSendMessage = useCallback(
    async (text: string, attachments: ChatAttachment[]) => {
      const now = Date.now();
      const userMsg: ChatMessage = {
        id: uid('msg'),
        role: 'user',
        text,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: now,
      };
      const assistantMsg: ChatMessage = {
        id: uid('msg'),
        role: 'assistant',
        text: '',
        createdAt: now + 1,
      };

      const visibleHistory = [...activeConversation.messages, userMsg];
      const historyForModel = visibleHistory.filter(
        (m) =>
          m.role === 'user' ||
          (!m.error && (Boolean(m.text?.trim()) || Boolean(m.attachments?.length)))
      );
      const quickTitle =
        activeConversation.messages.length === 0 && text.trim()
          ? text.trim().slice(0, 42) + (text.trim().length > 42 ? '…' : '')
          : activeConversation.title;

      const updatedConv: Conversation = {
        ...activeConversation,
        personalityMode,
        title: quickTitle === 'New Conversation' ? activeConversation.title : quickTitle,
        updatedAt: now,
        messages: [...visibleHistory, assistantMsg],
      };

      setConversations((prev) =>
        prev.map((c) => (c.id === updatedConv.id ? updatedConv : c))
      );
      persistConversation({ ...updatedConv, messages: visibleHistory });

      await streamAssistantReply(updatedConv, historyForModel, assistantMsg.id);
    },
    [activeConversation, personalityMode, persistConversation, streamAssistantReply]
  );

  const sendMessageRef = useRef(handleSendMessage);
  useEffect(() => {
    sendMessageRef.current = handleSendMessage;
  }, [handleSendMessage]);

  const stopSpeakingRef = useRef(stopSpeaking);
  useEffect(() => {
    stopSpeakingRef.current = stopSpeaking;
  }, [stopSpeaking]);

  const speakTextRef = useRef(speakText);
  useEffect(() => {
    speakTextRef.current = speakText;
  }, [speakText]);

  // Explicit Privacy-First "Hey Sakhi" Wake-Word + Web Audio Level Engine
  useEffect(() => {
    if (!wakeWordListening || !voiceSettings.sttEnabled || !currentUser) {
      setAudioLevel(0);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let mediaStream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let recognition: SpeechRecognitionInstance | null = null;

    const startMicLevelMonitor = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
        const source = audioCtx.createMediaStreamSource(mediaStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            const norm = (dataArray[i] - 128) / 128;
            sum += norm * norm;
          }
          const rms = Math.sqrt(sum / dataArray.length);
          setAudioLevel(Math.min(1, rms * 3.8));
          rafId = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setAudioLevel(0);
      }
    };

    startMicLevelMonitor();

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechCtor) {
      const rec = new SpeechCtor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        if (cancelled) return;
        const latest = event.results[event.resultIndex];
        const transcript = (latest?.[0]?.transcript || '').trim();
        if (!transcript) return;

        stopSpeakingRef.current();

        const wake = (voiceSettings.wakePhrase || 'hey sakhi').trim().toLowerCase();
        const lower = transcript.toLowerCase();
        const wakeIdx = lower.indexOf(wake);

        if (wakeIdx !== -1) {
          const remainder = transcript
            .slice(wakeIdx + wake.length)
            .replace(/^[,:\s]+/, '')
            .trim();
          if (remainder) {
            wakeWindowUntilRef.current = 0;
            sendMessageRef.current(remainder, []);
          } else {
            wakeWindowUntilRef.current = Date.now() + 12000;
            speakTextRef.current("Hey, I'm right here—listening.");
          }
        } else if (Date.now() < wakeWindowUntilRef.current) {
          wakeWindowUntilRef.current = 0;
          sendMessageRef.current(transcript, []);
        }
      };

      rec.onerror = (ev) => {
        if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
          setWakeWordListening(false);
        }
      };

      rec.onend = () => {
        if (!cancelled) {
          try {
            rec.start();
          } catch {
            // Ignore restart race
          }
        }
      };

      recognition = rec;
      try {
        rec.start();
      } catch {
        setWakeWordListening(false);
      }
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      try {
        recognition?.stop();
      } catch {
        // Ignore stop error
      }
      mediaStream?.getTracks().forEach((t) => t.stop());
      audioCtx?.close().catch(() => {});
      setAudioLevel(0);
    };
  }, [wakeWordListening, voiceSettings.sttEnabled, voiceSettings.wakePhrase, currentUser]);

  const handleToggleWakeWordListening = () => {
    setWakeWordListening((prev) => !prev);
  };

  const handleNewChat = () => {
    if (activeConversation.messages.length === 0) {
      setActiveView('chat');
      return;
    }
    const fresh = createEmptyConversation(personalityMode);
    setConversations((prev) => [fresh, ...prev]);
    setActiveConversationId(fresh.id);
    setActiveView('chat');
    persistConversation(fresh);
  };

  const handleTogglePinConversation = (id: string) => {
    setConversations((prev) => {
      const next = prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, pinned: !c.pinned };
        persistConversation(updated);
        return updated;
      });
      return [...next].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
      );
    });
  };

  const handleDeleteConversation = (id: string) => {
    if (auth.currentUser) {
      deleteConversationFromFirestore(auth.currentUser.uid, id).catch(() => {});
    }
    authFetch(`/api/conversations/${id}`, { method: 'DELETE' }).catch(() => {});
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (next.length === 0) {
        const fresh = createEmptyConversation(personalityMode);
        setActiveConversationId(fresh.id);
        return [fresh];
      }
      if (id === activeConversationId) {
        setActiveConversationId(next[0].id);
      }
      return next;
    });
  };

  const handleRegenerateLast = () => {
    if (isStreaming) return;
    const msgs = activeConversation.messages;
    if (msgs.length < 2) return;
    const last = msgs[msgs.length - 1];
    if (last.role !== 'assistant') return;

    const historyWithoutLast = msgs.slice(0, -1);
    const freshAssistant: ChatMessage = {
      id: uid('msg'),
      role: 'assistant',
      text: '',
      createdAt: Date.now(),
    };
    const updatedConv: Conversation = {
      ...activeConversation,
      messages: [...historyWithoutLast, freshAssistant],
    };
    setConversations((prev) =>
      prev.map((c) => (c.id === updatedConv.id ? updatedConv : c))
    );
    streamAssistantReply(updatedConv, historyWithoutLast, freshAssistant.id);
  };

  const handleApproveAction = async (
    messageId: string,
    actionIndex: number,
    action: ToolAction
  ) => {
    let resultText = 'Approved and executed.';
    try {
      const res = await authFetch('/api/tools/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        result?: string;
        memories?: MemoryItem[];
        tasks?: TaskItem[];
        auditLog?: GuardianAuditEntry[];
        error?: string;
      };
      if (res.ok) {
        const userId = auth.currentUser?.uid;
        if (data.result) resultText = data.result;
        if (data.memories) {
          setMemories(data.memories);
          if (userId) {
            for (const m of data.memories) syncMemoryToFirestore(userId, m).catch(() => {});
          }
        }
        if (data.tasks) {
          setTasks(data.tasks);
          if (userId) {
            for (const t of data.tasks) syncTaskToFirestore(userId, t).catch(() => {});
          }
        }
        if (data.auditLog) setAuditLog(data.auditLog);
      } else {
        resultText = data.error || 'Guardian blocked action.';
      }
    } catch {
      resultText = 'Failed to execute approved action.';
    }

    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConversation.id) return c;
        const updated = {
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId && m.actions
              ? {
                  ...m,
                  actions: m.actions.map((a, idx) =>
                    idx === actionIndex
                      ? {
                          ...a,
                          requiresApproval: false,
                          approved: true,
                          executionResult: resultText,
                        }
                      : a
                  ),
                }
              : m
          ),
        };
        persistConversation(updated);
        return updated;
      })
    );
  };

  const handleDismissAction = (messageId: string, actionIndex: number) => {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== activeConversation.id) return c;
        const updated = {
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId && m.actions
              ? {
                  ...m,
                  actions: m.actions.map((a, idx) =>
                    idx === actionIndex
                      ? {
                          ...a,
                          requiresApproval: false,
                          dismissed: true,
                          executionResult: 'Declined by user.',
                        }
                      : a
                  ),
                }
              : m
          ),
        };
        persistConversation(updated);
        return updated;
      })
    );
  };

  const handleUploadDocumentToLibrary = async (file: File) => {
    const lower = file.name.toLowerCase();
    let payload: Record<string, unknown>;
    if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
      const base64 = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = typeof reader.result === 'string' ? reader.result : '';
          resolve(res.split(',')[1] || '');
        };
        reader.readAsDataURL(file);
      });
      payload = {
        name: file.name,
        mimeType: file.type,
        base64Data: base64,
        saveToLibrary: true,
      };
    } else {
      const rawText = await file.text();
      payload = {
        name: file.name,
        mimeType: file.type || 'text/plain',
        rawText,
        base64Data: '',
        saveToLibrary: true,
      };
    }

    const res = await authFetch('/api/documents/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { document?: DocumentRecord; error?: string };
    if (!res.ok || !data.document) {
      throw new Error(data.error || 'Failed to parse document');
    }
    setDocuments((prev) => [data.document!, ...prev]);
    if (auth.currentUser) {
      syncDocumentToFirestore(auth.currentUser.uid, data.document).catch(() => {});
    }
    refreshGuardianAudit();
  };

  // Autonomous Multi-Step Task handlers
  const handlePlanAutonomousTask = async (goal: string) => {
    const res = await authFetch('/api/autonomous-tasks/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal }),
    });
    const data = (await res.json()) as { task?: AutonomousTask; error?: string };
    if (res.ok && data.task) {
      setAutonomousTasks((prev) => [data.task!, ...prev]);
      if (auth.currentUser) {
        syncAutonomousTaskToFirestore(auth.currentUser.uid, data.task).catch(() => {});
      }
    }
  };

  const handleExecuteAutonomousTask = async (taskId: string, approvedStepId?: string) => {
    const res = await authFetch(`/api/autonomous-tasks/${taskId}/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvedStepId }),
    });
    const data = (await res.json()) as {
      task?: AutonomousTask;
      auditLog?: GuardianAuditEntry[];
    };
    if (res.ok && data.task) {
      setAutonomousTasks((prev) => prev.map((t) => (t.id === taskId ? data.task! : t)));
      if (auth.currentUser) {
        syncAutonomousTaskToFirestore(auth.currentUser.uid, data.task).catch(() => {});
      }
      if (data.auditLog) setAuditLog(data.auditLog);
      const boot = await authFetch('/api/bootstrap');
      if (boot.ok) {
        const b = (await boot.json()) as { documents: DocumentRecord[] };
        setDocuments(b.documents || []);
      }
    }
  };

  const handleCancelAutonomousTask = async (taskId: string) => {
    const res = await authFetch(`/api/autonomous-tasks/${taskId}/cancel`, { method: 'POST' });
    const data = (await res.json()) as {
      task?: AutonomousTask;
      auditLog?: GuardianAuditEntry[];
    };
    if (res.ok && data.task) {
      setAutonomousTasks((prev) => prev.map((t) => (t.id === taskId ? data.task! : t)));
      if (auth.currentUser) {
        syncAutonomousTaskToFirestore(auth.currentUser.uid, data.task).catch(() => {});
      }
      if (data.auditLog) setAuditLog(data.auditLog);
    }
  };

  const handleDeleteAutonomousTask = (taskId: string) => {
    setAutonomousTasks((prev) => prev.filter((t) => t.id !== taskId));
    if (auth.currentUser) {
      deleteAutonomousTaskFromFirestore(auth.currentUser.uid, taskId).catch(() => {});
    }
    authFetch(`/api/autonomous-tasks/${taskId}`, { method: 'DELETE' }).catch(() => {});
  };

  const handleToggleEmergencyStop = async (active: boolean) => {
    const res = await authFetch('/api/guardian/emergency-stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        emergencyStopActive: boolean;
        auditLog: GuardianAuditEntry[];
      };
      setEmergencyStopActive(data.emergencyStopActive);
      setAuditLog(data.auditLog || []);
      if (data.emergencyStopActive) {
        abortControllerRef.current?.abort();
        stopSpeaking();
      }
    }
  };

  const handleExportMemories = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), memories }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'athz-sakhi-memories.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      ecosystem: 'Athzu — ATHZ Intelligence',
      profile,
      privacy,
      voice: voiceSettings,
      memories,
      tasks,
      documents,
      autonomousTasks,
      conversations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'athz-sakhi-backup.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (jsonText: string): Promise<boolean> => {
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const res = await authFetch('/api/workspace/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) return false;
      const boot = await authFetch('/api/bootstrap');
      if (boot.ok) {
        const data = (await boot.json()) as {
          profile: UserProfile;
          privacy: PrivacySettings;
          voice: VoiceSettings;
          memories: MemoryItem[];
          tasks: TaskItem[];
          documents: DocumentRecord[];
          autonomousTasks: AutonomousTask[];
          auditLog: GuardianAuditEntry[];
          conversations: Conversation[];
        };
        const userId = auth.currentUser?.uid;
        if (userId) {
          syncSettingToFirestore(userId, 'profile', (data.profile || DEFAULT_PROFILE) as unknown as Record<string, unknown>).catch(() => {});
          syncSettingToFirestore(userId, 'privacy', (data.privacy || DEFAULT_PRIVACY) as unknown as Record<string, unknown>).catch(() => {});
          syncSettingToFirestore(userId, 'voice', (data.voice || DEFAULT_VOICE) as unknown as Record<string, unknown>).catch(() => {});
          for (const m of data.memories || []) syncMemoryToFirestore(userId, m).catch(() => {});
          for (const t of data.tasks || []) syncTaskToFirestore(userId, t).catch(() => {});
          for (const d of data.documents || []) syncDocumentToFirestore(userId, d).catch(() => {});
          for (const a of data.autonomousTasks || []) syncAutonomousTaskToFirestore(userId, a).catch(() => {});
          for (const c of data.conversations || []) syncConversationToFirestore(userId, c).catch(() => {});
        }
        setProfile(data.profile || DEFAULT_PROFILE);
        setPrivacy(data.privacy || DEFAULT_PRIVACY);
        setVoiceSettings(data.voice || DEFAULT_VOICE);
        setMemories(data.memories || []);
        setTasks(data.tasks || []);
        setDocuments(data.documents || []);
        setAutonomousTasks(data.autonomousTasks || []);
        setAuditLog(data.auditLog || []);
        if (data.conversations?.length) {
          setConversations(data.conversations);
          setActiveConversationId(data.conversations[0].id);
        }
      }
      return true;
    } catch {
      return false;
    }
  };

  const handleResetWorkspace = async () => {
    await authFetch('/api/workspace/reset', { method: 'POST' });
    if (auth.currentUser) {
      await resetUserFirestoreData(auth.currentUser.uid).catch(() => {});
    }
    const fresh = createEmptyConversation('normal');
    const resetProfile: UserProfile = {
      ...DEFAULT_PROFILE,
      name: currentUser?.displayName?.trim().split(/\s+/)[0] || '',
    };
    setProfile(resetProfile);
    setPersonalityMode('normal');
    setPrivacy(DEFAULT_PRIVACY);
    setVoiceSettings(DEFAULT_VOICE);
    setMemories([]);
    setTasks([]);
    setDocuments([]);
    setAutonomousTasks([]);
    setAuditLog([]);
    setEmergencyStopActive(false);
    setConversations([fresh]);
    setActiveConversationId(fresh.id);
    setActiveView('chat');
  };

  const currentModelDisplay = useMemo(() => {
    if (selectedModelId === 'auto') {
      if (privacy.routingMode === 'local') {
        return systemStatus.ollamaReachable && systemStatus.models[0]?.provider === 'ollama'
          ? systemStatus.models[0].label
          : 'Local Engine';
      }
      if (systemStatus.ollamaReachable && systemStatus.models[0]?.provider === 'ollama') {
        return systemStatus.models[0].label;
      }
      return browserOnline && systemStatus.cloudConfigured ? 'ATHZ Cloud' : 'Offline';
    }
    const found = systemStatus.models.find((m) => m.id === selectedModelId);
    return found ? found.label : selectedModelId;
  }, [selectedModelId, privacy.routingMode, systemStatus, browserOnline]);

  const lastAssistantMessage = useMemo(() => {
    const msgs = activeConversation.messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant' && msgs[i].text) return msgs[i].text;
    }
    return '';
  }, [activeConversation.messages]);

  if (!authReady) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-black text-zinc-400">
        <p className="font-display text-sm tracking-wide">Preparing Athzu…</p>
      </div>
    );
  }

  if (makerRoute) {
    return <AthzuMakerApp currentUser={currentUser} onOpenAthzu={openAthzuApp} />;
  }

  if (!currentUser || !sessionRoleSelected) {
    return (
      <AuthGate
        externalNotice={authNotice}
        existingUser={currentUser}
        onSessionChosen={(role) => {
          setAuthNotice(null);
          setIsAuthorMode(role === 'author');
          setLoaded(false);
          setSessionRoleSelected(true);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  if (!loaded) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-black text-zinc-400">
        <p className="font-display text-sm tracking-wide">Preparing your Athzu workspace…</p>
      </div>
    );
  }

  if (interfaceMode === 'hud') {
    const handleRecordVoiceTurn = (userText: string, assistantText: string) => {
      const now = Date.now();
      const extraMsgs: ChatMessage[] = [];
      if (userText) {
        extraMsgs.push({
          id: uid('msg'),
          role: 'user',
          text: userText,
          createdAt: now,
        });
      }
      if (assistantText) {
        extraMsgs.push({
          id: uid('msg'),
          role: 'assistant',
          text: assistantText,
          agentUsed: selectedAgent,
          modelUsed: 'ATHZ Live Voice',
          createdAt: now + 1,
        });
      }
      if (extraMsgs.length === 0) return;

      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.id !== activeConversation.id) return conv;
          const quickTitle =
            conv.messages.length === 0 && userText
              ? userText.slice(0, 42) + (userText.length > 42 ? '…' : '')
              : conv.title;
          const updated: Conversation = {
            ...conv,
            title: quickTitle,
            updatedAt: now,
            messages: [...conv.messages, ...extraMsgs],
          };
          persistConversation(updated);
          return updated;
        })
      );
    };

    return (
      <AthzHud
        conversation={activeConversation}
        globalBroadcast={liveBroadcast}
        online={browserOnline}
        ollamaReachable={systemStatus.ollamaReachable}
        cloudConfigured={systemStatus.cloudConfigured}
        currentModelLabel={currentModelDisplay}
        availableModels={systemStatus.models}
        selectedModelId={selectedModelId}
        onSelectModelId={setSelectedModelId}
        selectedAgent={selectedAgent}
        onSelectAgent={setSelectedAgent}
        personalityMode={personalityMode}
        onSelectPersonalityMode={setPersonalityMode}
        useWebSearch={useWebSearch}
        onToggleWebSearch={() => setUseWebSearch((v) => !v)}
        thinkingDepth={thinkingDepth}
        onChangeThinkingDepth={setThinkingDepth}
        emergencyStopActive={emergencyStopActive}
        onToggleEmergencyStop={handleToggleEmergencyStop}
        isStreaming={isStreaming}
        isSpeaking={isSpeaking}
        onSendMessage={handleSendMessage}
        onRecordVoiceTurn={handleRecordVoiceTurn}
        onLiveToolAction={() => {
          void refreshMemoriesAndTasks();
        }}
        onStopStreaming={() => abortControllerRef.current?.abort()}
        onSpeakText={speakText}
        onStopSpeaking={stopSpeaking}
        onTestVoice={() =>
          speakText(
            "Hi! I'm Sakhi in your HUD. Just talk naturally anytime and I'm right here with you."
          )
        }
        onApproveAction={handleApproveAction}
        onDismissAction={handleDismissAction}
        autonomousTasks={autonomousTasks}
        onPlanAutonomousTask={handlePlanAutonomousTask}
        onExecuteAutonomousTask={handleExecuteAutonomousTask}
        activeMemoryCount={activeMemoryCount}
        activeDocumentCount={activeDocumentCount}
        auditLog={auditLog}
        onExitHud={() => {
          stopSpeaking();
          setInterfaceMode('desktop');
        }}
      />
    );
  }

  const userFirstName =
    profile.name?.trim() || currentUser.displayName?.trim().split(/\s+/)[0] || 'Account';

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#FAFAFA] text-zinc-900 dark:bg-black dark:text-zinc-100">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        conversations={conversations}
        activeConversationId={activeConversation.id}
        onSelectConversation={setActiveConversationId}
        onNewChat={handleNewChat}
        onTogglePinConversation={handleTogglePinConversation}
        onDeleteConversation={handleDeleteConversation}
        memoryCount={memories.length}
        openTaskCount={openTaskCount}
        documentCount={documents.length}
        userName={profile.name || currentUser.displayName || 'Your Profile'}
        userEmail={currentUser.email || undefined}
        isAuthorMode={isAuthorMode}
        onSignOut={handleSignOut}
        online={browserOnline}
        theme={theme}
        onToggleTheme={() => {
          const next = theme === 'dark' ? 'light' : 'dark';
          setTheme(next);
          persistSetting('theme', { mode: next });
        }}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Unified Header + Prominent Full-Width Top Announcement Banner */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-zinc-200 bg-white/95 backdrop-blur-xs sm:gap-x-4 dark:border-neutral-800 dark:bg-black/95">
          <div className="flex min-h-[56px] min-w-0 items-center gap-2 py-1.5 pl-3 sm:gap-3 sm:pl-6">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 lg:hidden dark:text-zinc-400 dark:hover:bg-neutral-900 dark:hover:text-zinc-100"
            >
              <Menu className="h-5 w-5" />
            </button>

            <span className="font-display text-sm font-semibold tracking-wide text-zinc-900 dark:text-zinc-50 whitespace-nowrap shrink-0">
              Athzu
            </span>
            {isAuthorMode ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveView('author')}
                  className="inline-flex min-h-[28px] items-center rounded-md border border-zinc-300 bg-zinc-100 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-zinc-800 hover:bg-zinc-200 dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-800"
                >
                  Author
                </button>
                <button
                  type="button"
                  onClick={handleOpenRoleGate}
                  title="Switch between User App and Author App"
                  className="inline-flex min-h-[28px] items-center rounded-md border border-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-neutral-800 dark:text-zinc-400 dark:hover:border-neutral-600 dark:hover:text-zinc-100 whitespace-nowrap"
                >
                  Switch
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleOpenRoleGate}
                title="Open User / Author login gate"
                className="inline-flex min-h-[28px] items-center rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-600 hover:border-zinc-400 hover:text-zinc-900 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-400 dark:hover:border-neutral-600 dark:hover:text-zinc-100 whitespace-nowrap"
              >
                <span className="sm:hidden">Login</span>
                <span className="hidden sm:inline">User · Author Login</span>
              </button>
            )}
          </div>

          {liveBroadcast.active && liveBroadcast.message && (
            <div
              role="status"
              aria-live="polite"
              title={liveBroadcast.message}
              className="order-first basis-full flex h-7 w-full items-center gap-2 overflow-hidden border-b border-zinc-200 bg-white px-3 text-[11px] text-zinc-700 sm:px-6 dark:border-neutral-800 dark:bg-black dark:text-zinc-300"
            >
              <Megaphone className="h-3 w-3 shrink-0 text-zinc-500 dark:text-zinc-400" />
              <div className="athz-ticker-viewport min-w-0 flex-1">
                <span className="athz-ticker-track font-medium">
                  {liveBroadcast.message}
                </span>
              </div>
            </div>
          )}

          {/* Single Cohesive Segmented Control Bar */}
          <nav
            aria-label="Workspace controls"
            className="mr-3 sm:mr-6 inline-flex items-center rounded-xl border border-zinc-200 bg-zinc-100/90 p-0.5 dark:border-neutral-800 dark:bg-[#0A0A0A] shrink-0"
          >
            <button
              type="button"
              onClick={() => setActiveView('settings')}
              title="Connectivity & Engine Routing"
              className="hidden sm:flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white whitespace-nowrap"
            >
              <span
                className={`h-1.5 w-1.5 rounded-xs ${
                  browserOnline ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="hidden md:inline">{browserOnline ? 'Online' : 'Offline'}</span>
              <span className="hidden md:inline text-zinc-400 dark:text-zinc-600">·</span>
              <span>{currentModelDisplay}</span>
            </button>

            {emergencyStopActive && (
              <>
                <span aria-hidden="true" className="hidden sm:block h-4 w-px bg-zinc-300/70 dark:bg-neutral-800" />
                <button
                  type="button"
                  onClick={() => setActiveView('settings')}
                  className="flex min-h-[34px] items-center gap-1 rounded-lg bg-red-500/15 px-2 sm:px-2.5 py-1.5 text-xs font-medium text-red-500 dark:text-red-400 whitespace-nowrap"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Stop Active</span>
                </button>
              </>
            )}

            <span aria-hidden="true" className="hidden sm:block h-4 w-px bg-zinc-300/70 dark:bg-neutral-800" />

            <button
              type="button"
              onClick={() => setInterfaceMode('hud')}
              title="Open full-screen ATHZU HUD"
              className="flex min-h-[34px] items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-white/70 hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-neutral-900 dark:hover:text-white whitespace-nowrap"
            >
              <Activity className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" />
              <span className="sm:hidden">HUD</span>
              <span className="hidden sm:inline">ATHZ HUD</span>
            </button>

            <span aria-hidden="true" className="h-4 w-px bg-zinc-300/70 dark:bg-neutral-800" />

            <button
              type="button"
              onClick={() =>
                setActiveView((v) => (v === 'settings' ? 'chat' : 'settings'))
              }
              aria-label="Settings"
              className={`flex min-h-[34px] min-w-[34px] items-center justify-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeView === 'settings'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-zinc-700 hover:bg-white/70 dark:text-zinc-300 dark:hover:bg-neutral-900 dark:hover:text-white'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {activeView === 'settings' ? 'Home' : 'Settings'}
              </span>
            </button>

            <span aria-hidden="true" className="hidden md:block h-4 w-px bg-zinc-300/70 dark:bg-neutral-800" />

            <button
              type="button"
              onClick={() => setActiveView('profile')}
              title={`Signed in as ${currentUser.email || userFirstName}`}
              className={`hidden md:flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeView === 'profile'
                  ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-zinc-600 hover:bg-white/70 dark:text-zinc-300 dark:hover:bg-neutral-900 dark:hover:text-white'
              }`}
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black text-[10px] font-semibold text-white dark:bg-white/15 dark:text-zinc-100">
                {userFirstName.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[90px] truncate">{userFirstName}</span>
            </button>

            <PWAInstallButton compact />
          </nav>
        </header>

        {!browserOnline && (
          <div
            role="status"
            className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300"
          >
            <span>Offline Mode — Using cached app &amp; local workspace</span>
          </div>
        )}

        <main className="min-h-0 flex-1">
          {activeView === 'chat' && (
            <ChatView
              conversation={activeConversation}
              profile={profile}
              privacy={privacy}
              voiceSettings={voiceSettings}
              frontPageStyle={frontPageStyle}
              onChangeFrontPageStyle={handleChangeFrontPageStyle}
              telemetry={telemetry}
              cpuTrace={cpuTrace}
              selectedAgent={selectedAgent}
              onSelectAgent={setSelectedAgent}
              personalityMode={personalityMode}
              onSelectPersonalityMode={setPersonalityMode}
              online={browserOnline}
              ollamaReachable={systemStatus.ollamaReachable}
              emergencyStopActive={emergencyStopActive}
              activeMemoryCount={activeMemoryCount}
              openTaskCount={openTaskCount}
              activeDocumentCount={activeDocumentCount}
              isStreaming={isStreaming}
              isSpeaking={isSpeaking}
              wakeWordListening={wakeWordListening}
              onToggleWakeWordListening={handleToggleWakeWordListening}
              useWebSearch={useWebSearch}
              onToggleWebSearch={() => setUseWebSearch((v) => !v)}
              thinkingDepth={thinkingDepth}
              onChangeThinkingDepth={setThinkingDepth}
              onSendMessage={handleSendMessage}
              onStopStreaming={() => abortControllerRef.current?.abort()}
              onRegenerateLast={handleRegenerateLast}
              onSpeakText={speakText}
              onStopSpeaking={stopSpeaking}
              onApproveAction={handleApproveAction}
              onDismissAction={handleDismissAction}
              onNavigateView={setActiveView}
            />
          )}

          {activeView === 'memory' && (
            <MemoryView
              memoryEnabled={privacy.memoryEnabled}
              onToggleGlobalMemory={(enabled) => {
                const next = { ...privacy, memoryEnabled: enabled };
                setPrivacy(next);
                persistSetting('privacy', next as unknown as Record<string, unknown>);
              }}
              memories={memories}
              onAddMemory={async (content: string, category: MemoryCategory) => {
                const now = Date.now();
                const item: MemoryItem = {
                  id: uid('mem'),
                  content,
                  category,
                  active: true,
                  approved: true,
                  createdAt: now,
                  updatedAt: now,
                };
                setMemories((prev) => [item, ...prev]);
                if (currentUser) {
                  syncMemoryToFirestore(currentUser.uid, item).catch(() => {});
                }
                try {
                  const res = await authFetch('/api/memories', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(item),
                  });
                  if (res.ok) {
                    const data = (await res.json()) as { item?: MemoryItem };
                    if (data.item) {
                      setMemories((prev) =>
                        prev.map((m) => (m.id === item.id ? data.item! : m))
                      );
                    }
                  }
                } catch {
                  // Offline keep local optimistic state
                }
              }}
              onUpdateMemory={(updated) => {
                setMemories((prev) =>
                  prev.map((m) => (m.id === updated.id ? updated : m))
                );
                if (currentUser) {
                  syncMemoryToFirestore(currentUser.uid, updated).catch(() => {});
                }
                authFetch(`/api/memories/${updated.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(updated),
                }).catch(() => {});
              }}
              onDeleteMemory={(id) => {
                setMemories((prev) => prev.filter((m) => m.id !== id));
                if (currentUser) {
                  deleteMemoryFromFirestore(currentUser.uid, id).catch(() => {});
                }
                authFetch(`/api/memories/${id}`, { method: 'DELETE' }).catch(() => {});
              }}
              onExportMemories={handleExportMemories}
            />
          )}

          {activeView === 'knowledge' && (
            <KnowledgeView
              documents={documents}
              online={browserOnline}
              onUploadDocument={handleUploadDocumentToLibrary}
              onToggleContext={(doc) => {
                const updated = { ...doc, includeInContext: !doc.includeInContext };
                setDocuments((prev) =>
                  prev.map((d) => (d.id === doc.id ? updated : d))
                );
                if (currentUser) {
                  syncDocumentToFirestore(currentUser.uid, updated).catch(() => {});
                }
                authFetch(`/api/documents/${doc.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(updated),
                }).catch(() => {});
              }}
              onDeleteDocument={(id) => {
                setDocuments((prev) => prev.filter((d) => d.id !== id));
                if (auth.currentUser) {
                  deleteDocumentFromFirestore(auth.currentUser.uid, id).catch(() => {});
                }
                authFetch(`/api/documents/${id}`, { method: 'DELETE' }).catch(() => {});
              }}
            />
          )}

          {activeView === 'tasks' && (
            <TasksView
              tasks={tasks}
              autonomousTasks={autonomousTasks}
              emergencyStopActive={emergencyStopActive}
              onAddTask={(title, dueLabel, priority = 'normal') => {
                const task: TaskItem = {
                  id: uid('task'),
                  title,
                  dueLabel,
                  priority,
                  completed: false,
                  createdAt: Date.now(),
                };
                setTasks((prev) => [task, ...prev]);
                if (currentUser) {
                  syncTaskToFirestore(currentUser.uid, task).catch(() => {});
                }
                authFetch('/api/tasks', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(task),
                }).catch(() => {});
              }}
              onToggleTask={(task) => {
                const updated = { ...task, completed: !task.completed };
                setTasks((prev) =>
                  prev.map((t) => (t.id === task.id ? updated : t))
                );
                if (currentUser) {
                  syncTaskToFirestore(currentUser.uid, updated).catch(() => {});
                }
                authFetch(`/api/tasks/${task.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(updated),
                }).catch(() => {});
              }}
              onDeleteTask={(id) => {
                setTasks((prev) => prev.filter((t) => t.id !== id));
                if (currentUser) {
                  deleteTaskFromFirestore(currentUser.uid, id).catch(() => {});
                }
                authFetch(`/api/tasks/${id}`, { method: 'DELETE' }).catch(() => {});
              }}
              onPlanAutonomousTask={handlePlanAutonomousTask}
              onExecuteAutonomousTask={handleExecuteAutonomousTask}
              onCancelAutonomousTask={handleCancelAutonomousTask}
              onDeleteAutonomousTask={handleDeleteAutonomousTask}
            />
          )}

          {activeView === 'developer' && (
            <DeveloperView
              emergencyStopActive={emergencyStopActive}
              onRefreshAudit={refreshGuardianAudit}
              onAskSakhiCode={(prompt) => {
                setSelectedAgent('developer');
                setPersonalityMode('developer');
                setActiveView('chat');
                handleSendMessage(prompt, []);
              }}
            />
          )}

          {activeView === 'monitor' && (
            <MonitorView
              online={browserOnline}
              onAskSakhiPerformance={(sysTelemetry: SystemTelemetry) => {
                setSelectedAgent('qurio');
                setActiveView('chat');
                handleSendMessage(
                  `Analyze my live ATHZ system telemetry and point out any bottlenecks or notes:\n- Host: ${sysTelemetry.hostname} (${sysTelemetry.platform})\n- CPU: ${sysTelemetry.cpuUsagePercent}% across ${sysTelemetry.cpuCores} cores (load ${sysTelemetry.loadAvg1m})\n- RAM: ${sysTelemetry.memoryUsagePercent}%\n- Disk: ${sysTelemetry.diskUsagePercent ?? 'N/A'}%\n- Ollama: ${sysTelemetry.ollamaReachable ? 'Reachable' : 'Offline'}\n- Thermal note: ${sysTelemetry.temperatureNote}`,
                  []
                );
              }}
            />
          )}

          {activeView === 'voice' && (
            <VoiceView
              voiceSettings={voiceSettings}
              onUpdateVoice={(patch) => {
                const next = { ...voiceSettings, ...patch };
                setVoiceSettings(next);
                persistSetting('voice', next as unknown as Record<string, unknown>);
              }}
              wakeWordListening={wakeWordListening}
              onToggleWakeWordListening={handleToggleWakeWordListening}
              audioLevel={audioLevel}
              isSpeaking={isSpeaking}
              onSpeakText={speakText}
              onStopSpeaking={stopSpeaking}
              onSendVoiceTurn={async (spokenText) => {
                await handleSendMessage(spokenText, []);
              }}
              lastAssistantReply={lastAssistantMessage}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              privacy={privacy}
              onUpdatePrivacy={(patch) => {
                const next = { ...privacy, ...patch };
                setPrivacy(next);
                persistSetting('privacy', next as unknown as Record<string, unknown>);
              }}
              selectedModelId={selectedModelId}
              onSelectModelId={setSelectedModelId}
              frontPageStyle={frontPageStyle}
              onChangeFrontPageStyle={handleChangeFrontPageStyle}
              systemStatus={systemStatus}
              emergencyStopActive={emergencyStopActive}
              onToggleEmergencyStop={handleToggleEmergencyStop}
              auditLog={auditLog}
              onRefreshStatus={refreshSystemStatus}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              onResetWorkspace={handleResetWorkspace}
            />
          )}

          {activeView === 'author' && isAuthorMode && (
            <AuthorConsoleView
              currentUser={currentUser}
              broadcast={liveBroadcast}
              onBroadcastUpdated={handleBroadcastUpdated}
            />
          )}

          {activeView === 'profile' && (
            <ProfileView
              profile={profile}
              userEmail={currentUser.email || undefined}
              onUpdateProfile={(patch) => {
                const next = { ...profile, ...patch };
                setProfile(next);
                if (patch.personalityMode) {
                  setPersonalityMode(patch.personalityMode);
                }
                persistSetting('profile', next as unknown as Record<string, unknown>);
              }}
              onSignOut={handleSignOut}
            />
          )}
        </main>
      </div>
    </div>
  );
}
