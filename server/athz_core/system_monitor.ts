import fs from 'fs';
import os from 'os';
import type { SystemTelemetry } from '../../src/types.ts';

let previousCpuSnapshot = snapshotCpuTimes();

function snapshotCpuTimes(): { idle: number; total: number } {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

function measureCpuPercent(): number {
  const current = snapshotCpuTimes();
  const idleDiff = current.idle - previousCpuSnapshot.idle;
  const totalDiff = current.total - previousCpuSnapshot.total;
  previousCpuSnapshot = current;
  if (totalDiff <= 0) {
    const load = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    return Math.min(100, Number(((load / cores) * 100).toFixed(1)));
  }
  const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
  return Math.max(0, Math.min(100, Number(usage.toFixed(1))));
}

export function collectSystemTelemetry(params: {
  networkOnline: boolean;
  ollamaReachable: boolean;
}): SystemTelemetry {
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memPct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0;

  let diskTotalBytes: number | null = null;
  let diskUsedBytes: number | null = null;
  let diskUsagePercent: number | null = null;

  try {
    const stats = fs.statfsSync(process.cwd());
    const total = stats.blocks * stats.bsize;
    const avail = stats.bavail * stats.bsize;
    const used = Math.max(0, total - avail);
    diskTotalBytes = total;
    diskUsedBytes = used;
    diskUsagePercent = total > 0 ? Number(((used / total) * 100).toFixed(1)) : null;
  } catch {
    diskTotalBytes = null;
  }

  let temperatureNote = 'Thermal sensor unavailable in container environment';
  try {
    const thermalPath = '/sys/class/thermal/thermal_zone0/temp';
    if (fs.existsSync(thermalPath)) {
      const raw = Number(fs.readFileSync(thermalPath, 'utf-8').trim());
      if (Number.isFinite(raw) && raw > 0) {
        temperatureNote = `${(raw / 1000).toFixed(1)} °C`;
      }
    }
  } catch {
    // Keep honest unavailable note
  }

  return {
    timestamp: Date.now(),
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.arch()}`,
    cpuModel: cpus[0]?.model || 'Host CPU',
    cpuCores: cpus.length,
    cpuUsagePercent: measureCpuPercent(),
    loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
    totalMemoryBytes: totalMem,
    usedMemoryBytes: usedMem,
    memoryUsagePercent: memPct,
    diskTotalBytes,
    diskUsedBytes,
    diskUsagePercent,
    uptimeSeconds: Math.floor(os.uptime()),
    temperatureNote,
    networkOnline: params.networkOnline,
    ollamaReachable: params.ollamaReachable,
  };
}
