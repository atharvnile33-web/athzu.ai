import { useEffect, useState } from 'react';
import { Activity, Battery, Cpu, HardDrive, RefreshCw, Wifi } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { SystemTelemetry } from '../types';

interface MonitorViewProps {
  online: boolean;
  onAskSakhiPerformance: (telemetry: SystemTelemetry) => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return 'Unavailable';
  const gb = bytes / (1024 ** 3);
  return `${gb.toFixed(1)} GB`;
}

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}h ${mins}m`;
}

function SparkChart({
  values,
  strokeClass,
  label,
}: {
  values: number[];
  strokeClass: string;
  label: string;
}) {
  const width = 360;
  const height = 84;
  const pts =
    values.length > 1
      ? values
          .map((v, i) => {
            const x = (i / Math.max(1, values.length - 1)) * width;
            const y = height - (Math.min(100, Math.max(0, v)) / 100) * (height - 8) - 4;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${height - 4} ${width},${height - 4}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-20 w-full overflow-visible"
      role="img"
      aria-label={label}
    >
      <line
        x1="0"
        y1={height / 2}
        x2={width}
        y2={height / 2}
        stroke="currentColor"
        className="text-zinc-200 dark:text-zinc-800"
        strokeDasharray="3 3"
      />
      <polyline
        fill="none"
        stroke="currentColor"
        className={strokeClass}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={pts}
      />
    </svg>
  );
}

export function MonitorView({ online, onAskSakhiPerformance }: MonitorViewProps) {
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);
  const [batteryText, setBatteryText] = useState<string>('Unavailable in browser');

  const fetchTelemetry = async () => {
    try {
      const res = await authFetch(`/api/telemetry?online=${online ? 'true' : 'false'}`);
      if (res.ok) {
        const data = (await res.json()) as SystemTelemetry;
        setTelemetry(data);
        setCpuHistory((prev) => [...prev.slice(-29), data.cpuUsagePercent]);
        setMemHistory((prev) => [...prev.slice(-29), data.memoryUsagePercent]);
      }
    } catch {
      // Keep last reading
    }
  };

  useEffect(() => {
    fetchTelemetry();
    const id = setInterval(fetchTelemetry, 2500);
    return () => clearInterval(id);
  }, [online]);

  useEffect(() => {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) => {
          setBatteryText(
            `${Math.round(b.level * 100)}% (${b.charging ? 'Charging' : 'Discharging'})`
          );
        })
        .catch(() => setBatteryText('Unavailable in browser'));
    }
  }, []);

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              ATHZ System Monitor
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Real-time host container CPU, memory, storage, and connectivity telemetry.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchTelemetry}
              className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-neutral-900"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Sample Now</span>
            </button>

            {telemetry && (
              <button
                type="button"
                onClick={() => onAskSakhiPerformance(telemetry)}
                className="flex min-h-[38px] items-center gap-1.5 rounded-lg bg-black px-3.5 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                <Activity className="h-3.5 w-3.5" />
                <span>Analyze with SAKHI</span>
              </button>
            )}
          </div>
        </div>

        {/* 4 Metric Readouts */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>CPU Utilization</span>
              <Cpu className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {telemetry ? `${telemetry.cpuUsagePercent}%` : '—'}
            </p>
            <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {telemetry
                ? `${telemetry.cpuCores} cores · load ${telemetry.loadAvg1m}`
                : 'Sampling…'}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Memory (RAM)</span>
              <Activity className="h-4 w-4 text-zinc-700 dark:text-zinc-300" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {telemetry ? `${telemetry.memoryUsagePercent}%` : '—'}
            </p>
            <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {telemetry
                ? `${formatBytes(telemetry.usedMemoryBytes)} / ${formatBytes(telemetry.totalMemoryBytes)}`
                : 'Sampling…'}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Storage</span>
              <HardDrive className="h-4 w-4 text-zinc-400" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {telemetry?.diskUsagePercent !== null && telemetry?.diskUsagePercent !== undefined
                ? `${telemetry.diskUsagePercent}%`
                : '—'}
            </p>
            <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {telemetry
                ? `${formatBytes(telemetry.diskUsedBytes)} / ${formatBytes(telemetry.diskTotalBytes)}`
                : 'Sampling…'}
            </p>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Connectivity & Battery</span>
              <Wifi className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="mt-2 font-mono text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              {telemetry?.networkOnline ? 'Online' : 'Offline'} ·{' '}
              {telemetry?.ollamaReachable ? 'Ollama Up' : 'Ollama Off'}
            </p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
              <Battery className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{batteryText}</span>
            </p>
          </div>
        </div>

        {/* Live Time-Series Charts */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                CPU Load History
              </h2>
              <span className="font-mono text-xs tabular-nums text-zinc-900 dark:text-zinc-100">
                {telemetry ? `${telemetry.cpuUsagePercent}%` : '—'}
              </span>
            </div>
            <SparkChart
              values={cpuHistory}
              strokeClass="text-black dark:text-white"
              label="CPU history graph"
            />
          </div>

          <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Memory Pressure History
              </h2>
              <span className="font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400">
                {telemetry ? `${telemetry.memoryUsagePercent}%` : '—'}
              </span>
            </div>
            <SparkChart
              values={memHistory}
              strokeClass="text-zinc-600 dark:text-zinc-400"
              label="Memory history graph"
            />
          </div>
        </div>

        {/* Host Details */}
        {telemetry && (
          <div className="rounded-xl border border-zinc-200 bg-white p-5 text-xs dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <h2 className="mb-3 font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Host Environment Details
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 font-mono text-zinc-600 dark:text-zinc-400">
              <p>Host: {telemetry.hostname}</p>
              <p>Platform: {telemetry.platform}</p>
              <p>Processor: {telemetry.cpuModel}</p>
              <p>Uptime: {formatUptime(telemetry.uptimeSeconds)}</p>
              <p className="sm:col-span-2">Thermal Sensor: {telemetry.temperatureNote}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
