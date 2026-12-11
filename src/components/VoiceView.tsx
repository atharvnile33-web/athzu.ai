import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Square, Volume2, VolumeX } from 'lucide-react';
import type { VoiceSettings } from '../types';

interface VoiceViewProps {
  voiceSettings: VoiceSettings;
  onUpdateVoice: (patch: Partial<VoiceSettings>) => void;
  wakeWordListening: boolean;
  onToggleWakeWordListening: () => void;
  audioLevel: number;
  isSpeaking: boolean;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onSendVoiceTurn: (transcript: string) => Promise<void>;
  lastAssistantReply: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function VoiceView({
  voiceSettings,
  onUpdateVoice,
  wakeWordListening,
  onToggleWakeWordListening,
  audioLevel,
  isSpeaking,
  onSpeakText,
  onStopSpeaking,
  onSendVoiceTurn,
  lastAssistantReply,
}: VoiceViewProps) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [sending, setSending] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const sttSupported =
    typeof window !== 'undefined' &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  const ttsSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    if (!ttsSupported) return;
    const loadVoices = () => setVoices(window.speechSynthesis.getVoices());
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, [ttsSupported]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const handleListenToggle = () => {
    if (!sttSupported) return;
    if (isSpeaking) onStopSpeaking();

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) return;

    const recognition = new SpeechCtor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.onresult = async (event) => {
      const spoken = Array.from(event.results)
        .map((r) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      setTranscript(spoken);
      if (spoken) {
        setSending(true);
        try {
          await onSendVoiceTurn(spoken);
        } finally {
          setSending(false);
        }
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            ATHZ Voice Intelligence
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Explicit microphone control for “Hey Sakhi” wake-word activation, voice interruption,
            and configurable speech playback.
          </p>
        </div>

        {/* Live Voice Console */}
        <section className="rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-[#0A0A0A]">
          <div className="flex flex-col items-center py-4 text-center">
            <button
              type="button"
              disabled={!sttSupported || !voiceSettings.sttEnabled || sending}
              onClick={handleListenToggle}
              className={`flex h-20 w-20 items-center justify-center rounded-full border transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                listening
                  ? 'border-red-500 bg-red-500/15 text-red-400'
                  : 'border-black bg-black text-white hover:bg-neutral-800 dark:border-white dark:bg-white dark:text-black dark:hover:bg-zinc-200'
              }`}
              aria-label={listening ? 'Stop listening' : 'Push to talk'}
            >
              {listening ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
            </button>

            <p className="mt-4 font-display text-base font-medium text-zinc-900 dark:text-zinc-100">
              {!sttSupported
                ? 'Speech recognition unavailable in this browser'
                : listening
                  ? 'Listening… speak now'
                  : sending
                    ? 'SAKHI is responding…'
                    : 'Tap to speak a command or question'}
            </p>

            {/* Explicit Hey Sakhi Wake-Word Toggle */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={!sttSupported || !voiceSettings.sttEnabled}
                onClick={onToggleWakeWordListening}
                className={`min-h-[38px] rounded-lg border px-4 py-1.5 text-xs font-medium transition-colors ${
                  wakeWordListening
                    ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
              >
                {wakeWordListening
                  ? `Wake-Word Active ("${voiceSettings.wakePhrase}")`
                  : `Enable "${voiceSettings.wakePhrase}" Listener`}
              </button>

              {isSpeaking && (
                <button
                  type="button"
                  onClick={onStopSpeaking}
                  className="flex min-h-[38px] items-center gap-2 rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Interrupt SAKHI</span>
                </button>
              )}
            </div>

            {wakeWordListening && (
              <div className="mt-4 w-full max-w-xs">
                <div className="mb-1 flex justify-between font-mono text-[11px] text-zinc-500">
                  <span>Mic input level</span>
                  <span className="tabular-nums">{Math.round(audioLevel * 100)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className="h-full bg-black transition-all duration-75 dark:bg-white"
                    style={{ width: `${Math.min(100, Math.max(4, audioLevel * 100))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {(transcript || lastAssistantReply) && (
            <div className="mt-4 space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              {transcript && (
                <div>
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Last heard
                  </p>
                  <p className="mt-1 text-sm text-zinc-900 dark:text-zinc-100">
                    “{transcript}”
                  </p>
                </div>
              )}
              {lastAssistantReply && (
                <div>
                  <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Latest SAKHI reply
                  </p>
                  <p className="mt-1 line-clamp-4 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {lastAssistantReply}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Voice Settings */}
        <section className="space-y-5 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-[#0A0A0A]">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Voice Preferences
          </h2>

          <div className="space-y-3">
            <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Enable voice input (Speech-to-Text)
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Allows explicit microphone dictation and wake-word toggle.
                </p>
              </div>
              <input
                type="checkbox"
                checked={voiceSettings.sttEnabled}
                onChange={(e) => onUpdateVoice({ sttEnabled: e.target.checked })}
                className="h-4 w-4 accent-black dark:accent-white"
              />
            </label>

            <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Enable spoken responses (Text-to-Speech)
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Uses system/browser speech voices with instant interruption.
                </p>
              </div>
              <input
                type="checkbox"
                checked={voiceSettings.ttsEnabled}
                onChange={(e) => onUpdateVoice({ ttsEnabled: e.target.checked })}
                className="h-4 w-4 accent-black dark:accent-white"
              />
            </label>

            <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Auto-speak SAKHI responses
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Automatically reads replies aloud in Voice or HUD sessions.
                </p>
              </div>
              <input
                type="checkbox"
                checked={voiceSettings.autoSpeak}
                onChange={(e) => onUpdateVoice({ autoSpeak: e.target.checked })}
                className="h-4 w-4 accent-black dark:accent-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-zinc-200 pt-4 sm:grid-cols-2 dark:border-zinc-800">
            <div>
              <label
                htmlFor="wake-phrase"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Wake Phrase
              </label>
              <input
                id="wake-phrase"
                type="text"
                value={voiceSettings.wakePhrase}
                onChange={(e) => onUpdateVoice({ wakePhrase: e.target.value })}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-100"
              />
            </div>

            <div>
              <label
                htmlFor="voice-select"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                Assistant Voice
              </label>
              <select
                id="voice-select"
                value={voiceSettings.voiceName}
                onChange={(e) => onUpdateVoice({ voiceName: e.target.value })}
                disabled={!ttsSupported}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-100"
              >
                <option value="">System Default Voice</option>
                {voices.map((v) => (
                  <option key={`${v.name}_${v.lang}`} value={v.name}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="voice-rate"
                className="flex justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                <span>Speaking Rate</span>
                <span className="font-mono tabular-nums">{voiceSettings.rate.toFixed(1)}x</span>
              </label>
              <input
                id="voice-rate"
                type="range"
                min="0.7"
                max="1.5"
                step="0.1"
                value={voiceSettings.rate}
                onChange={(e) => onUpdateVoice({ rate: Number(e.target.value) })}
                className="mt-2 w-full accent-black dark:accent-white"
              />
            </div>

            <div>
              <label
                htmlFor="voice-pitch"
                className="flex justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400"
              >
                <span>Voice Pitch</span>
                <span className="font-mono tabular-nums">{voiceSettings.pitch.toFixed(1)}</span>
              </label>
              <input
                id="voice-pitch"
                type="range"
                min="0.7"
                max="1.4"
                step="0.1"
                value={voiceSettings.pitch}
                onChange={(e) => onUpdateVoice({ pitch: Number(e.target.value) })}
                className="mt-2 w-full accent-black dark:accent-white"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!ttsSupported || !voiceSettings.ttsEnabled}
            onClick={() =>
              isSpeaking
                ? onStopSpeaking()
                : onSpeakText(
                    'Hello, I am Sakhi, powered by ATHZ Intelligence.'
                  )
            }
            className="flex min-h-[40px] items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-45 dark:border-zinc-700 dark:bg-[#111111] dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {isSpeaking ? (
              <>
                <VolumeX className="h-4 w-4" />
                <span>Stop Audio</span>
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4" />
                <span>Test Voice</span>
              </>
            )}
          </button>
        </section>
      </div>
    </div>
  );
}
