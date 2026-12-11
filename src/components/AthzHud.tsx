import {
  Activity,
  BookOpen,
  Brain,
  Check,
  Copy,
  CornerDownLeft,
  Cpu,
  Globe,
  HardDrive,
  LayoutGrid,
  Megaphone,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useHudLiveVoice } from '../hooks/useHudLiveVoice';
import { isBroadcastActive } from '../lib/broadcast';
import { authFetch } from '../lib/firebase';
import type {
  AgentId,
  AutonomousTask,
  ChatAttachment,
  Conversation,
  GlobalBroadcast,
  GuardianAuditEntry,
  ModelOption,
  PersonalityMode,
  SystemTelemetry,
  ThinkingDepth,
  ToolAction,
} from '../types';

interface AthzHudProps {
  conversation: Conversation;
  globalBroadcast?: GlobalBroadcast;
  online: boolean;
  ollamaReachable: boolean;
  cloudConfigured: boolean;
  currentModelLabel: string;
  availableModels: ModelOption[];
  selectedModelId: string;
  onSelectModelId: (id: string) => void;
  selectedAgent: AgentId;
  onSelectAgent: (agent: AgentId) => void;
  personalityMode: PersonalityMode;
  onSelectPersonalityMode: (mode: PersonalityMode) => void;
  useWebSearch: boolean;
  onToggleWebSearch: () => void;
  thinkingDepth: ThinkingDepth;
  onChangeThinkingDepth: (depth: ThinkingDepth) => void;
  emergencyStopActive: boolean;
  onToggleEmergencyStop: (active: boolean) => Promise<void>;
  isStreaming: boolean;
  isSpeaking: boolean;
  onSendMessage: (text: string, attachments: ChatAttachment[]) => Promise<void>;
  onRecordVoiceTurn: (userText: string, assistantText: string) => void;
  onLiveToolAction: (action: ToolAction) => void;
  onStopStreaming: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onTestVoice?: () => void;
  onApproveAction: (messageId: string, actionIndex: number, action: ToolAction) => void;
  onDismissAction: (messageId: string, actionIndex: number) => void;
  autonomousTasks: AutonomousTask[];
  onPlanAutonomousTask: (goal: string) => Promise<void>;
  onExecuteAutonomousTask: (taskId: string, approvedStepId?: string) => Promise<void>;
  activeMemoryCount: number;
  activeDocumentCount: number;
  auditLog: GuardianAuditEntry[];
  onExitHud: () => void;
}

const PERSONALITY_MODES: Array<{ id: PersonalityMode; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'professional', label: 'Professional' },
  { id: 'developer', label: 'Developer' },
  { id: 'research', label: 'Research' },
  { id: 'casual', label: 'Casual' },
  { id: 'voice_assistant', label: 'Voice' },
];

const QUICK_HUD_PROMPTS: Array<{ label: string; prompt: string }> = [
  { label: 'Brief my tasks', prompt: 'Give me a crisp briefing of my pending tasks and priorities.' },
  { label: 'System check', prompt: 'Summarize system health and engine status right now.' },
  { label: 'Tech headlines', prompt: 'What are the most important AI and tech developments right now?' },
  { label: 'Plan my day', prompt: 'Help me structure an actionable focus plan for today.' },
];

type MobileHudTab = 'voice' | 'telemetry' | 'workflows';

function safeExternalUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function AthzHud({
  conversation,
  globalBroadcast,
  online,
  ollamaReachable,
  cloudConfigured,
  currentModelLabel,
  availableModels,
  selectedModelId,
  onSelectModelId,
  selectedAgent,
  onSelectAgent,
  personalityMode,
  onSelectPersonalityMode,
  useWebSearch,
  onToggleWebSearch,
  thinkingDepth,
  onChangeThinkingDepth,
  emergencyStopActive,
  onToggleEmergencyStop,
  isStreaming,
  isSpeaking,
  onSendMessage,
  onRecordVoiceTurn,
  onLiveToolAction,
  onStopStreaming,
  onSpeakText,
  onStopSpeaking,
  onTestVoice,
  onApproveAction,
  onDismissAction,
  autonomousTasks,
  onPlanAutonomousTask,
  onExecuteAutonomousTask,
  activeMemoryCount,
  activeDocumentCount,
  auditLog,
  onExitHud,
}: AthzHudProps) {
  const [now, setNow] = useState(() => new Date());
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [cpuTrace, setCpuTrace] = useState<number[]>([]);
  const [commandInput, setCommandInput] = useState('');
  const [ttsPulse, setTtsPulse] = useState(0);
  const [batteryText, setBatteryText] = useState<string>('Sensor unavailable');
  const [mobileTab, setMobileTab] = useState<MobileHudTab>('voice');
  const [transcriptView, setTranscriptView] = useState<'latest' | 'history'>('latest');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showGoalInput, setShowGoalInput] = useState(false);
  const [newGoalText, setNewGoalText] = useState('');
  const [planningGoal, setPlanningGoal] = useState(false);

  const didAutoStartRef = useRef(false);
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  const liveVoice = useHudLiveVoice({
    online,
    cloudConfigured,
    personalityMode,
    selectedAgent,
    onTurnComplete: onRecordVoiceTurn,
    onToolAction: onLiveToolAction,
    onFallbackUtterance: (utterance) => onSendMessage(utterance, []),
  });

  const startLiveSession = liveVoice.startSession;
  useEffect(() => {
    if (didAutoStartRef.current) return;
    didAutoStartRef.current = true;
    void startLiveSession();
  }, [startLiveSession]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    const sample = async () => {
      try {
        const res = await authFetch(`/api/telemetry?online=${online ? 'true' : 'false'}`);
        if (res.ok && active) {
          const data = (await res.json()) as SystemTelemetry;
          setTelemetry(data);
          setCpuTrace((prev) => [...prev.slice(-23), data.cpuUsagePercent]);
        }
      } catch {
        // Keep last reading
      }
    };
    sample();
    const id = setInterval(sample, 2500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [online]);

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) =>
          setBatteryText(
            `${Math.round(b.level * 100)}% (${b.charging ? 'Charging' : 'Battery'})`
          )
        )
        .catch(() => setBatteryText('Sensor unavailable'));
    }
  }, []);

  const combinedSpeaking = isSpeaking || liveVoice.voiceState === 'speaking';
  const combinedStreaming = isStreaming || liveVoice.voiceState === 'thinking';

  useEffect(() => {
    if (
      !combinedSpeaking &&
      liveVoice.voiceState !== 'listening' &&
      liveVoice.voiceState !== 'connecting' &&
      !combinedStreaming
    ) {
      setTtsPulse(0);
      return;
    }
    const id = setInterval(() => {
      setTtsPulse((p) => (p + 0.32) % (Math.PI * 2));
    }, 65);
    return () => clearInterval(id);
  }, [combinedSpeaking, combinedStreaming, liveVoice.voiceState]);

  useEffect(() => {
    if (transcriptView === 'history' && transcriptScrollRef.current) {
      transcriptScrollRef.current.scrollTop = transcriptScrollRef.current.scrollHeight;
    }
  }, [transcriptView, conversation.messages.length, isStreaming]);

  const effectiveRingIntensity = useMemo(() => {
    if (liveVoice.outputLevel > 0.02) {
      return Math.min(1, 0.22 + liveVoice.outputLevel * 1.45);
    }
    if (liveVoice.micLevel > 0.02 && !liveVoice.isMuted) {
      return Math.min(1, 0.16 + liveVoice.micLevel * 1.45);
    }
    if (combinedSpeaking) {
      return 0.36 + Math.abs(Math.sin(ttsPulse)) * 0.38;
    }
    if (combinedStreaming) {
      return 0.25 + Math.abs(Math.sin(ttsPulse)) * 0.16;
    }
    if (liveVoice.isLiveActive && !liveVoice.isMuted) {
      return 0.11 + Math.abs(Math.sin(ttsPulse * 0.6)) * 0.08;
    }
    return 0.05;
  }, [
    liveVoice.outputLevel,
    liveVoice.micLevel,
    liveVoice.isMuted,
    liveVoice.isLiveActive,
    combinedSpeaking,
    combinedStreaming,
    ttsPulse,
  ]);

  const eqBars = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const phase = ttsPulse + i * 0.72;
      const base =
        combinedSpeaking || combinedStreaming || (liveVoice.isLiveActive && !liveVoice.isMuted)
          ? 24 + effectiveRingIntensity * (48 + Math.sin(phase) * 28)
          : 18;
      return Math.max(16, Math.min(100, Math.round(base)));
    });
  }, [ttsPulse, effectiveRingIntensity, combinedSpeaking, combinedStreaming, liveVoice.isLiveActive, liveVoice.isMuted]);

  const lastAssistant = useMemo(() => {
    for (let i = conversation.messages.length - 1; i >= 0; i--) {
      if (conversation.messages[i].role === 'assistant') return conversation.messages[i];
    }
    return null;
  }, [conversation.messages]);

  const lastUser = useMemo(() => {
    for (let i = conversation.messages.length - 1; i >= 0; i--) {
      if (conversation.messages[i].role === 'user') return conversation.messages[i];
    }
    return null;
  }, [conversation.messages]);

  const activeWorkflow = useMemo(
    () =>
      autonomousTasks.find(
        (t) =>
          t.status === 'awaiting_approval' || t.status === 'running' || t.status === 'planning'
      ) || autonomousTasks[0],
    [autonomousTasks]
  );

  const tracePoints = useMemo(() => {
    const w = 240;
    const h = 44;
    if (cpuTrace.length < 2) return `0,${h - 4} ${w},${h - 4}`;
    return cpuTrace
      .map((val, idx) => {
        const x = (idx / (cpuTrace.length - 1)) * w;
        const y = h - (Math.min(100, Math.max(0, val)) / 100) * (h - 6) - 3;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [cpuTrace]);

  const ringSegments = useMemo(() => {
    const count = 48;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2;
      const harmonic =
        Math.sin(angle * 3 + ttsPulse) * 0.5 + Math.cos(angle * 5 - ttsPulse * 1.3) * 0.5;
      const len = 8 + effectiveRingIntensity * (22 + harmonic * 15);
      const r1 = 82;
      const r2 = r1 + Math.max(4, len);
      return {
        x1: 120 + Math.cos(angle) * r1,
        y1: 120 + Math.sin(angle) * r1,
        x2: 120 + Math.cos(angle) * r2,
        y2: 120 + Math.sin(angle) * r2,
      };
    });
  }, [effectiveRingIntensity, ttsPulse]);

  const dispatchCommand = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isStreaming) return;
    // If Web Search or Deep Reasoning is requested, route through ATHZ Intelligence Engine so grounding & citations run
    if (
      !useWebSearch &&
      thinkingDepth !== 'high' &&
      liveVoice.isLiveActive &&
      !liveVoice.isFallbackMode &&
      liveVoice.sendTextToLive(trimmed)
    ) {
      return;
    }
    liveVoice.clearLiveTranscripts();
    await onSendMessage(trimmed, []);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commandInput.trim();
    if (!trimmed || isStreaming) return;
    setCommandInput('');
    await dispatchCommand(trimmed);
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const goal = newGoalText.trim();
    if (!goal || planningGoal || emergencyStopActive) return;
    setPlanningGoal(true);
    try {
      await onPlanAutonomousTask(goal);
      setNewGoalText('');
      setShowGoalInput(false);
    } finally {
      setPlanningGoal(false);
    }
  };

  const hasActiveBroadcast = isBroadcastActive(globalBroadcast, now.getTime());

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col overflow-x-hidden bg-black text-zinc-100 select-none"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 38%, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.02) 35%, rgba(0, 0, 0, 1) 70%)',
      }}
    >
      {/* Slim Black Top Author Announcement Strip (visible inside HUD too) */}
      {hasActiveBroadcast && globalBroadcast && (
        <div
          role="status"
          aria-live="polite"
          title={globalBroadcast.message}
          className="flex h-7 shrink-0 items-center gap-2 overflow-hidden border-b border-neutral-800 bg-black px-3 text-[11px] text-zinc-300 sm:px-6"
        >
          <Megaphone className="h-3 w-3 shrink-0 text-zinc-400" />
          <div className="athz-ticker-viewport min-w-0 flex-1">
            <span className="athz-ticker-track font-medium">
              {globalBroadcast.message}
            </span>
          </div>
        </div>
      )}

      {/* Top HUD Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-neutral-800 bg-[#0A0A0A]/95 px-3 sm:gap-4 sm:px-6 backdrop-blur-xs">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/25 bg-white/10 text-zinc-100"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 2L13.5 12.5H2.5L8 2Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <circle cx="8" cy="9.5" r="1.3" fill="currentColor" />
            </svg>
          </span>
          <span className="font-display text-xs sm:text-sm font-semibold tracking-wide text-zinc-50 truncate">
            ATHZU HUD
          </span>
          <span className="hidden sm:inline text-zinc-600" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline font-mono text-xs text-zinc-300 whitespace-nowrap">
            SAKHI
          </span>
        </div>

        <div className="hidden lg:flex items-center gap-3 text-xs font-mono text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-xs ${
                online ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {online
              ? ollamaReachable
                ? 'Online + Ollama'
                : 'Online · Cloud'
              : ollamaReachable
                ? 'Offline · Local'
                : 'Offline'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-zinc-200">{currentModelLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="uppercase text-zinc-200">
            {lastAssistant?.agentUsed === 'developer' || selectedAgent === 'developer'
              ? 'DEVELOPER'
              : selectedAgent === 'auto' && !lastAssistant?.agentUsed
                ? 'AUTO (QURIO / DEV)'
                : 'QURIO'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onToggleEmergencyStop(!emergencyStopActive)}
            className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              emergencyStopActive
                ? 'border-red-500/60 bg-red-500/20 text-red-300 hover:bg-red-500/30'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-red-500/50 hover:text-red-300'
            }`}
          >
            {emergencyStopActive ? (
              <ShieldAlert className="h-3.5 w-3.5 text-red-400 shrink-0" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            )}
            <span className="sm:hidden">{emergencyStopActive ? 'Stopped' : 'Stop'}</span>
            <span className="hidden sm:inline">
              {emergencyStopActive ? 'Stop Engaged' : 'Emergency Stop'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              liveVoice.stopSession();
              onExitHud();
            }}
            className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#111111] px-2.5 sm:px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 whitespace-nowrap"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-zinc-200 shrink-0" />
            <span className="sm:hidden">Normal</span>
            <span className="hidden sm:inline">Normal Mode</span>
          </button>
        </div>
      </header>

      {/* Mobile HUD Navigation Switcher (< lg) */}
      <nav
        aria-label="HUD sections"
        className="grid grid-cols-3 gap-1.5 border-b border-neutral-800 bg-[#080808] px-3 py-2 lg:hidden shrink-0"
      >
        {(
          [
            { id: 'voice', label: 'Voice & Chat', icon: Mic },
            { id: 'telemetry', label: 'Telemetry', icon: Cpu },
            { id: 'workflows', label: 'Workflows', icon: Brain },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = mobileTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors ${
                active
                  ? 'border-white bg-white text-black'
                  : 'border-zinc-800 bg-[#111111] text-zinc-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Main HUD Workspace */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 sm:gap-4 overflow-y-auto p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5 lg:grid lg:grid-cols-12 lg:overflow-hidden">
        {/* Left Column: Real Telemetry & Routing */}
        <section
          className={`${
            mobileTab === 'telemetry' ? 'flex' : 'hidden lg:flex'
          } flex-col gap-3 rounded-xl border border-zinc-800/80 bg-[#0A0A0A]/80 p-4 lg:order-1 lg:col-span-3 lg:min-h-0 lg:overflow-y-auto`}
        >
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-400">
              System Telemetry
            </h2>
            <Activity className="h-4 w-4 text-zinc-200" />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>CPU</span>
                <Cpu className="h-3.5 w-3.5 text-zinc-200" />
              </div>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-50">
                {telemetry ? `${telemetry.cpuUsagePercent}%` : '—'}
              </p>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>Memory</span>
                <Activity className="h-3.5 w-3.5 text-zinc-300" />
              </div>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-zinc-50">
                {telemetry ? `${telemetry.memoryUsagePercent}%` : '—'}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3">
            <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-400">
              <span>CPU Load Trace</span>
              <span className="font-mono tabular-nums text-zinc-200">
                {telemetry ? `load ${telemetry.loadAvg1m}` : 'sampling'}
              </span>
            </div>
            <svg viewBox="0 0 240 44" className="h-11 w-full overflow-visible">
              <polyline
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={tracePoints}
              />
            </svg>
          </div>

          <div className="space-y-2 rounded-lg border border-zinc-800/90 bg-[#111111] p-3 text-xs font-mono">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-zinc-400">
                <HardDrive className="h-3.5 w-3.5" />
                <span>Disk</span>
              </span>
              <span className="tabular-nums text-zinc-200">
                {telemetry?.diskUsagePercent != null ? `${telemetry.diskUsagePercent}%` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-400">Ollama</span>
              <span className={ollamaReachable ? 'text-emerald-400' : 'text-zinc-500'}>
                {ollamaReachable ? 'Connected' : 'Offline'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-400">Battery</span>
              <span className="truncate max-w-[140px] text-zinc-300">{batteryText}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-400">Host</span>
              <span className="truncate max-w-[140px] text-zinc-300">
                {telemetry ? telemetry.platform : 'sampling'}
              </span>
            </div>
          </div>

          <div className="mt-auto space-y-2.5 pt-2 border-t border-zinc-800/80">
            <div>
              <label className="block text-[11px] font-mono text-zinc-400 mb-1">
                Model Route
              </label>
              <select
                value={selectedModelId}
                onChange={(e) => onSelectModelId(e.target.value)}
                className="min-h-[36px] w-full rounded-lg border border-zinc-800 bg-[#111111] px-2.5 text-xs text-zinc-200 focus:border-white focus:outline-none"
              >
                <option value="auto">Auto (Local first)</option>
                {availableModels.map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.available}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-zinc-400 mb-1">
                Active Agent
              </label>
              <select
                value={selectedAgent}
                onChange={(e) => onSelectAgent(e.target.value as AgentId)}
                className="min-h-[36px] w-full rounded-lg border border-zinc-800 bg-[#111111] px-2.5 text-xs text-zinc-200 focus:border-white focus:outline-none"
              >
                <option value="auto">Auto (Smart Search)</option>
                <option value="qurio">Qurio (All-in-One)</option>
                <option value="developer">Developer</option>
              </select>
            </div>

            <div>
              <span className="block text-[11px] font-mono text-zinc-400 mb-1">
                Intelligence Speed
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-zinc-800 bg-[#111111] p-1">
                {(
                  [
                    { id: 'low', label: 'Fast' },
                    { id: 'medium', label: 'Balanced' },
                    { id: 'high', label: 'Deep' },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onChangeThinkingDepth(d.id)}
                    className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                      thinkingDepth === d.id
                        ? 'bg-white text-black'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Center Stage: Core Visualizer + Live Dialogue */}
        <section
          className={`${
            mobileTab === 'voice' ? 'flex' : 'hidden lg:flex'
          } min-h-0 flex-1 flex-col justify-between gap-3.5 rounded-xl border border-zinc-800/80 bg-[#0A0A0A]/85 p-3.5 sm:p-5 lg:order-2 lg:col-span-6`}
        >
          {/* Clock & Mode Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <p className="font-mono text-xl sm:text-2xl font-semibold tabular-nums tracking-tight text-zinc-50">
                {now.toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </p>
              <p className="font-mono text-[11px] sm:text-xs text-zinc-400">
                {now.toLocaleDateString([], {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                })}
              </p>
            </div>

            <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-zinc-800/80 bg-[#111111] p-1">
              {PERSONALITY_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectPersonalityMode(m.id)}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                    personalityMode === m.id
                      ? 'bg-white text-black'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Acoustic Visualizer Ring — Interactive Voice Orb */}
          <div className="flex flex-col items-center justify-center py-0.5">
            <button
              type="button"
              onClick={liveVoice.toggleSession}
              aria-label={liveVoice.isLiveActive ? 'Stop live voice' : 'Start live voice'}
              className="group relative flex h-40 w-40 sm:h-52 sm:w-52 items-center justify-center rounded-full focus:outline-none"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-4 rounded-full transition-opacity duration-150"
                style={{
                  opacity: Math.min(0.85, effectiveRingIntensity),
                  boxShadow: '0 0 42px rgba(255, 255, 255, 0.14)',
                }}
              />
              <svg viewBox="0 0 240 240" className="h-full w-full">
                <circle
                  cx="120"
                  cy="120"
                  r="80"
                  fill="none"
                  stroke={
                    liveVoice.isLiveActive
                      ? 'rgba(255, 255, 255, 0.42)'
                      : 'rgba(255, 255, 255, 0.22)'
                  }
                  strokeWidth="1.25"
                />
                <circle
                  cx="120"
                  cy="120"
                  r="64"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.16)"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
                {ringSegments.map((seg, i) => (
                  <line
                    key={i}
                    x1={seg.x1}
                    y1={seg.y1}
                    x2={seg.x2}
                    y2={seg.y2}
                    stroke={
                      liveVoice.isMuted
                        ? '#71717A'
                        : combinedSpeaking
                          ? '#FFFFFF'
                          : liveVoice.isLiveActive
                            ? '#E4E4E7'
                            : combinedStreaming
                              ? '#D4D4D8'
                              : '#3F3F46'
                    }
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  />
                ))}
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-display text-lg sm:text-xl font-semibold tracking-tight text-zinc-50">
                  SAKHI
                </span>
                <span className="mt-0.5 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-zinc-200">
                  {liveVoice.voiceState === 'connecting'
                    ? 'Connecting'
                    : liveVoice.isMuted
                      ? 'Mic Muted'
                      : combinedSpeaking
                        ? 'Speaking'
                        : combinedStreaming
                          ? 'Thinking'
                          : liveVoice.isLiveActive
                            ? 'Listening'
                            : 'Tap to Talk'}
                </span>
                <div className="mt-1.5 flex h-4 items-end justify-center gap-0.5" aria-hidden="true">
                  {eqBars.map((pct, idx) => (
                    <span
                      key={idx}
                      className={`w-1 rounded-full transition-[height] duration-75 ${
                        liveVoice.isMuted
                          ? 'bg-zinc-600'
                          : combinedSpeaking || liveVoice.isLiveActive
                            ? 'bg-white'
                            : 'bg-zinc-700'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  ))}
                </div>
                {liveVoice.isLiveActive && !liveVoice.isMuted && (
                  <span className="mt-1 font-mono text-[10px] tabular-nums text-zinc-400">
                    {liveVoice.isFallbackMode ? 'Local Voice' : 'Live Gemini'}
                  </span>
                )}
              </div>
            </button>

            <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={liveVoice.toggleSession}
                className={`flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  liveVoice.isLiveActive
                    ? 'border-white/70 bg-white text-black hover:bg-zinc-200'
                    : 'border-zinc-700 bg-[#111111] text-zinc-100 hover:bg-zinc-800'
                }`}
              >
                {liveVoice.isLiveActive ? (
                  <>
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>End Voice</span>
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5" />
                    <span>Start Voice</span>
                  </>
                )}
              </button>

              {liveVoice.isLiveActive && (
                <button
                  type="button"
                  onClick={liveVoice.toggleMute}
                  className={`flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    liveVoice.isMuted
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-zinc-700 bg-[#111111] text-zinc-200 hover:bg-zinc-800'
                  }`}
                >
                  {liveVoice.isMuted ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" />
                      <span>Unmute</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>Mute</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={onToggleWebSearch}
                title="Toggle live web search for HUD queries"
                className={`flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  useWebSearch
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-700 bg-[#111111] text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Web</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeThinkingDepth(
                    thinkingDepth === 'low' ? 'medium' : thinkingDepth === 'medium' ? 'high' : 'low'
                  )
                }
                title="Cycle response speed (Fast / Balanced / Deep)"
                className={`hidden sm:flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  thinkingDepth === 'high'
                    ? 'border-white bg-white text-black'
                    : 'border-zinc-700 bg-[#111111] text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>
                  {thinkingDepth === 'low'
                    ? 'Fast'
                    : thinkingDepth === 'medium'
                      ? 'Balanced'
                      : 'Deep'}
                </span>
              </button>

              {combinedSpeaking && (
                <button
                  type="button"
                  onClick={() => {
                    liveVoice.interruptAssistant();
                    onStopSpeaking();
                  }}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#111111] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                >
                  <VolumeX className="h-3.5 w-3.5 text-amber-400" />
                  <span>Interrupt</span>
                </button>
              )}

              {onTestVoice && !liveVoice.isLiveActive && !combinedSpeaking && (
                <button
                  type="button"
                  onClick={onTestVoice}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#111111] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 whitespace-nowrap"
                >
                  <Volume2 className="h-3.5 w-3.5 text-zinc-200" />
                  <span>Test Voice</span>
                </button>
              )}

              {isStreaming && (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}
            </div>

            {liveVoice.voiceError && (
              <p className="mt-2 max-w-md rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-center text-xs text-amber-200">
                {liveVoice.voiceError}
              </p>
            )}
          </div>

          {/* Active Dialogue Response Viewport */}
          <div className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-lg border border-zinc-800/90 bg-[#050505]/95 select-text">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-3 py-2 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTranscriptView('latest')}
                  className={`rounded-md px-2 py-1 font-mono transition-colors ${
                    transcriptView === 'latest'
                      ? 'bg-white text-black font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Latest Turn
                </button>
                <button
                  type="button"
                  onClick={() => setTranscriptView('history')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-mono transition-colors ${
                    transcriptView === 'history'
                      ? 'bg-white text-black font-semibold'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <MessageSquare className="h-3 w-3" />
                  <span>Feed ({conversation.messages.length})</span>
                </button>
              </div>

              {lastAssistant?.text && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      combinedSpeaking
                        ? onStopSpeaking()
                        : onSpeakText(liveVoice.liveAssistantTranscript || lastAssistant.text)
                    }
                    title={combinedSpeaking ? 'Stop speaking' : 'Read aloud'}
                    className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    {combinedSpeaking ? (
                      <VolumeX className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        lastAssistant.id,
                        liveVoice.liveAssistantTranscript || lastAssistant.text
                      )
                    }
                    title="Copy reply"
                    className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  >
                    {copiedId === lastAssistant.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              )}
            </div>

            <div
              ref={transcriptScrollRef}
              className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-4"
            >
              {transcriptView === 'history' && conversation.messages.length > 0 ? (
                <div className="space-y-3">
                  {conversation.messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-lg border px-3 py-2.5 text-sm ${
                        msg.role === 'user'
                          ? 'border-zinc-800 bg-[#111111] text-zinc-200'
                          : 'border-zinc-800/80 bg-[#0A0A0A] text-zinc-100'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                        <span>{msg.role === 'user' ? 'YOU' : 'SAKHI'}</span>
                        {msg.modelUsed && <span>{msg.modelUsed}</span>}
                      </div>
                      {msg.error ? (
                        <p className="text-red-400 text-xs">{msg.error}</p>
                      ) : (
                        <div className="ai-prose text-sm text-zinc-200">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {msg.text || (msg.role === 'assistant' ? 'Thinking…' : '')}
                          </ReactMarkdown>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  {(liveVoice.liveUserTranscript || lastUser?.text) && (
                    <p className="mb-2.5 border-b border-zinc-800/80 pb-2 text-xs text-zinc-300">
                      <span className="font-mono text-zinc-500">YOU · </span>
                      {liveVoice.liveUserTranscript || lastUser?.text}
                    </p>
                  )}

                  {lastAssistant?.actions && lastAssistant.actions.length > 0 && (
                    <div className="mb-3 space-y-1.5">
                      {lastAssistant.actions.map((act, aIdx) =>
                        act.requiresApproval && !act.approved && !act.dismissed ? (
                          <div
                            key={act.id || aIdx}
                            className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                          >
                            <span className="truncate">{act.summary}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => onApproveAction(lastAssistant.id, aIdx, act)}
                                className="rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-zinc-200"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => onDismissAction(lastAssistant.id, aIdx)}
                                className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
                              >
                                Decline
                              </button>
                            </div>
                          </div>
                        ) : null
                      )}
                    </div>
                  )}

                  {lastAssistant?.error ? (
                    <p className="text-sm text-red-400">{lastAssistant.error}</p>
                  ) : liveVoice.liveAssistantTranscript || lastAssistant?.text ? (
                    <>
                      <div className="ai-prose text-sm text-zinc-200">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            a: ({ href, children, ...props }) => {
                              const safeHref = safeExternalUrl(href);
                              if (!safeHref) {
                                return <span className="underline">{children}</span>;
                              }
                              return (
                                <a
                                  {...props}
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  {children}
                                </a>
                              );
                            },
                          }}
                        >
                          {liveVoice.liveAssistantTranscript || lastAssistant?.text || ''}
                        </ReactMarkdown>
                      </div>

                      {lastAssistant?.citations && lastAssistant.citations.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-zinc-800/70 pt-2">
                          {lastAssistant.citations.map((c, idx) => (
                            <span
                              key={`${c.documentId}-${idx}`}
                              className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-[#111111] px-2 py-0.5 text-[11px] text-zinc-300"
                            >
                              <BookOpen className="h-3 w-3 text-zinc-400" />
                              <span className="truncate max-w-[160px]">{c.documentName}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {lastAssistant?.sources && lastAssistant.sources.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-zinc-800/70 pt-2">
                          {lastAssistant.sources.map((src, idx) => {
                            const safeHref = safeExternalUrl(src.uri);
                            if (!safeHref) return null;
                            return (
                              <a
                                key={`${src.uri}-${idx}`}
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-[#111111] px-2 py-0.5 text-[11px] text-zinc-200 hover:border-white/50"
                              >
                                <Globe className="h-3 w-3 text-zinc-400" />
                                <span className="truncate max-w-[180px]">{src.title}</span>
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-sm text-zinc-400">
                        {liveVoice.isLiveActive
                          ? 'Listening — speak naturally with Sakhi anytime, or tap a quick command:'
                          : 'Tap the Sakhi orb, type a command, or choose a quick action:'}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {QUICK_HUD_PROMPTS.map((qp) => (
                          <button
                            key={qp.label}
                            type="button"
                            onClick={() => void dispatchCommand(qp.prompt)}
                            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-[#111111] px-3 py-2 text-left text-xs text-zinc-300 transition-colors hover:border-zinc-600 hover:text-white"
                          >
                            <Sparkles className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <span className="truncate">{qp.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Floating HUD Command Bar */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder={
                useWebSearch
                  ? 'Ask SAKHI with live web search…'
                  : liveVoice.isLiveActive
                    ? 'Speak naturally or type to SAKHI…'
                    : 'Issue command to SAKHI…'
              }
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-zinc-700/90 bg-[#111111] px-3.5 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white focus:outline-none select-text"
            />
            <button
              type="submit"
              disabled={!commandInput.trim() || isStreaming}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-white px-4 text-xs font-medium text-black hover:bg-zinc-200 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <span>Execute</span>
              <CornerDownLeft className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>

        {/* Right Column: Autonomous Tasks, Memory, Guardian */}
        <section
          className={`${
            mobileTab === 'workflows' ? 'flex' : 'hidden lg:flex'
          } flex-col gap-3 rounded-xl border border-zinc-800/80 bg-[#0A0A0A]/80 p-4 lg:order-3 lg:col-span-3 lg:min-h-0 lg:overflow-y-auto`}
        >
          <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Agents & Context
            </h2>
            <Brain className="h-4 w-4 text-zinc-300" />
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3">
              <div className="flex items-center justify-between text-zinc-400">
                <span>Memories</span>
                <Brain className="h-3.5 w-3.5 text-zinc-200" />
              </div>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-zinc-100">
                {activeMemoryCount}
              </p>
            </div>

            <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3">
              <div className="flex items-center justify-between text-zinc-400">
                <span>RAG Docs</span>
                <BookOpen className="h-3.5 w-3.5 text-zinc-300" />
              </div>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-zinc-100">
                {activeDocumentCount}
              </p>
            </div>
          </div>

          {/* Active Autonomous Workflow + Quick Goal Launcher */}
          <div className="rounded-lg border border-zinc-800/90 bg-[#111111] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                Autonomous Workflow
              </span>
              <button
                type="button"
                onClick={() => setShowGoalInput((v) => !v)}
                disabled={emergencyStopActive}
                title="Plan new autonomous goal"
                className="inline-flex items-center gap-1 rounded border border-zinc-700 px-2 py-0.5 text-[10px] font-mono text-zinc-200 hover:border-white disabled:opacity-40"
              >
                {showGoalInput ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                <span>{showGoalInput ? 'Close' : 'New Goal'}</span>
              </button>
            </div>

            {showGoalInput && (
              <form onSubmit={handleCreateGoal} className="space-y-2">
                <input
                  type="text"
                  value={newGoalText}
                  onChange={(e) => setNewGoalText(e.target.value)}
                  placeholder="Describe goal to plan…"
                  className="min-h-[36px] w-full rounded-md border border-zinc-700 bg-black px-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newGoalText.trim() || planningGoal}
                  className="flex min-h-[32px] w-full items-center justify-center rounded-md bg-white px-3 text-xs font-medium text-black hover:bg-zinc-200 disabled:opacity-45"
                >
                  {planningGoal ? 'Planning…' : 'Plan Multi-Step Workflow'}
                </button>
              </form>
            )}

            {activeWorkflow ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-zinc-100 line-clamp-2">
                    {activeWorkflow.goal}
                  </p>
                  <span className="font-mono text-[10px] capitalize text-zinc-400 shrink-0">
                    {activeWorkflow.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {activeWorkflow.steps.slice(0, 5).map((step, idx) => (
                    <div
                      key={step.id}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate text-zinc-300">
                        <span className="font-mono text-zinc-500 mr-1.5">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        {step.title}
                      </span>
                      <span
                        className={`font-mono shrink-0 ${
                          step.status === 'completed'
                            ? 'text-emerald-400'
                            : step.status === 'awaiting_approval'
                              ? 'text-amber-400'
                              : 'text-zinc-500'
                        }`}
                      >
                        {step.status === 'completed'
                          ? 'done'
                          : step.status === 'awaiting_approval'
                            ? 'approval'
                            : step.status}
                      </span>
                    </div>
                  ))}
                </div>

                {activeWorkflow.steps.some((s) => s.status === 'awaiting_approval') &&
                  !emergencyStopActive && (
                    <button
                      type="button"
                      onClick={() => {
                        const waitStep = activeWorkflow.steps.find(
                          (s) => s.status === 'awaiting_approval'
                        );
                        if (waitStep) onExecuteAutonomousTask(activeWorkflow.id, waitStep.id);
                      }}
                      className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-md bg-white px-3 text-xs font-medium text-black hover:bg-zinc-200"
                    >
                      <Play className="h-3 w-3" />
                      <span>Approve & Advance Step</span>
                    </button>
                  )}
              </>
            ) : (
              <p className="text-xs text-zinc-500">
                No active autonomous workflows queued. Tap New Goal to start one.
              </p>
            )}
          </div>

          {/* Guardian Audit Stream */}
          <div className="flex-1 rounded-lg border border-zinc-800/90 bg-[#111111] p-3 overflow-y-auto">
            <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
              Guardian Audit Log
            </p>
            {auditLog.length === 0 ? (
              <p className="text-xs text-zinc-500">No security events logged yet.</p>
            ) : (
              <div className="space-y-2">
                {auditLog.slice(0, 6).map((item) => (
                  <div key={item.id} className="text-[11px] border-b border-zinc-800/70 pb-1.5">
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-zinc-200">{item.actor}</span>
                      <span
                        className={
                          item.decision === 'blocked' || item.decision === 'emergency_stop'
                            ? 'text-red-400'
                            : 'text-emerald-400'
                        }
                      >
                        {item.decision}
                      </span>
                    </div>
                    <p className="truncate text-zinc-300">{item.action}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
