import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Lock,
  LogOut,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  authFetch,
  isMakerUser,
  signInWithGoogle,
  signOutAccount,
} from '../lib/firebase';
import { normalizeBroadcast } from '../lib/broadcast';
import { subscribeGlobalBroadcast } from '../lib/firestoreStore';
import type { GlobalBroadcast } from '../types';
import { AuthorConsoleView } from './AuthorConsoleView';

interface AthzuMakerAppProps {
  currentUser: User | null;
  onOpenAthzu: () => void;
}

export function AthzuMakerApp({ currentUser, onOpenAthzu }: AthzuMakerAppProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [broadcast, setBroadcast] = useState<GlobalBroadcast>({
    message: '',
    active: false,
    updatedAt: 0,
    expiresAt: 0,
  });

  const authorized = isMakerUser(currentUser);

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    authFetch('/api/broadcast')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { broadcast?: GlobalBroadcast } | null) => {
        if (active && data?.broadcast) {
          const next = normalizeBroadcast(data.broadcast);
          setBroadcast((prev) => (next.updatedAt >= prev.updatedAt ? next : prev));
        }
      })
      .catch(() => {});
    const unsub = subscribeGlobalBroadcast((b) => {
      if (!active) return;
      const next = normalizeBroadcast(b);
      setBroadcast((prev) => (next.updatedAt >= prev.updatedAt ? next : prev));
    });
    return () => {
      active = false;
      unsub();
    };
  }, [authorized]);

  const handleBroadcastUpdated = useCallback((next: GlobalBroadcast) => {
    setBroadcast(normalizeBroadcast(next));
  }, []);

  if (!currentUser) {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-black px-4 text-zinc-100">
        <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-[#0A0A0A] p-8 text-center">
          <p className="font-mono text-xs uppercase tracking-widest text-zinc-400">
            Athzu Maker Console
          </p>
          <h1 className="mt-2 font-display text-2xl font-semibold text-zinc-50">
            Sign in as App Maker
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Manage Athzu header broadcasts, view registered users, and control access.
          </p>
          <button
            type="button"
            onClick={async () => {
              setSigningIn(true);
              try {
                await signInWithGoogle();
              } finally {
                setSigningIn(false);
              }
            }}
            disabled={signingIn}
            className="mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-medium text-black hover:bg-zinc-200 disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            <span>{signingIn ? 'Signing in…' : 'Continue with Google'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenAthzu}
            className="mt-3 text-xs text-zinc-400 hover:text-zinc-200"
          >
            Back to Athzu
          </button>
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-black px-4 text-zinc-100">
        <div className="w-full max-w-md rounded-2xl border border-red-900/60 bg-[#0A0A0A] p-8 text-center">
          <Lock className="mx-auto h-8 w-8 text-red-400" />
          <h1 className="mt-3 font-display text-xl font-semibold text-zinc-50">
            Maker Access Only
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            Signed in as <span className="font-mono text-zinc-200">{currentUser.email}</span>.
            This separate console is restricted strictly to the Athzu app maker.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAthzu}
              className="flex min-h-[40px] items-center gap-2 rounded-xl bg-white px-4 text-xs font-medium text-black hover:bg-zinc-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Return to Athzu</span>
            </button>
            <button
              type="button"
              onClick={() => signOutAccount()}
              className="flex min-h-[40px] items-center gap-2 rounded-xl border border-neutral-700 px-4 text-xs font-medium text-zinc-300 hover:bg-neutral-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Switch Account</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full flex-col bg-black text-zinc-100">
      <header className="flex h-14 shrink-0 items-center justify-between gap-6 border-b border-neutral-800 bg-[#0A0A0A] px-4 sm:px-8">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <span className="font-display text-base font-semibold tracking-wide text-zinc-50">
            Athzu Author
          </span>
          <span className="text-zinc-600" aria-hidden="true">
            /
          </span>
          <span className="text-xs text-zinc-400">Maker Console</span>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-zinc-400">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span className="whitespace-nowrap">
            Author Session · <span className="text-zinc-200">{currentUser.email}</span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenAthzu}
            className="flex min-h-[36px] items-center gap-1.5 rounded-lg border border-neutral-700 bg-[#111111] px-3.5 text-xs font-medium text-zinc-100 hover:bg-neutral-800 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Open Athzu</span>
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        <AuthorConsoleView
          currentUser={currentUser}
          broadcast={normalizeBroadcast(broadcast)}
          onBroadcastUpdated={handleBroadcastUpdated}
        />
      </div>
    </div>
  );
}
