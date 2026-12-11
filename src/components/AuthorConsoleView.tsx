import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Megaphone,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatRelativeDay } from '../hooks/usePersistentState';
import {
  formatBroadcastRemaining,
  getBroadcastExpiresAt,
  isBroadcastActive,
  normalizeBroadcast,
} from '../lib/broadcast';
import { authFetch, isMakerUser, MAKER_EMAIL } from '../lib/firebase';
import {
  fetchAllUsersForMaker,
  setGlobalBroadcastInFirestore,
  setUserRemovedInFirestore,
} from '../lib/firestoreStore';
import type { GlobalBroadcast, MakerUserRecord } from '../types';

interface AuthorConsoleViewProps {
  currentUser: User;
  broadcast: GlobalBroadcast;
  onBroadcastUpdated: (next: GlobalBroadcast) => void;
}

type StatusFilter = 'all' | 'active' | 'removed';

export function AuthorConsoleView({
  currentUser,
  broadcast,
  onBroadcastUpdated,
}: AuthorConsoleViewProps) {
  const [users, setUsers] = useState<MakerUserRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');

  const [draftMessage, setDraftMessage] = useState(broadcast.message || '');
  const [broadcastBusy, setBroadcastBusy] = useState(false);
  const [broadcastStatus, setBroadcastStatus] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [actionBusyUid, setActionBusyUid] = useState<string | null>(null);

  const liveBroadcast = useMemo(
    () => normalizeBroadcast(broadcast, nowMs),
    [broadcast, nowMs]
  );
  const broadcastUpdatedAtRef = useRef(broadcast.updatedAt);
  broadcastUpdatedAtRef.current = broadcast.updatedAt;
  const broadcastIsLive = isBroadcastActive(liveBroadcast, nowMs);
  const expiresAt = getBroadcastExpiresAt(liveBroadcast);

  useEffect(() => {
    setDraftMessage(liveBroadcast.active ? liveBroadcast.message : '');
  }, [liveBroadcast.active, liveBroadcast.message]);

  useEffect(() => {
    if (!broadcast.active) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [broadcast.active, broadcast.updatedAt]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const apiPromise = authFetch('/api/author/users').then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as {
          users?: MakerUserRecord[];
          broadcast?: GlobalBroadcast;
        };
      });

      const fsPromise = isMakerUser(currentUser)
        ? fetchAllUsersForMaker()
        : Promise.resolve([]);

      const [apiRes, fsRes] = await Promise.allSettled([apiPromise, fsPromise]);

      const merged = new Map<string, MakerUserRecord>();

      if (apiRes.status === 'fulfilled') {
        if (apiRes.value.broadcast) {
          const next = normalizeBroadcast(apiRes.value.broadcast);
          if (next.updatedAt > 0 && next.updatedAt >= broadcastUpdatedAtRef.current) {
            onBroadcastUpdated(next);
          }
        }
        for (const u of apiRes.value.users || []) {
          merged.set(u.uid, u);
        }
      }

      if (fsRes.status === 'fulfilled') {
        for (const fsUser of fsRes.value) {
          const existing = merged.get(fsUser.uid);
          if (existing) {
            merged.set(fsUser.uid, {
              ...existing,
              name: fsUser.displayName || existing.name,
              email: fsUser.email || existing.email,
              picture: fsUser.photoURL || existing.picture,
              removed: Boolean(existing.removed || fsUser.removed),
              createdAt: fsUser.createdAt,
              updatedAt: fsUser.updatedAt,
              firstSeenAt: Math.min(existing.firstSeenAt || fsUser.createdAt, fsUser.createdAt),
              lastSeenAt: Math.max(existing.lastSeenAt || fsUser.updatedAt, fsUser.updatedAt),
            });
          } else {
            merged.set(fsUser.uid, {
              uid: fsUser.uid,
              email: fsUser.email,
              name: fsUser.displayName,
              picture: fsUser.photoURL,
              removed: Boolean(fsUser.removed),
              firstSeenAt: fsUser.createdAt,
              lastSeenAt: fsUser.updatedAt,
              createdAt: fsUser.createdAt,
              updatedAt: fsUser.updatedAt,
              requestCount: 0,
              conversationCount: 0,
              memoryCount: 0,
              taskCount: 0,
              documentCount: 0,
            });
          }
        }
      }

      if (apiRes.status === 'rejected' && fsRes.status === 'rejected') {
        throw new Error('Unable to load user directory.');
      }

      const list = Array.from(merged.values()).sort(
        (a, b) => (b.lastSeenAt || b.updatedAt || 0) - (a.lastSeenAt || a.updatedAt || 0)
      );
      setUsers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Athzu users.');
    } finally {
      setLoading(false);
    }
  }, [currentUser, onBroadcastUpdated]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleSendBroadcast = async (clear = false) => {
    const cleanText = clear ? '' : draftMessage.trim();
    if (!clear && !cleanText) return;
    setBroadcastBusy(true);
    setBroadcastStatus(null);
    setError(null);

    try {
      const res = await authFetch('/api/author/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: cleanText, active: !clear }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        broadcast?: GlobalBroadcast;
        error?: string;
      };
      if (!res.ok || !data.broadcast) {
        throw new Error(data.error || 'Failed to update header message.');
      }

      let fsWarning = '';
      if (isMakerUser(currentUser)) {
        try {
          await setGlobalBroadcastInFirestore(data.broadcast);
        } catch (fsErr) {
          fsWarning =
            fsErr instanceof Error
              ? ' (Live server broadcast sent; Firestore cloud backup pending.)'
              : ' (Live server broadcast sent.)';
        }
      }

      const normalizedBroadcast = normalizeBroadcast(data.broadcast);
      onBroadcastUpdated(normalizedBroadcast);
      if (clear) setDraftMessage('');
      setBroadcastStatus(
        clear
          ? `Message removed immediately for everyone.${fsWarning}`
          : `Message is now live for everyone and will automatically expire in 12 hours.${fsWarning}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send header broadcast.');
    } finally {
      setBroadcastBusy(false);
    }
  };

  const handleRemoveUser = async (targetUid: string) => {
    setActionBusyUid(targetUid);
    setError(null);
    try {
      const res = await authFetch(`/api/author/users/${encodeURIComponent(targetUid)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { users?: MakerUserRecord[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to remove user.');
      }
      if (isMakerUser(currentUser)) {
        await setUserRemovedInFirestore(targetUid, true).catch(() => {});
      }
      setConfirmRemoveUid(null);
      setUsers((prev) =>
        prev.map((u) => (u.uid === targetUid ? { ...u, removed: true } : u))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove user.');
    } finally {
      setActionBusyUid(null);
    }
  };

  const handleRestoreUser = async (targetUid: string) => {
    setActionBusyUid(targetUid);
    setError(null);
    try {
      const res = await authFetch(`/api/author/users/${encodeURIComponent(targetUid)}/restore`, {
        method: 'POST',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to restore user.');
      }
      if (isMakerUser(currentUser)) {
        await setUserRemovedInFirestore(targetUid, false).catch(() => {});
      }
      setUsers((prev) =>
        prev.map((u) => (u.uid === targetUid ? { ...u, removed: false } : u))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore user.');
    } finally {
      setActionBusyUid(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'active' && u.removed) return false;
      if (filter === 'removed' && !u.removed) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, search, filter]);

  const stats = useMemo(() => {
    const activeCount = users.filter((u) => !u.removed).length;
    const removedCount = users.filter((u) => u.removed).length;
    const totalChats = users.reduce((acc, u) => acc + (u.conversationCount || 0), 0);
    return {
      totalUsers: users.length,
      activeCount,
      removedCount,
      totalChats,
    };
  }, [users]);

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] px-4 py-6 sm:px-8 dark:bg-black">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              <Shield className="h-3.5 w-3.5" />
              <span>Author Controls · Athzu</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Author Console
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Broadcast messages to every user’s header, see who is using Athzu, and remove or
              restore access anytime.
            </p>
          </div>

          <button
            type="button"
            onClick={loadUsers}
            disabled={loading}
            className="flex min-h-[38px] items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 hover:border-black dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-200 dark:hover:border-white/40 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Users</span>
          </button>
        </div>

        {/* All-People Header Broadcast Box */}
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                All People Header Box
              </h2>
            </div>
            {broadcastIsLive && expiresAt > 0 && (
              <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                Live · {formatBroadcastRemaining(expiresAt, nowMs)}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Messages scroll across the slim top header for every user (including HUD) for 12 hours
            and disappear automatically afterward, or anytime you remove them early.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendBroadcast(false);
            }}
            className="mt-4 flex flex-col gap-3 sm:flex-row"
          >
            <input
              type="text"
              maxLength={280}
              value={draftMessage}
              onChange={(e) => setDraftMessage(e.target.value)}
              placeholder="Write a message for everyone using Athzu…"
              className="min-h-[42px] flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-base sm:text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-white"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={broadcastBusy || !draftMessage.trim()}
                className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-black px-4 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-zinc-200 whitespace-nowrap"
              >
                <Megaphone className="h-3.5 w-3.5" />
                <span>{broadcastBusy ? 'Sending…' : 'Send to Everyone'}</span>
              </button>
              {broadcastIsLive && (
                <button
                  type="button"
                  disabled={broadcastBusy}
                  onClick={() => void handleSendBroadcast(true)}
                  title="Remove active header message early"
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-neutral-800 dark:text-zinc-300 dark:hover:bg-neutral-900 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </form>

          {broadcastStatus && (
            <p className="mt-2.5 text-xs text-emerald-600 dark:text-emerald-400">
              {broadcastStatus}
            </p>
          )}
        </section>

        {/* KPI Strip */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Logged People</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {stats.totalUsers}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Active Users</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.activeCount}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Removed Users</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {stats.removedCount}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Chats</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
              {stats.totalChats}
            </p>
          </div>
        </section>

        {error && (
          <div className="rounded-xl border border-red-400/50 bg-red-500/10 px-4 py-3 text-xs text-red-500 dark:text-red-300">
            {error}
          </div>
        )}

        {/* User Search & Filter */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search users by name, email, or UID…"
              className="min-h-[38px] w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-white"
            />
          </div>

          <div className="flex items-center gap-1 rounded-xl border border-zinc-200 bg-white p-1 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active' },
                { id: 'removed', label: 'Removed' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        {/* User Directory */}
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-neutral-800 dark:bg-[#0A0A0A]">
          {loading && users.length === 0 ? (
            <div className="space-y-3 p-6">
              {[1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="h-11 animate-pulse rounded-lg bg-zinc-100 dark:bg-neutral-900"
                />
              ))}
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <Users className="h-7 w-7 text-zinc-400 dark:text-zinc-600" />
              <p className="mt-3 text-sm font-medium text-zinc-800 dark:text-zinc-200">
                No matching users found
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                People appear here automatically when they sign into Athzu with Google.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-50 text-[11px] font-medium text-zinc-500 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-400">
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Chats</th>
                    <th className="px-4 py-3 text-right">Memories</th>
                    <th className="px-4 py-3 text-right">Last Active</th>
                    <th className="px-4 py-3 text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-neutral-800">
                  {filteredUsers.map((u) => {
                    const isSelf = u.uid === currentUser.uid;
                    const isPrimaryMaker = u.email.toLowerCase() === MAKER_EMAIL;
                    const protectedAccount = isSelf || isPrimaryMaker;
                    const lastSeen = u.lastSeenAt || u.updatedAt || u.firstSeenAt || Date.now();

                    return (
                      <tr
                        key={u.uid}
                        className="transition-colors hover:bg-zinc-50/70 dark:hover:bg-white/[0.03]"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {u.picture ? (
                              <img
                                src={u.picture}
                                alt={u.name}
                                referrerPolicy="no-referrer"
                                className="h-8 w-8 shrink-0 rounded-full border border-zinc-300 object-cover dark:border-neutral-700"
                              />
                            ) : (
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-zinc-100 font-medium text-zinc-900 dark:border-neutral-700 dark:bg-[#161616] dark:text-zinc-100">
                                {(u.name || 'U').slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                  {u.name || 'Friend'}
                                </span>
                                {isPrimaryMaker && (
                                  <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                    · Maker
                                  </span>
                                )}
                                {isSelf && !isPrimaryMaker && (
                                  <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                    · You
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-zinc-500 dark:text-zinc-400">
                                {u.email || u.uid}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-mono text-[11px] ${
                              u.removed
                                ? 'text-red-500 dark:text-red-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {u.removed ? 'Removed' : 'Active'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-200">
                          {u.conversationCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-200">
                          {u.memoryCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {formatRelativeDay(lastSeen)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {protectedAccount ? (
                            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                              Protected
                            </span>
                          ) : u.removed ? (
                            <button
                              type="button"
                              disabled={actionBusyUid === u.uid}
                              onClick={() => handleRestoreUser(u.uid)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 dark:border-neutral-700 dark:text-zinc-200 dark:hover:bg-neutral-800"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Restore</span>
                            </button>
                          ) : confirmRemoveUid === u.uid ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={actionBusyUid === u.uid}
                                onClick={() => handleRemoveUser(u.uid)}
                                className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-500 disabled:opacity-50"
                              >
                                {actionBusyUid === u.uid ? 'Removing…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUid(null)}
                                className="rounded-lg border border-zinc-300 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-100 dark:border-neutral-700 dark:text-zinc-400 dark:hover:bg-neutral-800"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUid(u.uid)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-400/40 px-2.5 py-1 text-[11px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Remove</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
