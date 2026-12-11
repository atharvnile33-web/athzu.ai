import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  KeyRound,
  Lock,
  LogOut,
  MessageCircleHeart,
  Shield,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { authFetch, setAuthorSession, signInWithGoogle } from '../lib/firebase';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  externalNotice?: string | null;
  existingUser?: User | null;
  onSessionChosen?: (role: 'user' | 'author') => void;
  onSignOut?: () => Promise<void> | void;
}

export function AuthGate({
  externalNotice,
  existingUser,
  onSessionChosen,
  onSignOut,
}: AuthGateProps) {
  const [entryMode, setEntryMode] = useState<'user' | 'author'>('user');
  const [authorPasscode, setAuthorPasscode] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleContinue = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);

    if (entryMode === 'author' && !authorPasscode.trim()) {
      setError('Enter the Author passcode to enter Author mode.');
      return;
    }

    setSigningIn(true);
    try {
      const cleanPass = authorPasscode.trim();
      if (existingUser) {
        if (entryMode === 'author') {
          const res = await authFetch('/api/author/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ passcode: cleanPass }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            authorToken?: string;
            error?: string;
          };
          if (!res.ok || !data.authorToken) {
            setAuthorSession('user', '');
            setError(data.error || 'Incorrect Author passcode. Please check and try again.');
            return;
          }
          setAuthorSession('author', data.authorToken);
          onSessionChosen?.('author');
        } else {
          setAuthorSession('user', '');
          onSessionChosen?.('user');
        }
        return;
      }

      if (entryMode === 'author') {
        const user = await signInWithGoogle();
        const idToken = await user.getIdToken();
        const verifyRes = await fetch('/api/author/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ passcode: cleanPass }),
        });
        const verifyData = (await verifyRes.json().catch(() => ({}))) as {
          ok?: boolean;
          authorToken?: string;
          error?: string;
        };
        if (!verifyRes.ok || !verifyData.authorToken) {
          setAuthorSession('user', '');
          setError(verifyData.error || 'Incorrect Author passcode. Please check and try again.');
          return;
        }
        setAuthorSession('author', verifyData.authorToken);
        onSessionChosen?.('author');
        return;
      }

      setAuthorSession('user', '');
      await signInWithGoogle();
      onSessionChosen?.('user');
    } catch (err) {
      setAuthorSession('user', '');
      const msg = err instanceof Error ? err.message : 'Unable to complete sign-in.';
      setError(
        msg.includes('popup-closed-by-user')
          ? 'Sign-in window closed before finishing. Click Continue with Google whenever you are ready.'
          : msg.includes('popup-blocked')
            ? 'Popup was blocked by your phone browser. Please allow popups for this site in Safari settings and tap Continue with Google again.'
            : msg
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setError(null);
    const cleanPass = authorPasscode.trim();
    if (entryMode === 'author' && !cleanPass) {
      setError('Enter the Author passcode before switching Google accounts.');
      return;
    }
    setSigningIn(true);
    try {
      const user = await signInWithGoogle();
      if (entryMode === 'author') {
        const idToken = await user.getIdToken();
        const verifyRes = await fetch('/api/author/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ passcode: cleanPass }),
        });
        const verifyData = (await verifyRes.json().catch(() => ({}))) as {
          ok?: boolean;
          authorToken?: string;
          error?: string;
        };
        if (!verifyRes.ok || !verifyData.authorToken) {
          setAuthorSession('user', '');
          setError(verifyData.error || 'Incorrect Author passcode. Please check and try again.');
          return;
        }
        setAuthorSession('author', verifyData.authorToken);
      } else {
        setAuthorSession('user', '');
      }
      onSessionChosen?.(entryMode);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to switch Google account.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const displayError = error || externalNotice;
  const firstName =
    existingUser?.displayName?.trim().split(/\s+/)[0] ||
    existingUser?.email?.split('@')[0] ||
    'User';

  return (
    <div className="athz-front-surface relative flex min-h-screen w-full flex-col items-center justify-center overflow-hidden bg-black px-4 py-10 text-zinc-100">
      {/* Subtle Ambient Horizon Wave Backdrop */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 720"
        preserveAspectRatio="none"
        className="pointer-events-none fixed inset-0 h-full w-full"
      >
        <defs>
          <linearGradient id="authWaveLine" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(255,255,255,0)" />
            <stop offset="50%" stopColor="rgba(255,255,255,0.22)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
          <linearGradient id="authWaveFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.05)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </linearGradient>
        </defs>
        <circle
          cx="720"
          cy="280"
          r="210"
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1.2"
        />
        <path
          d="M0,430 C320,340 610,510 960,415 C1180,355 1340,305 1440,260 L1440,720 L0,720 Z"
          fill="url(#authWaveFill)"
        />
        <path
          d="M0,430 C320,340 610,510 960,415 C1180,355 1340,305 1440,260"
          fill="none"
          stroke="url(#authWaveLine)"
          strokeWidth="1.4"
        />
      </svg>

      <div className="relative z-10 w-full max-w-lg rounded-3xl border border-neutral-800 bg-[#0A0A0A]/95 p-8 text-center backdrop-blur-sm sm:p-10">
        {/* Athzu Crest */}
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-neutral-900 shadow-[0_0_24px_rgba(255,255,255,0.06)]">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id="athzGateGrad" x1="3" y1="3" x2="21" y2="21">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#A1A1AA" />
              </linearGradient>
            </defs>
            <path
              d="M12 3L20 19H15.8L12 11.2L8.2 19H4L12 3Z"
              stroke="url(#athzGateGrad)"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
            <path
              d="M8.8 15.5H15.2"
              stroke="url(#athzGateGrad)"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <p className="font-display text-xs font-medium tracking-[0.26em] text-zinc-400 uppercase">
          ATHZU.AI
        </p>
        <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-zinc-50 sm:text-3xl">
          Welcome to Athzu.ai
        </h1>
        <p className="font-typing mt-2 text-sm leading-relaxed text-zinc-400">
          {existingUser
            ? `Signed in as ${existingUser.email || firstName}. Choose User App or unlock Author App.`
            : 'Choose how you want to enter Athzu AI: continue as a User with Google, or unlock Author mode.'}
        </p>

        {/* Startup Role Selector: User vs Author */}
        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setEntryMode('user');
              setError(null);
            }}
            className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium transition-all ${
              entryMode === 'user'
                ? 'border-white bg-white text-black'
                : 'border-neutral-800 bg-[#111111] text-zinc-300 hover:border-neutral-600'
            }`}
          >
            <UserIcon className="h-4 w-4" />
            <span>User App</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEntryMode('author');
              setError(null);
            }}
            className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium transition-all ${
              entryMode === 'author'
                ? 'border-white bg-white text-black'
                : 'border-neutral-800 bg-[#111111] text-zinc-300 hover:border-neutral-600'
            }`}
          >
            <Shield className="h-4 w-4" />
            <span>Author App</span>
          </button>
        </div>

        <form onSubmit={handleContinue} className="mt-5 space-y-4 text-left">
          {entryMode === 'author' ? (
            <div className="rounded-2xl border border-neutral-800 bg-[#111111] p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                <KeyRound className="h-4 w-4 text-zinc-300" />
                <span>Author Passcode Required</span>
              </div>
              <input
                type="password"
                value={authorPasscode}
                onChange={(e) => setAuthorPasscode(e.target.value)}
                placeholder="Enter Author passcode…"
                autoComplete="current-password"
                className="min-h-[42px] w-full rounded-xl border border-neutral-700 bg-black px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white focus:outline-none"
              />
              <p className="text-[11px] text-zinc-400">
                Opens the full Athzu workspace plus Header Broadcast Box, active user analytics,
                and user removal controls.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-neutral-800 bg-[#111111] p-3">
                <MessageCircleHeart className="h-4 w-4 text-zinc-100" />
                <p className="mt-1.5 text-xs font-medium text-zinc-100">Friendly AI</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Qurio & Developer agents ready.
                </p>
              </div>
              <div className="rounded-xl border border-neutral-800 bg-[#111111] p-3">
                <Lock className="h-4 w-4 text-zinc-200" />
                <p className="mt-1.5 text-xs font-medium text-zinc-100">Private Space</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Chats & memories isolated per user.
                </p>
              </div>
              <div className="rounded-xl border border-neutral-800 bg-[#111111] p-3">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <p className="mt-1.5 text-xs font-medium text-zinc-100">ATHZ Guardian</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  Approval gates for actions.
                </p>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={signingIn}
            className="flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-xl bg-white px-5 py-2.5 text-sm font-medium text-black transition-colors hover:bg-zinc-200 disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            <span>
              {signingIn
                ? existingUser
                  ? 'Verifying…'
                  : 'Opening Google Sign-In…'
                : entryMode === 'author'
                  ? 'Verify & Enter Author App'
                  : existingUser
                    ? `Enter User App as ${firstName}`
                    : 'Continue with Google'}
            </span>
          </button>

          {existingUser && (
            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-zinc-400">
              <button
                type="button"
                disabled={signingIn}
                onClick={handleSwitchGoogleAccount}
                className="underline underline-offset-4 hover:text-zinc-200"
              >
                Switch Google account
              </button>
              {onSignOut && (
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1 hover:text-red-400"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign out</span>
                </button>
              )}
            </div>
          )}
        </form>

        {displayError && (
          <p className="mt-3 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {displayError}
          </p>
        )}

        <div className="mt-5 flex flex-col items-center gap-3">
          <PWAInstallButton />
          <p className="text-[11px] text-zinc-500">
            Powered by ATHZ Intelligence · Private by Design
          </p>
        </div>
      </div>
    </div>
  );
}
