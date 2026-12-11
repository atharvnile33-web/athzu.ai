import { Check, LogOut, ShieldCheck } from 'lucide-react';
import type { PersonalityMode, UserProfile } from '../types';

interface ProfileViewProps {
  profile: UserProfile;
  userEmail?: string;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onSignOut?: () => void;
}

const MODES: Array<{
  id: PersonalityMode;
  label: string;
  description: string;
}> = [
  {
    id: 'normal',
    label: 'Normal Mode',
    description: 'Warm, emotionally aware friend and honest companion for everyday chats.',
  },
  {
    id: 'professional',
    label: 'Professional Mode',
    description: 'Composed, executive-grade clarity focused on decisions and tradeoffs.',
  },
  {
    id: 'developer',
    label: 'Developer Mode',
    description: 'Rigorous Python, Arduino, ESP32, MATLAB, and debugging guidance.',
  },
  {
    id: 'research',
    label: 'Research Mode',
    description: 'Evidence-driven comparisons citing Knowledge Brain and web sources.',
  },
  {
    id: 'casual',
    label: 'Casual Mode',
    description: 'Relaxed hangout vibe—friendly, concise, and natural.',
  },
  {
    id: 'voice_assistant',
    label: 'Voice Assistant Mode',
    description: 'Spoken-first phrasing optimized for listening and quick dialogue.',
  },
];

export function ProfileView({ profile, userEmail, onUpdateProfile, onSignOut }: ProfileViewProps) {
  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              User Profile & SAKHI Personality
            </h1>
            <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              Your private account, preferred language, and SAKHI’s companion style.
            </p>
          </div>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="flex min-h-[38px] items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-200 dark:hover:bg-neutral-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>

        {userEmail && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-3 text-xs">
            <span className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>
                Signed in privately as <strong className="font-medium">{userEmail}</strong>
              </span>
            </span>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Your memories, chats, and workspace are isolated to your account
            </span>
          </div>
        )}

        <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Personal Identity
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-name"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Your Name
              </label>
              <input
                id="profile-name"
                type="text"
                value={profile.name}
                onChange={(e) => onUpdateProfile({ name: e.target.value })}
                placeholder="e.g., Atharv"
                className="font-typing mt-1.5 min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
              />
            </div>

            <div>
              <label
                htmlFor="profile-lang"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Preferred Language
              </label>
              <input
                id="profile-lang"
                type="text"
                value={profile.preferredLanguage}
                onChange={(e) => onUpdateProfile({ preferredLanguage: e.target.value })}
                placeholder="English, Hindi, Marathi…"
                className="font-typing mt-1.5 min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-role"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Role, Projects, or Background
            </label>
            <input
              id="profile-role"
              type="text"
              value={profile.role}
              onChange={(e) => onUpdateProfile({ role: e.target.value })}
              placeholder="e.g., AI architect, embedded electronics engineer…"
              className="font-typing mt-1.5 min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
            />
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-neutral-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Default SAKHI Personality Mode
          </h2>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {MODES.map((m) => {
              const selected = profile.personalityMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onUpdateProfile({ personalityMode: m.id })}
                  className={`flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors ${
                    selected
                      ? 'border-black bg-black/5 dark:border-white/40 dark:bg-white/10'
                      : 'border-zinc-200 hover:border-zinc-300 dark:border-neutral-800 dark:bg-[#111111] dark:hover:border-neutral-600'
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {m.label}
                    </span>
                    {selected && <Check className="h-4 w-4 text-black dark:text-white" />}
                  </div>
                  <span className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {m.description}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pt-2">
            <label
              htmlFor="standing-instructions"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Standing Instructions
            </label>
            <textarea
              id="standing-instructions"
              rows={4}
              value={profile.customInstructions}
              onChange={(e) => onUpdateProfile({ customInstructions: e.target.value })}
              placeholder="e.g., Challenge my assumptions honestly; prefer modular Python/ESP32 code with clear error handling."
              className="font-typing mt-1.5 w-full rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm leading-relaxed text-zinc-900 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-100 dark:focus:border-white"
            />
          </div>
        </section>

        <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
          ATHZ — Building Personal Intelligence.
        </p>
      </div>
    </div>
  );
}
