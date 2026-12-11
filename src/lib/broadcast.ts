import type { GlobalBroadcast } from '../types.ts';

export const BROADCAST_TTL_MS = 12 * 60 * 60 * 1000;

export function getBroadcastExpiresAt(
  broadcast: Pick<GlobalBroadcast, 'active' | 'message' | 'updatedAt' | 'expiresAt'> | null | undefined
): number {
  if (!broadcast || !broadcast.active || !broadcast.message?.trim()) {
    return 0;
  }
  if (typeof broadcast.expiresAt === 'number' && broadcast.expiresAt > 0) {
    return broadcast.expiresAt;
  }
  const baseUpdatedAt = Number(broadcast.updatedAt) || 0;
  if (baseUpdatedAt > 0) {
    return baseUpdatedAt + BROADCAST_TTL_MS;
  }
  return 0;
}

export function isBroadcastExpired(
  broadcast: Pick<GlobalBroadcast, 'active' | 'message' | 'updatedAt' | 'expiresAt'> | null | undefined,
  now = Date.now()
): boolean {
  if (!broadcast || !broadcast.active || !broadcast.message?.trim()) {
    return true;
  }
  const expiresAt = getBroadcastExpiresAt(broadcast);
  if (expiresAt <= 0) {
    return false;
  }
  return now >= expiresAt;
}

export function isBroadcastActive(
  broadcast: Pick<GlobalBroadcast, 'active' | 'message' | 'updatedAt' | 'expiresAt'> | null | undefined,
  now = Date.now()
): boolean {
  return Boolean(
    broadcast &&
      broadcast.active &&
      typeof broadcast.message === 'string' &&
      broadcast.message.trim().length > 0 &&
      !isBroadcastExpired(broadcast, now)
  );
}

export function normalizeBroadcast(
  raw: Partial<GlobalBroadcast> | null | undefined,
  now = Date.now()
): GlobalBroadcast {
  const message = typeof raw?.message === 'string' ? raw.message.trim() : '';
  const updatedAt = Number(raw?.updatedAt) || 0;
  const updatedBy = typeof raw?.updatedBy === 'string' ? raw.updatedBy : undefined;

  if (!raw?.active || !message) {
    return {
      message: '',
      active: false,
      updatedBy,
      updatedAt,
      expiresAt: 0,
    };
  }

  const rawExpiresAt = Number(raw.expiresAt) || 0;
  if (rawExpiresAt <= 0 && updatedAt <= 0) {
    return {
      message: '',
      active: false,
      updatedBy,
      updatedAt: 0,
      expiresAt: 0,
    };
  }

  const expiresAt = rawExpiresAt > 0 ? rawExpiresAt : updatedAt + BROADCAST_TTL_MS;

  if (now >= expiresAt) {
    return {
      message: '',
      active: false,
      updatedBy,
      updatedAt,
      expiresAt: 0,
    };
  }

  return {
    message,
    active: true,
    updatedBy,
    updatedAt,
    expiresAt,
  };
}

export function formatBroadcastRemaining(expiresAt: number, now = Date.now()): string {
  const remainingMs = Math.max(0, expiresAt - now);
  if (remainingMs <= 0) return 'Expired';
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m left` : `${hours}h left`;
  }
  return `${Math.max(1, totalMinutes)}m left`;
}
