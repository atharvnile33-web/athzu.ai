import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRight,
  BookOpen,
  Brain,
  Camera,
  Check,
  CheckSquare,
  Code2,
  Copy,
  Eye,
  FileText,
  FolderOpen,
  Globe,
  LayoutGrid,
  Mic,
  MicOff,
  Monitor,
  Paperclip,
  Play,
  RefreshCw,
  Search,
  SendHorizontal,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { uid } from '../hooks/usePersistentState';
import { authFetch } from '../lib/firebase';
import type {
  AgentId,
  ChatAttachment,
  Conversation,
  FrontPageStyle,
  PersonalityMode,
  PrivacySettings,
  SystemTelemetry,
  ThinkingDepth,
  ToolAction,
  UserProfile,
  VoiceSettings,
  WorkspaceView,
} from '../types';

interface ChatViewProps {
  conversation: Conversation;
  profile: UserProfile;
  privacy: PrivacySettings;
  voiceSettings: VoiceSettings;
  frontPageStyle: FrontPageStyle;
  onChangeFrontPageStyle: (style: FrontPageStyle) => void;
  telemetry: SystemTelemetry | null;
  cpuTrace: number[];
  selectedAgent: AgentId;
  onSelectAgent: (agent: AgentId) => void;
  personalityMode: PersonalityMode;
  onSelectPersonalityMode: (mode: PersonalityMode) => void;
  online: boolean;
  ollamaReachable: boolean;
  emergencyStopActive: boolean;
  activeMemoryCount: number;
  openTaskCount: number;
  activeDocumentCount: number;
  isStreaming: boolean;
  isSpeaking: boolean;
  wakeWordListening: boolean;
  onToggleWakeWordListening: () => void;
  useWebSearch: boolean;
  onToggleWebSearch: () => void;
  thinkingDepth: ThinkingDepth;
  onChangeThinkingDepth: (depth: ThinkingDepth) => void;
  onSendMessage: (text: string, attachments: ChatAttachment[]) => void;
  onStopStreaming: () => void;
  onRegenerateLast: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onApproveAction: (messageId: string, actionIndex: number, action: ToolAction) => void;
  onDismissAction: (messageId: string, actionIndex: number) => void;
  onNavigateView: (view: WorkspaceView) => void;
}


const AGENT_OPTIONS: Array<{ id: AgentId; label: string }> = [
  { id: 'auto', label: 'Auto (Smart Search)' },
  { id: 'qurio', label: 'Qurio (All-in-One)' },
  { id: 'developer', label: 'Developer' },
];

function safeExternalUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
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

function getFriendGreeting(firstName?: string): { headline: string; subline: string } {
  const hr = new Date().getHours();
  const who = firstName?.trim() ? firstName.trim().split(/\s+/)[0] : 'friend';
  if (hr < 12) {
    return {
      headline: `Good morning, ${who} — glad you’re here.`,
      subline: 'Ready to ease into the day, bounce around ideas, or tackle something together?',
    };
  }
  if (hr < 17) {
    return {
      headline: `Hey ${who} — good to see you this afternoon.`,
      subline: 'What’s on your mind? We can catch up, brainstorm something fun, or build.',
    };
  }
  if (hr < 22) {
    return {
      headline: `Good evening, ${who} — how’s your day been?`,
      subline: 'I’m right here if you want to chat, untangle a tough problem, or plan tomorrow.',
    };
  }
  return {
    headline: `Hey ${who} — still up?`,
    subline: 'Quiet late-night brainstorm or just winding down—I’ve got your back either way.',
  };
}

const FRIENDLY_STARTERS = [
  {
    label: 'Catch up & sort my day',
    prompt: "Hey Sakhi! Just wanted to catch up — how's everything going, and can you help me sort out my thoughts for today?",
  },
  {
    label: 'Brainstorm an idea',
    prompt: "Let's brainstorm a creative new project or cool idea together like friends!",
  },
  {
    label: 'Untangle a problem',
    prompt: 'I have something on my mind I want to talk through honestly—can you help me break it down step by step?',
  },
];

async function captureVideoFrameBase64(stream: MediaStream): Promise<ChatAttachment> {
  const video = document.createElement('video');
  video.srcObject = stream;
  video.muted = true;
  await video.play();

  await new Promise((r) => setTimeout(r, 180));
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(1280, video.videoWidth || 1280);
  canvas.height = Math.round(
    (canvas.width / (video.videoWidth || 1280)) * (video.videoHeight || 720)
  );
  const ctx = canvas.getContext('2d');
  ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);

  stream.getTracks().forEach((t) => t.stop());

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return {
    id: uid('vis'),
    name: `capture_${new Date().toLocaleTimeString([], { hour12: false }).replace(/:/g, '')}.jpg`,
    mimeType: 'image/jpeg',
    data: dataUrl.split(',')[1] || '',
    previewUrl: dataUrl,
  };
}

export function ChatView({
  conversation,
  profile,
  privacy,
  voiceSettings,
  frontPageStyle,
  onChangeFrontPageStyle,
  telemetry,
  cpuTrace,
  selectedAgent,
  onSelectAgent,
  personalityMode,
  onSelectPersonalityMode,
  online,
  ollamaReachable,
  emergencyStopActive,
  activeMemoryCount,
  openTaskCount,
  activeDocumentCount,
  isStreaming,
  isSpeaking,
  wakeWordListening,
  onToggleWakeWordListening,
  useWebSearch,
  onToggleWebSearch,
  thinkingDepth,
  onChangeThinkingDepth,
  onSendMessage,
  onStopStreaming,
  onRegenerateLast,
  onSpeakText,
  onStopSpeaking,
  onApproveAction,
  onDismissAction,
  onNavigateView,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [analyzingFiles, setAnalyzingFiles] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDictating, setIsDictating] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomAnchorRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const isFrontPage = conversation.messages.length === 0;

  const speechSupported =
    typeof window !== 'undefined' &&
    voiceSettings.sttEnabled &&
    ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);

  useEffect(() => {
    if (!isFrontPage) return;
    const id = setInterval(() => setClockNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [isFrontPage]);

  useEffect(() => {
    if (!isFrontPage) {
      bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [
    isFrontPage,
    conversation.messages.length,
    conversation.messages[conversation.messages.length - 1]?.text,
  ]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const handleToggleDictation = () => {
    if (!speechSupported) return;
    if (isSpeaking) onStopSpeaking();

    if (isDictating) {
      recognitionRef.current?.stop();
      setIsDictating(false);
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
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((r) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    recognition.onerror = () => setIsDictating(false);
    recognition.onend = () => setIsDictating(false);

    recognitionRef.current = recognition;
    setIsDictating(true);
    recognition.start();
  };

  const handleCaptureScreen = async () => {
    setMediaNotice(null);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaNotice('Screen capture is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const shot = await captureVideoFrameBase64(stream);
      setAttachments((prev) => [...prev, shot].slice(0, 4));
    } catch {
      setMediaNotice('Screen capture cancelled or blocked by browser permissions.');
    }
  };

  const handleCaptureCamera = async () => {
    setMediaNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('Camera capture is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const frame = await captureVideoFrameBase64(stream);
      setAttachments((prev) => [...prev, frame].slice(0, 4));
    } catch {
      setMediaNotice('Camera capture cancelled or blocked by browser permissions.');
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAnalyzingFiles(true);
    setMediaNotice(null);
    const next: ChatAttachment[] = [];

    try {
      for (const file of Array.from(files).slice(0, 4)) {
        const isImage = file.type.startsWith('image/');
        const lower = file.name.toLowerCase();

        if (isImage) {
          const base64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              const res = typeof reader.result === 'string' ? reader.result : '';
              resolve(res.split(',')[1] || '');
            };
            reader.readAsDataURL(file);
          });
          next.push({
            id: uid('att'),
            name: file.name,
            mimeType: file.type,
            data: base64,
            previewUrl: URL.createObjectURL(file),
          });
        } else {
          let payloadBody: Record<string, unknown>;
          if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
            const base64 = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => {
                const res = typeof reader.result === 'string' ? reader.result : '';
                resolve(res.split(',')[1] || '');
              };
              reader.readAsDataURL(file);
            });
            payloadBody = {
              name: file.name,
              mimeType: file.type,
              base64Data: base64,
              saveToLibrary: false,
            };
          } else {
            const rawText = await file.text();
            payloadBody = {
              name: file.name,
              mimeType: file.type || 'text/plain',
              rawText,
              base64Data: '',
              saveToLibrary: false,
            };
          }

          const res = await authFetch('/api/documents/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payloadBody),
          });
          const data = (await res.json()) as {
            document?: { extractedText: string; wordCount: number };
            error?: string;
          };
          if (!res.ok || !data.document) {
            throw new Error(data.error || `Unable to read ${file.name}`);
          }
          next.push({
            id: uid('att'),
            name: file.name,
            mimeType: file.type || 'text/plain',
            data: data.document.extractedText,
            isText: true,
            wordCount: data.document.wordCount,
          });
        }
      }

      if (next.length > 0) {
        setAttachments((prev) => [...prev, ...next].slice(0, 4));
      }
    } catch (err) {
      setMediaNotice(err instanceof Error ? err.message : 'Unable to attach file.');
    } finally {
      setAnalyzingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isStreaming || analyzingFiles) return;
    const trimmed = input.trim();
    if (!trimmed && attachments.length === 0) return;
    if (isSpeaking) onStopSpeaking();
    onSendMessage(trimmed, attachments);
    setInput('');
    setAttachments([]);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const actionIconFor = (type: ToolAction['type']) => {
    if (type === 'save_memory') return Brain;
    if (type === 'workspace_run_command') return Terminal;
    if (type === 'workspace_mkdir' || type === 'workspace_write_file') return FolderOpen;
    return CheckSquare;
  };

  const sparkPoints = useMemo(() => {
    const w = 220;
    const h = 42;
    if (cpuTrace.length < 2) return `0,${h - 5} ${w},${h - 5}`;
    return cpuTrace
      .map((v, i) => {
        const x = (i / (cpuTrace.length - 1)) * w;
        const y = h - (Math.min(100, Math.max(0, v)) / 100) * (h - 8) - 4;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [cpuTrace]);

  const webSearchAvailable =
    online && privacy.allowWebSearch && privacy.routingMode !== 'local';

  const quickActionCards = [
    {
      title: 'Help with',
      sub: 'Coding',
      icon: Code2,
      action: () => {
        onSelectPersonalityMode('developer');
        onSelectAgent('developer');
        setInput('Help me build or debug a project inside athz_workspace.');
        textareaRef.current?.focus();
      },
    },
    {
      title: 'Summarize',
      sub: 'Document',
      icon: BookOpen,
      action: () => onNavigateView('knowledge'),
    },
    {
      title: 'Research',
      sub: 'Anything',
      icon: Search,
      action: () => {
        onSelectPersonalityMode('research');
        onSelectAgent('qurio');
        setInput('Research and compare ');
        textareaRef.current?.focus();
      },
    },
    {
      title: 'Automate',
      sub: 'Workspace',
      icon: Play,
      action: () => onNavigateView('tasks'),
    },
    {
      title: 'Explore',
      sub: 'Telemetry',
      icon: LayoutGrid,
      action: () => onNavigateView('monitor'),
    },
  ];

  // Two-Row Architectural Composer (gives full typing width on mobile & crisp tool rail on desktop)
  const renderComposer = (floating: boolean) => (
    <form
      onSubmit={handleSubmit}
      className="mx-auto w-full max-w-3xl transition-all"
    >
      {mediaNotice && (
        <p className="mb-2 px-1 text-xs font-medium text-amber-500 dark:text-amber-400">
          {mediaNotice}
        </p>
      )}

      {attachments.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 dark:border-neutral-800 dark:bg-[#111111] dark:text-zinc-200"
            >
              {att.previewUrl ? (
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  className="h-7 w-7 rounded object-cover"
                />
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-200" />
              )}
              <span className="max-w-[150px] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() =>
                  setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                }
                aria-label={`Remove ${att.name}`}
                className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        className={`flex flex-col rounded-2xl border transition-all ${
          floating
            ? 'border-zinc-300/90 bg-white/95 shadow-[0_8px_32px_rgba(0,0,0,0.06)] focus-within:border-zinc-900 dark:border-neutral-800 dark:bg-[#0A0A0A]/95 dark:shadow-[0_12px_36px_rgba(255,255,255,0.03)] dark:focus-within:border-white/45'
            : 'border-zinc-300 bg-white focus-within:border-zinc-900 dark:border-neutral-800 dark:bg-[#0A0A0A] dark:focus-within:border-white/45'
        }`}
      >
        <div className="flex items-start gap-2.5 px-3.5 pt-3 pb-1.5 sm:px-4">
          <Sparkles
            aria-hidden="true"
            className="mt-1.5 hidden h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500 sm:block"
          />
          <textarea
            ref={textareaRef}
            rows={floating ? 2 : 1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              analyzingFiles
                ? 'Extracting file contents…'
                : wakeWordListening
                  ? 'Listening for "Hey Sakhi"…'
                  : 'Ask Sakhi anything…'
            }
            className="font-typing min-h-[30px] min-w-0 flex-1 resize-none bg-transparent py-1 text-base sm:text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.docx,.txt,.csv,.md,.json,.ts,.tsx,.js,.jsx,.py,.java,.go,.rs,.cpp,.c,.h,.css,.html,.sql,.yml,.yaml"
          onChange={(e) => handleFilesSelected(e.target.files)}
          className="hidden"
        />

        {/* Composer Bottom Action Rail */}
        <div className="flex items-center justify-between gap-2 border-t border-zinc-200/70 px-2.5 py-2 sm:px-3 dark:border-neutral-800/80">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={analyzingFiles}
              title="Attach file, image, PDF, or code"
              aria-label="Attach file"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-100 shrink-0"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleCaptureScreen}
              title="Share screen frame with ATHZ Vision"
              aria-label="Share screen frame"
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-100 shrink-0"
            >
              <Monitor className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleCaptureCamera}
              title="Capture webcam frame with ATHZ Vision"
              aria-label="Capture camera frame"
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-100 shrink-0"
            >
              <Camera className="h-4 w-4" />
            </button>

            {webSearchAvailable && (
              <button
                type="button"
                onClick={onToggleWebSearch}
                title="Toggle live web search"
                aria-label="Toggle live web search"
                aria-pressed={useWebSearch}
                className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  useWebSearch
                    ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                    : 'border-transparent text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-100'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Web</span>
              </button>
            )}

            {speechSupported && (
              <button
                type="button"
                onClick={onToggleWakeWordListening}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  wakeWordListening
                    ? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400'
                    : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-800 dark:hover:text-zinc-200'
                }`}
              >
                <span>{wakeWordListening ? 'Hey Sakhi · ON' : 'Hey Sakhi'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {floating && (
              <div
                role="group"
                aria-label="Response speed"
                className="hidden sm:inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-neutral-800 dark:bg-[#111111]"
              >
                {(['low', 'medium', 'high'] as ThinkingDepth[]).map((depth) => (
                  <button
                    key={depth}
                    type="button"
                    onClick={() => onChangeThinkingDepth(depth)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      thinkingDepth === depth
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                    }`}
                  >
                    {depth === 'low' ? 'Fast' : depth === 'medium' ? 'Balanced' : 'Deep'}
                  </button>
                ))}
              </div>
            )}

            {speechSupported && (
              <button
                type="button"
                onClick={handleToggleDictation}
                title={isDictating ? 'Stop voice dictation' : 'Voice dictation'}
                aria-label={isDictating ? 'Stop voice dictation' : 'Voice dictation'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  isDictating
                    ? 'border-red-500/60 bg-red-500/15 text-red-400'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-neutral-800 dark:bg-[#141414] dark:text-zinc-200 dark:hover:bg-neutral-800'
                }`}
              >
                {isDictating ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              </button>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                aria-label="Stop response"
                className="flex h-8 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-xs font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
              >
                <Square className="h-3 w-3 fill-current" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={(!input.trim() && attachments.length === 0) || analyzingFiles}
                aria-label="Send message"
                className="flex h-8 w-8 sm:w-auto sm:px-3 items-center justify-center gap-1.5 rounded-lg bg-black text-xs font-medium text-white transition-colors hover:bg-neutral-800 disabled:opacity-35 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                <SendHorizontal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  );

  // Clean Mode Switcher Bar below Composer
  const renderFrontModeRow = () => (
    <div className="mx-auto mt-3.5 flex w-full max-w-3xl flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar rounded-xl border border-zinc-200/80 bg-white/80 p-1 dark:border-neutral-800 dark:bg-[#0A0A0A]/90">
        {[
          {
            id: 'normal' as const,
            label: 'Normal',
            icon: Sparkles,
            active: personalityMode === 'normal' && selectedAgent !== 'developer',
            onClick: () => {
              onSelectPersonalityMode('normal');
              onSelectAgent('auto');
            },
          },
          {
            id: 'developer' as const,
            label: 'Developer',
            icon: Code2,
            active: personalityMode === 'developer' || selectedAgent === 'developer',
            onClick: () => {
              onSelectPersonalityMode('developer');
              onSelectAgent('developer');
            },
          },
          {
            id: 'research' as const,
            label: 'Qurio Research',
            icon: Search,
            active: personalityMode === 'research',
            onClick: () => {
              onSelectPersonalityMode('research');
              onSelectAgent('qurio');
            },
          },
          {
            id: 'vision' as const,
            label: 'Vision',
            icon: Eye,
            active: false,
            onClick: () => {
              onSelectAgent('qurio');
              handleCaptureScreen();
            },
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={`flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                item.active
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-neutral-900 dark:hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-3">
        {/* Speed toggle visible on mobile right below mode row */}
        <div
          role="group"
          aria-label="Response speed"
          className="inline-flex sm:hidden items-center rounded-lg border border-zinc-200 bg-white/85 p-0.5 dark:border-neutral-800 dark:bg-[#0A0A0A]"
        >
          {(['low', 'medium', 'high'] as ThinkingDepth[]).map((depth) => (
            <button
              key={depth}
              type="button"
              onClick={() => onChangeThinkingDepth(depth)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                thinkingDepth === depth
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              {depth === 'low' ? 'Fast' : depth === 'medium' ? 'Balanced' : 'Deep'}
            </button>
          ))}
        </div>

        <span className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-400 dark:text-zinc-500 whitespace-nowrap">
          <span className="text-zinc-900 dark:text-zinc-200">▲</span>
          <span>Powered by ATHZ</span>
        </span>
      </div>
    </div>
  );

  // FRONT PAGE (Home) — Blending both requested reference styles
  if (isFrontPage) {
    const formattedDate = clockNow.toLocaleDateString([], {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const formattedTime = clockNow.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    return (
      <div className="athz-front-surface relative flex h-full min-h-0 flex-col overflow-x-hidden overflow-y-auto px-3.5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-8 sm:py-6">
        {/* Ambient Layered Monochrome Wave SVG Backdrop */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1440 720"
          preserveAspectRatio="none"
          className="pointer-events-none fixed inset-0 h-full w-full opacity-45 dark:opacity-100"
        >
          <defs>
            <linearGradient id="waveLineA" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(255,255,255,0)" />
              <stop offset="50%" stopColor="rgba(255,255,255,0.22)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </linearGradient>
            <linearGradient id="waveFillA" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.05)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0)" />
            </linearGradient>
          </defs>
          {frontPageStyle === 'horizon' && (
            <circle
              cx="620"
              cy="265"
              r="185"
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1.2"
            />
          )}
          <path
            d="M0,410 C320,330 610,495 960,405 C1180,348 1340,295 1440,250 L1440,720 L0,720 Z"
            fill="url(#waveFillA)"
          />
          <path
            d="M0,410 C320,330 610,495 960,405 C1180,348 1340,295 1440,250"
            fill="none"
            stroke="url(#waveLineA)"
            strokeWidth="1.4"
          />
          <path
            d="M0,455 C380,520 690,340 1050,430 C1230,475 1355,400 1440,340"
            fill="none"
            stroke="rgba(255,255,255,0.10)"
            strokeWidth="1"
          />
        </svg>

        {emergencyStopActive && (
          <div className="relative z-10 mx-auto mb-3 flex w-full max-w-5xl items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2 text-xs text-red-400">
            <span className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>ATHZ Guardian Emergency Stop is engaged. Workspace actions are paused.</span>
            </span>
            <button
              type="button"
              onClick={() => onNavigateView('settings')}
              className="underline hover:text-red-300 shrink-0"
            >
              Open Settings
            </button>
          </div>
        )}

        {/* Quiet Front Style Switcher (Horizon vs Core) */}
        <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 sm:gap-4">
          <p className="text-[11px] sm:text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
            {privacy.memoryEnabled ? `${activeMemoryCount} memories` : 'Memory paused'}
            {' · '}
            {openTaskCount} tasks
            {' · '}
            {activeDocumentCount} RAG docs
            {' · '}
            {ollamaReachable ? 'Local Ollama ready' : online ? 'Cloud ready' : 'Offline'}
          </p>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white/80 p-0.5 dark:border-neutral-800 dark:bg-[#0A0A0A]">
            {(['horizon', 'core'] as const).map((styleId) => (
              <button
                key={styleId}
                type="button"
                onClick={() => onChangeFrontPageStyle(styleId)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                  frontPageStyle === styleId
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                {styleId === 'horizon' ? 'Horizon' : 'Core'}
              </button>
            ))}
          </div>
        </div>

        {/* Main Front Stage */}
        <div
          className={`relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center py-4 sm:py-6 ${
            frontPageStyle === 'horizon' ? 'gap-6 lg:gap-8' : 'justify-center'
          }`}
        >
          {/* Center Column */}
          <div
            className={`flex min-w-0 flex-1 flex-col items-center text-center ${
              frontPageStyle === 'horizon' ? 'lg:pr-2' : ''
            }`}
          >
            {frontPageStyle === 'core' ? (
              /* Style 2: Orbital A Ring + ATHZU */
              <>
                <div className="relative mb-4 sm:mb-5 flex h-24 w-24 sm:h-32 sm:w-32 items-center justify-center">
                  <svg viewBox="0 0 160 160" className="h-full w-full">
                    <defs>
                      <linearGradient id="coreRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#FFFFFF" />
                        <stop offset="50%" stopColor="#D4D4D8" />
                        <stop offset="100%" stopColor="#71717A" />
                      </linearGradient>
                    </defs>
                    <ellipse
                      cx="80"
                      cy="80"
                      rx="72"
                      ry="34"
                      fill="none"
                      stroke="rgba(161,161,170,0.28)"
                      strokeWidth="1"
                    />
                    <circle
                      cx="80"
                      cy="80"
                      r="52"
                      fill="rgba(255,255,255,0.04)"
                      stroke="url(#coreRingGrad)"
                      strokeWidth="2.4"
                    />
                    <path
                      d="M80 48L102 104H91.5L80 73L68.5 104H58L80 48Z"
                      fill="url(#coreRingGrad)"
                    />
                    <path
                      d="M70 90H90"
                      stroke="#FFFFFF"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>

                <h1 className="font-display text-2xl sm:text-4xl font-medium tracking-[0.34em] sm:tracking-[0.38em] text-zinc-900 dark:text-zinc-50 pl-[0.34em] sm:pl-[0.38em]">
                  ATHZU
                </h1>
                <p className="mt-1.5 sm:mt-2 font-display text-xs sm:text-sm tracking-[0.18em] sm:tracking-[0.2em] text-zinc-500 dark:text-zinc-300">
                  Your Personal Intelligence.
                </p>
              </>
            ) : (
              /* Style 1: Star Emblem + Athzu */
              <>
                <div className="mb-2.5 sm:mb-3 flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center">
                  <svg viewBox="0 0 48 48" className="h-9 w-9 sm:h-11 sm:w-11">
                    <defs>
                      <linearGradient id="horizonStar" x1="0" y1="0" x2="48" y2="48">
                        <stop offset="0%" stopColor="#FFFFFF" />
                        <stop offset="55%" stopColor="#D4D4D8" />
                        <stop offset="100%" stopColor="#52525B" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M24 4L28.5 19.5L44 24L28.5 28.5L24 44L19.5 28.5L4 24L19.5 19.5L24 4Z"
                      fill="url(#horizonStar)"
                    />
                  </svg>
                </div>

                <h1 className="font-display text-2xl font-medium tracking-[0.26em] sm:tracking-[0.28em] text-zinc-900 dark:text-zinc-50 sm:text-4xl">
                  ATHZU
                </h1>
                <p className="mt-1.5 sm:mt-2 font-display text-xs sm:text-sm tracking-[0.16em] sm:tracking-[0.18em] text-zinc-500 dark:text-zinc-300">
                  SAKHI · Your Personal Intelligence.
                </p>
              </>
            )}

            {/* Monochrome Divider Rule */}
            <div className="my-4 sm:my-5 flex w-48 sm:w-64 items-center justify-center gap-2">
              <span className="h-px flex-1 bg-gradient-to-r from-transparent to-zinc-400/60 dark:to-white/40" />
              <span className="h-1.5 w-1.5 rotate-45 bg-black dark:bg-white" />
              <span className="h-px flex-1 bg-gradient-to-l from-transparent to-zinc-400/60 dark:to-white/40" />
            </div>

            {/* Warm Friend Greeting */}
            {(() => {
              const greeting = getFriendGreeting(profile.name);
              return (
                <div className="space-y-1.5 px-1 max-w-2xl">
                  <p className="font-display text-lg sm:text-2xl font-medium tracking-tight text-zinc-900 dark:text-zinc-100">
                    {greeting.headline}
                  </p>
                  <p className="font-typing text-xs sm:text-[15px] text-zinc-500 dark:text-zinc-400">
                    {greeting.subline}
                  </p>
                </div>
              );
            })()}

            {/* Primary Luminous Composer Dock */}
            <div className="mt-6 sm:mt-7 w-full">{renderComposer(true)}</div>

            {/* Clean Mode Selector + Speed Row */}
            {renderFrontModeRow()}

            {/* Friendly Quick-Start Prompts (lightweight, unboxed text links with subtle borders) */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {FRIENDLY_STARTERS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => onSendMessage(starter.prompt, [])}
                  className="font-typing inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/90 bg-white/75 px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:border-zinc-400 hover:text-zinc-950 dark:border-neutral-800/90 dark:bg-[#0A0A0A]/80 dark:text-zinc-400 dark:hover:border-neutral-600 dark:hover:text-zinc-100 whitespace-nowrap"
                >
                  <span>{starter.label}</span>
                  <ArrowUpRight className="h-3 w-3 opacity-60" />
                </button>
              ))}
            </div>

            {/* 5 Quick Action Glass Tiles in Horizon Style */}
            {frontPageStyle === 'horizon' && (
              <div className="mt-5 sm:mt-6 grid w-full max-w-3xl grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-5">
                {quickActionCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.sub}
                      type="button"
                      onClick={card.action}
                      className="group last:col-span-2 sm:last:col-span-1 flex flex-col items-start justify-between gap-2 rounded-xl border border-zinc-200 bg-white/85 px-3.5 py-3 text-left transition-colors hover:border-black hover:bg-zinc-50 dark:border-neutral-800 dark:bg-[#0A0A0A]/90 dark:hover:border-white/35 dark:hover:bg-[#121212]"
                    >
                      <Icon className="h-4 w-4 text-zinc-700 transition-transform group-hover:translate-x-0.5 dark:text-zinc-300" />
                      <div>
                        <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                          {card.title}
                        </span>
                        <span className="block text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {card.sub}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Utility Column in Horizon Style (Real Clock + Live System Status) */}
          {frontPageStyle === 'horizon' && (
            <aside className="hidden w-64 shrink-0 flex-col gap-4 xl:flex">
              <div className="rounded-2xl border border-zinc-200 bg-white/85 p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]/90">
                <p className="font-display text-4xl font-light tracking-tight tabular-nums text-zinc-900 dark:text-zinc-50">
                  {formattedTime}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{formattedDate}</p>
                <p className="mt-4 border-t border-zinc-200/80 pt-3 text-xs font-medium text-zinc-700 dark:border-neutral-800 dark:text-zinc-300">
                  {ollamaReachable
                    ? 'Local Engine Active'
                    : online
                      ? 'ATHZ Cloud Connected'
                      : 'Offline Standby'}
                </p>
              </div>

              <div className="rounded-2xl border border-zinc-200 bg-white/85 p-5 dark:border-neutral-800 dark:bg-[#0A0A0A]/90">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-display text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    System Status
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateView('monitor')}
                    className="text-[11px] text-zinc-900 hover:underline dark:text-zinc-200"
                  >
                    Details
                  </button>
                </div>

                <svg viewBox="0 0 220 42" className="mb-4 h-10 w-full overflow-visible">
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-zinc-900 dark:text-zinc-200"
                    points={sparkPoints}
                  />
                </svg>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">CPU</span>
                    <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                      {telemetry ? `${telemetry.cpuUsagePercent}%` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">RAM</span>
                    <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                      {telemetry ? `${telemetry.memoryUsagePercent}%` : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-500 dark:text-zinc-400">Storage</span>
                    <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                      {telemetry?.diskUsagePercent != null ? `${telemetry.diskUsagePercent}%` : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </aside>
          )}
        </div>
      </div>
    );
  }

  // ACTIVE CONVERSATION THREAD
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAFAFA] dark:bg-black">
      {emergencyStopActive && (
        <div className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-500/10 px-6 py-2 text-xs text-red-400">
          <span className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              ATHZ Guardian Emergency Stop is engaged. Workspace automation and autonomous tasks
              are paused.
            </span>
          </span>
          <button
            type="button"
            onClick={() => onNavigateView('settings')}
            className="underline hover:text-red-300 shrink-0"
          >
            Manage in Settings
          </button>
        </div>
      )}

      {/* Clean Reasoning & Agent Strip */}
      <div className="flex items-center justify-between gap-3 border-b border-zinc-200/80 bg-white/90 px-3.5 py-2 sm:px-8 dark:border-neutral-800 dark:bg-black/95">
        <p className="hidden sm:block truncate text-xs font-medium text-zinc-500 dark:text-zinc-400 max-w-sm">
          {conversation.title || 'New Conversation'}
        </p>

        <div className="flex w-full sm:w-auto items-center justify-between sm:justify-end gap-2">
          <div
            role="group"
            aria-label="Reasoning depth"
            className="flex items-center rounded-lg border border-zinc-200/80 bg-zinc-100 p-0.5 dark:border-neutral-800 dark:bg-[#0A0A0A]"
          >
            {(['low', 'medium', 'high'] as ThinkingDepth[]).map((depth) => (
              <button
                key={depth}
                type="button"
                onClick={() => onChangeThinkingDepth(depth)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  thinkingDepth === depth
                    ? 'bg-black text-white shadow-xs dark:bg-white dark:text-black'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {depth === 'low' ? 'Fast' : depth === 'medium' ? 'Balanced' : 'Deep'}
              </button>
            ))}
          </div>

          <select
            value={selectedAgent}
            onChange={(e) => onSelectAgent(e.target.value as AgentId)}
            aria-label="Select ATHZ Agent"
            className="min-h-[32px] max-w-[165px] sm:max-w-none rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 focus:border-black focus:outline-none dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-200 dark:focus:border-white"
          >
            {AGENT_OPTIONS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Scrollable Thread */}
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-3.5 sm:px-8">
        <div className="mx-auto flex w-full max-w-3xl flex-col py-5 sm:py-8 space-y-6 sm:space-y-7">
          {conversation.messages.map((msg, idx) => {
            const isLast = idx === conversation.messages.length - 1;
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex flex-col items-end">
                  <div className="font-typing max-w-[90%] sm:max-w-[82%] rounded-2xl rounded-tr-sm border border-zinc-200/90 bg-white px-4 py-2.5 sm:py-3 text-[15px] leading-relaxed text-zinc-900 shadow-xs dark:border-neutral-800 dark:bg-[#121212] dark:text-zinc-100">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="mb-2.5 flex flex-wrap gap-2">
                        {msg.attachments.map((att) => (
                          <div
                            key={att.id}
                            className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-700 dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-300"
                          >
                            {att.previewUrl ? (
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                className="h-10 w-10 rounded object-cover"
                              />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span className="max-w-[170px] truncate">{att.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex flex-col items-start">
                <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <span className="font-display font-semibold tracking-wide text-zinc-900 dark:text-zinc-100">
                    SAKHI
                  </span>
                  {msg.modelUsed && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{msg.modelUsed}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                {msg.actions && msg.actions.length > 0 && (
                  <div className="mb-3 flex w-full flex-col gap-1.5">
                    {msg.actions.map((act, aIdx) => {
                      const ActionIcon = actionIconFor(act.type);
                      const targetView: WorkspaceView =
                        act.type === 'save_memory'
                          ? 'memory'
                          : act.type.startsWith('workspace_')
                            ? 'developer'
                            : 'tasks';
                      return (
                        <div
                          key={act.id || `${msg.id}_act_${aIdx}`}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-xs text-zinc-700 dark:border-neutral-800 dark:bg-[#0A0A0A] dark:text-zinc-300"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <ActionIcon className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-200" />
                              <span className="truncate font-medium">
                                {act.requiresApproval && !act.approved && !act.dismissed
                                  ? `ATHZ Guardian Approval — ${act.summary}`
                                  : act.dismissed
                                    ? `Declined — ${act.summary}`
                                    : act.summary}
                              </span>
                            </div>
                            {act.executionResult && (
                              <p className="mt-1 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                                {act.executionResult}
                              </p>
                            )}
                          </div>

                          {act.requiresApproval && !act.approved && !act.dismissed ? (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => onApproveAction(msg.id, aIdx, act)}
                                className="rounded-md bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => onDismissAction(msg.id, aIdx)}
                                className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800"
                              >
                                Decline
                              </button>
                            </div>
                          ) : (
                            !act.dismissed && (
                              <button
                                type="button"
                                onClick={() => onNavigateView(targetView)}
                                className="shrink-0 font-medium text-zinc-900 hover:underline dark:text-zinc-200"
                              >
                                Open
                              </button>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {msg.error ? (
                  <div className="w-full rounded-xl border border-red-300 bg-red-50/70 p-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                    <p>{msg.error}</p>
                    {isLast && !isStreaming && (
                      <button
                        type="button"
                        onClick={onRegenerateLast}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 dark:border-red-800 dark:bg-zinc-900 dark:text-red-200 dark:hover:bg-zinc-800"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                ) : msg.text ? (
                  <div className="ai-prose font-typing w-full text-zinc-800 dark:text-zinc-200">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children, ...props }) => {
                          const safeHref = safeExternalUrl(href);
                          if (!safeHref) {
                            return <span className="underline">{children}</span>;
                          }
                          return (
                            <a
                              {...props}
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {children}
                            </a>
                          );
                        },
                      }}
                    >
                      {msg.text}
                    </ReactMarkdown>
                  </div>
                ) : (
                  isStreaming &&
                  isLast && (
                    <div className="flex items-center gap-2.5 py-2 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                      <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded border border-zinc-300 dark:border-neutral-700">
                        <span className="h-1.5 w-1.5 bg-zinc-900 dark:bg-zinc-100" />
                      </span>
                      <span>
                        {useWebSearch && webSearchAvailable
                          ? 'Searching the web…'
                          : 'Thinking…'}
                      </span>
                    </div>
                  )
                )}

                {msg.citations && msg.citations.length > 0 && (
                  <div className="mt-4 w-full border-t border-zinc-200 pt-3 dark:border-neutral-800">
                    <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Knowledge Brain Sources</span>
                    </p>
                    <div className="space-y-1.5">
                      {msg.citations.map((c, cIdx) => (
                        <div
                          key={`${c.documentId}_${c.chunkIndex}`}
                          className="rounded-lg border border-zinc-200/80 bg-zinc-50 px-3 py-2 text-xs dark:border-neutral-800 dark:bg-[#0A0A0A]"
                        >
                          <div className="flex items-center justify-between gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                            <span>
                              [{cIdx + 1}] {c.documentName} · chunk {c.chunkIndex + 1}
                            </span>
                            <span className="font-mono tabular-nums text-zinc-500">
                              score {c.score}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-zinc-500 dark:text-zinc-400">
                            {c.snippet}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-4 w-full border-t border-zinc-200 pt-3 dark:border-neutral-800">
                    <p className="mb-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      Web sources
                    </p>
                    <div className="space-y-1">
                      {msg.sources.map((src, sIdx) => {
                        const safeHref = safeExternalUrl(src.uri);
                        if (!safeHref) return null;
                        return (
                          <a
                            key={safeHref}
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-between gap-3 rounded-md py-1 text-xs text-zinc-700 hover:text-black dark:text-zinc-300 dark:hover:text-white"
                          >
                            <span className="truncate">
                              <span className="mr-2 font-mono tabular-nums text-zinc-400">
                                {String(sIdx + 1).padStart(2, '0')}.
                              </span>
                              {src.title}
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}

                {msg.text && !(isStreaming && isLast) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, msg.text)}
                      className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    {voiceSettings.ttsEnabled && (
                      <button
                        type="button"
                        onClick={() =>
                          isSpeaking ? onStopSpeaking() : onSpeakText(msg.text)
                        }
                        className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        {isSpeaking ? (
                          <>
                            <VolumeX className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" />
                            <span>Stop audio</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>Read aloud</span>
                          </>
                        )}
                      </button>
                    )}

                    {isLast && (
                      <button
                        type="button"
                        onClick={onRegenerateLast}
                        className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Regenerate</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomAnchorRef} />
        </div>
      </div>

      {/* Bottom Monochrome Typing Dock */}
      <div className="border-t border-zinc-200 bg-[#FAFAFA] px-3 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 sm:py-3.5 dark:border-neutral-800 dark:bg-black">
        {renderComposer(false)}
      </div>
    </div>
  );
}
