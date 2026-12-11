import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export function PWAInstallButton({ compact = false, className = '' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="Download & Install Athzu App"
        className={
          className ||
          `inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-900 transition-colors hover:bg-zinc-100 dark:border-neutral-700 dark:bg-[#111111] dark:text-zinc-100 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0`
        }
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-[#0A0A0A] p-6 text-left text-zinc-100 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-neutral-700 bg-[#141414]">
                  <Smartphone className="h-4 w-4 text-white" />
                </span>
                <div>
                  <h3 className="font-display text-base font-semibold text-zinc-50">
                    Install Athzu App
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Works offline & runs full-screen
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-neutral-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2 text-xs leading-relaxed text-zinc-300">
                <li>
                  1. Open this link in <strong>Safari</strong> on your iPhone or iPad.
                </li>
                <li>
                  2. Tap the <strong>Share</strong> icon in Safari’s toolbar.
                </li>
                <li>
                  3. Scroll down and tap <strong>Add to Home Screen</strong>, then tap{' '}
                  <strong>Add</strong>.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2 text-xs leading-relaxed text-zinc-300">
                <li>
                  1. Open the app in its own browser tab (if viewing inside a preview frame).
                </li>
                <li>
                  2. Tap the browser menu (<strong>⋮</strong> on Android Chrome or the install icon
                  in desktop address bar).
                </li>
                <li>
                  3. Choose <strong>Install Athzu</strong> / <strong>Add to Home screen</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 flex min-h-[40px] w-full items-center justify-center rounded-xl bg-white px-4 text-xs font-medium text-black hover:bg-zinc-200"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
