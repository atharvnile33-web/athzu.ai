import { useRef, useState } from 'react';
import {
  Cpu,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import type {
  FrontPageStyle,
  GuardianAuditEntry,
  PrivacySettings,
  RoutingMode,
  SystemStatus,
} from '../types';

interface SettingsViewProps {
  privacy: PrivacySettings;
  onUpdatePrivacy: (patch: Partial<PrivacySettings>) => void;
  selectedModelId: string;
  onSelectModelId: (modelId: string) => void;
  frontPageStyle: FrontPageStyle;
  onChangeFrontPageStyle: (style: FrontPageStyle) => void;
  systemStatus: SystemStatus;
  emergencyStopActive: boolean;
  onToggleEmergencyStop: (active: boolean) => Promise<void>;
  auditLog: GuardianAuditEntry[];
  onRefreshStatus: () => Promise<void>;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => Promise<boolean>;
  onResetWorkspace: () => Promise<void>;
}

const ROUTING_MODES: Array<{ id: RoutingMode; label: string; desc: string }> = [
  {
    id: 'auto',
    label: 'Auto (Local First)',
    desc: 'Prioritizes local Ollama models whenever running, seamlessly bridging to ATHZ Cloud when needed.',
  },
  {
    id: 'local',
    label: 'Offline / Local Only',
    desc: 'Strictly routes to local Ollama models with zero external cloud transmission.',
  },
  {
    id: 'cloud',
    label: 'ATHZ Cloud Engine',
    desc: 'Routes requests to the grounded multimodal ATHZ Cloud engine when online.',
  },
];

export function SettingsView({
  privacy,
  onUpdatePrivacy,
  selectedModelId,
  onSelectModelId,
  frontPageStyle,
  onChangeFrontPageStyle,
  systemStatus,
  emergencyStopActive,
  onToggleEmergencyStop,
  auditLog,
  onRefreshStatus,
  onExportBackup,
  onImportBackup,
  onResetWorkspace,
}: SettingsViewProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  const handleFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const text = await file.text();
    const ok = await onImportBackup(text);
    setImportMsg(ok ? 'SQLite backup restored.' : 'Invalid backup JSON file.');
    setTimeout(() => setImportMsg(null), 3000);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] px-4 py-8 sm:px-8 dark:bg-black">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            ATHZ Engine, Guardian & Settings
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Configure intelligent model routing, Home front-page aesthetics, privacy permissions,
            and Guardian controls.
          </p>
        </div>

        {/* Aesthetic Intelligence Routing & Active Engine */}
        <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-300 bg-zinc-100 text-zinc-900 dark:border-neutral-700 dark:bg-[#161616] dark:text-zinc-100">
                <Cpu className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Intelligence Routing & Engine Selection
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {systemStatus.online ? 'Online' : 'Offline'}
                  <span aria-hidden="true"> · </span>
                  {systemStatus.ollamaReachable ? 'Ollama Connected' : 'Ollama Offline'}
                  <span aria-hidden="true"> · </span>
                  {systemStatus.cloudConfigured ? 'ATHZ Cloud Ready' : 'Cloud Unconfigured'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="flex min-h-[36px] items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-800 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Detect Local Models</span>
            </button>
          </div>

          {/* 3 Aesthetic Routing Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {ROUTING_MODES.map((mode) => {
              const active = privacy.routingMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    onUpdatePrivacy({ routingMode: mode.id });
                    if (mode.id === 'auto') onSelectModelId('auto');
                  }}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                    active
                      ? 'border-black bg-black/5 dark:border-white/40 dark:bg-white/10'
                      : 'border-zinc-200 hover:border-zinc-300 dark:border-neutral-800 dark:bg-[#111111] dark:hover:border-neutral-600'
                  }`}
                >
                  <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {mode.label}
                  </span>
                  <span className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {mode.desc}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Aesthetic Model Picker Grid */}
          <div className="space-y-2 pt-1">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Active Engine Override
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <button
                type="button"
                onClick={() => {
                  onSelectModelId('auto');
                  onUpdatePrivacy({ preferredModelId: 'auto' });
                }}
                className={`flex flex-col items-start rounded-xl border px-3.5 py-3 text-left transition-all ${
                  selectedModelId === 'auto'
                    ? 'border-black bg-black/5 text-zinc-950 dark:border-white/40 dark:bg-white/10 dark:text-white'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-300 dark:hover:border-neutral-600'
                }`}
              >
                <span className="text-xs font-semibold">Auto Adaptive Selection</span>
                <span className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Follows routing strategy above
                </span>
              </button>

              {systemStatus.models.map((m) => {
                const selected = selectedModelId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={!m.available}
                    onClick={() => {
                      onSelectModelId(m.id);
                      onUpdatePrivacy({ preferredModelId: m.id });
                    }}
                    className={`flex flex-col items-start rounded-xl border px-3.5 py-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                      selected
                        ? 'border-black bg-black/5 text-zinc-950 dark:border-white/40 dark:bg-white/10 dark:text-white'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-300 dark:hover:border-neutral-600'
                    }`}
                  >
                    <span className="truncate w-full text-xs font-semibold">{m.label}</span>
                    <span className="mt-0.5 truncate w-full text-[11px] text-zinc-500 dark:text-zinc-400">
                      {m.detail || (m.provider === 'ollama' ? 'Local Ollama' : 'Cloud Inference')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1">
            <label
              htmlFor="ollama-url"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Local Ollama Endpoint
            </label>
            <input
              id="ollama-url"
              type="url"
              value={privacy.ollamaUrl}
              onChange={(e) => onUpdatePrivacy({ ollamaUrl: e.target.value })}
              placeholder="http://127.0.0.1:11434"
              className="mt-1.5 min-h-[40px] w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
            />
            {systemStatus.ollamaError && !systemStatus.ollamaReachable && (
              <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                {systemStatus.ollamaError}
              </p>
            )}
          </div>
        </section>

        {/* Home Front Page Aesthetic */}
        <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-300 bg-zinc-100 text-zinc-900 dark:border-neutral-700 dark:bg-[#161616] dark:text-zinc-100">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Home Front Page Style
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Switch between the two signature Athzu front-page compositions.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              {
                id: 'horizon' as const,
                title: 'Horizon & Live Telemetry',
                desc: 'Full Athzu centerpiece with 5 quick action tiles, live clock, and system telemetry panel.',
              },
              {
                id: 'core' as const,
                title: 'Pure Core Emblem',
                desc: 'Minimalist centered orbital ATHZ ring, Athzu wordmark, wave backdrop, and luminous command bar.',
              },
            ].map((item) => {
              const active = frontPageStyle === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeFrontPageStyle(item.id)}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                    active
                      ? 'border-black bg-black/5 dark:border-white/40 dark:bg-white/10'
                      : 'border-zinc-200 hover:border-zinc-300 dark:border-neutral-800 dark:bg-[#111111] dark:hover:border-neutral-600'
                  }`}
                >
                  <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {item.title}
                  </span>
                  <span className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {item.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* ATHZ Guardian Emergency Stop */}
        <section
          className={`flex flex-col gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center sm:justify-between ${
            emergencyStopActive
              ? 'border-red-500/50 bg-red-500/10'
              : 'border-zinc-200 bg-white dark:border-neutral-800 dark:bg-[#0A0A0A]'
          }`}
        >
          <div className="flex items-start gap-3">
            {emergencyStopActive ? (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
            ) : (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
            )}
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                ATHZ Guardian Emergency Stop
              </h2>
              <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">
                {emergencyStopActive
                  ? 'All workspace file writes, developer commands, and autonomous tasks are currently halted.'
                  : 'Immediately halt all autonomous workflows, workspace writes, and command execution.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onToggleEmergencyStop(!emergencyStopActive)}
            className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0 ${
              emergencyStopActive
                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                : 'bg-red-600 text-white hover:bg-red-500'
            }`}
          >
            {emergencyStopActive ? 'Resume Operations' : 'Engage Emergency Stop'}
          </button>
        </section>

        {/* Privacy & Permissions */}
        <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Privacy & Permissions
          </h2>

          {[
            {
              key: 'memoryEnabled' as const,
              title: 'Enable Personal Memory System',
              desc: 'Include user-approved memories from SQLite during conversations.',
            },
            {
              key: 'askBeforeSensitiveTools' as const,
              title: 'Ask permission before saving memories',
              desc: 'Require explicit approval before SAKHI commits new memories.',
            },
            {
              key: 'askBeforeWorkspaceCommands' as const,
              title: 'Ask permission before workspace writes or commands',
              desc: 'Require explicit approval before SAKHI modifies athz_workspace files.',
            },
            {
              key: 'allowWebSearch' as const,
              title: 'Allow online web search grounding',
              desc: 'Permit cloud requests to look up live web sources when online.',
            },
            {
              key: 'allowLocalModelRouting' as const,
              title: 'Allow local Ollama discovery',
              desc: 'Probe local Ollama URL for offline models.',
            },
            {
              key: 'storeHistoryLocally' as const,
              title: 'Persist chat history in local SQLite',
              desc: 'Save conversations in athz_sakhi.db.',
            },
          ].map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-4 py-1.5 cursor-pointer"
            >
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  {item.title}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={privacy[item.key]}
                onChange={(e) => onUpdatePrivacy({ [item.key]: e.target.checked })}
                className="h-4 w-4 accent-black dark:accent-white"
              />
            </label>
          ))}
        </section>

        {/* Guardian Action Audit History */}
        <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Guardian Action History ({auditLog.length})
          </h2>
          {auditLog.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No workspace, memory, or security actions logged yet.
            </p>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-neutral-800 dark:border-neutral-800">
              {auditLog.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono text-zinc-900 dark:text-zinc-200">{entry.actor}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">
                      {entry.action}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="truncate text-zinc-500 dark:text-zinc-400">
                      {entry.target}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                    <span
                      className={
                        entry.decision === 'blocked' || entry.decision === 'emergency_stop'
                          ? 'text-red-500'
                          : 'text-emerald-500'
                      }
                    >
                      {entry.decision}
                    </span>
                    <span className="tabular-nums text-zinc-400">
                      {formatRelativeDay(entry.createdAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Data Portability */}
        <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            SQLite Data & Portability
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onExportBackup}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-800"
            >
              <Download className="h-4 w-4" />
              <span>Export Backup</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => handleFile(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-800"
            >
              <Upload className="h-4 w-4" />
              <span>Restore Backup</span>
            </button>

            {confirmReset ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await onResetWorkspace();
                    setConfirmReset(false);
                  }}
                  className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-500"
                >
                  Confirm Wipe SQLite Data
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[40px] rounded-xl border border-zinc-300 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[40px] rounded-xl px-3 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10"
              >
                Reset Local Data
              </button>
            )}
          </div>

          {importMsg && <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">{importMsg}</p>}
        </section>
      </div>
    </div>
  );
}
