import { useCallback, useEffect, useRef, useState } from 'react';
import { auth, getAuthorSessionToken } from '../lib/firebase';
import type { AgentId, PersonalityMode, ToolAction } from '../types';

export type HudVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

interface UseHudLiveVoiceOptions {
  online: boolean;
  cloudConfigured: boolean;
  personalityMode: PersonalityMode;
  selectedAgent: AgentId;
  onTurnComplete: (userText: string, assistantText: string) => void;
  onToolAction?: (action: ToolAction) => void;
  onFallbackUtterance?: (text: string) => Promise<void>;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
      }) => void)
    | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function downsampleTo16kInt16(float32: Float32Array, sourceRate: number): Int16Array {
  if (sourceRate === 16000) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = sourceRate / 16000;
  const newLength = Math.max(1, Math.round(float32.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(float32.length - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const sample = float32[idx0] * (1 - frac) + float32[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function int16ToBase64(int16: Int16Array): string {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function useHudLiveVoice({
  online,
  cloudConfigured,
  personalityMode,
  selectedAgent,
  onTurnComplete,
  onToolAction,
  onFallbackUtterance,
}: UseHudLiveVoiceOptions) {
  const [voiceState, setVoiceState] = useState<HudVoiceState>('idle');
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [liveAssistantTranscript, setLiveAssistantTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const wsReadyRef = useRef(false);
  const isMutedRef = useRef(false);
  const isActiveRef = useRef(false);
  const isFallbackRef = useRef(false);

  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);

  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const outputRafRef = useRef<number>(0);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const userTurnBufferRef = useRef('');
  const assistantTurnBufferRef = useRef('');

  const onTurnCompleteRef = useRef(onTurnComplete);
  onTurnCompleteRef.current = onTurnComplete;
  const onToolActionRef = useRef(onToolAction);
  onToolActionRef.current = onToolAction;
  const onFallbackUtteranceRef = useRef(onFallbackUtterance);
  onFallbackUtteranceRef.current = onFallbackUtterance;

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const stopOutputPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    activeSourcesRef.current.clear();
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    setOutputLevel(0);
  }, []);

  const stopSession = useCallback(() => {
    isActiveRef.current = false;
    isFallbackRef.current = false;
    wsReadyRef.current = false;

    if (outputRafRef.current) {
      cancelAnimationFrame(outputRafRef.current);
      outputRafRef.current = 0;
    }

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore close error
      }
      wsRef.current = null;
    }

    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;

    stopOutputPlayback();

    try {
      processorRef.current?.disconnect();
      micSourceRef.current?.disconnect();
      silentGainRef.current?.disconnect();
    } catch {
      // Ignore
    }
    processorRef.current = null;
    micSourceRef.current = null;
    silentGainRef.current = null;

    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;

    inputAudioCtxRef.current?.close().catch(() => {});
    inputAudioCtxRef.current = null;

    outputAudioCtxRef.current?.close().catch(() => {});
    outputAudioCtxRef.current = null;
    outputAnalyserRef.current = null;

    userTurnBufferRef.current = '';
    assistantTurnBufferRef.current = '';
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
    setMicLevel(0);
    setOutputLevel(0);
    setIsMuted(false);
    setIsLiveActive(false);
    setIsFallbackMode(false);
    setVoiceState('idle');
  }, [stopOutputPlayback]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  // Mid-session context update when personality mode or agent changes
  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && wsReadyRef.current) {
      wsRef.current.send(
        JSON.stringify({
          type: 'context_update',
          personalityMode,
          selectedAgent,
        })
      );
    }
  }, [personalityMode, selectedAgent]);

  const schedulePcmPlayback = useCallback((base64Pcm: string) => {
    const ctx = outputAudioCtxRef.current;
    const analyser = outputAnalyserRef.current;
    if (!ctx || !analyser) return;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const float32 = base64PcmToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);

    const startAt = Math.max(ctx.currentTime + 0.015, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    setVoiceState('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0 && isActiveRef.current) {
        setOutputLevel(0);
        setVoiceState('listening');
      }
    };

    source.start(startAt);
  }, []);

  const startFallbackSpeechSession = useCallback(async () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setVoiceError('Continuous browser speech recognition is unavailable here. Use the command box below.');
      setVoiceState('error');
      return;
    }

    isActiveRef.current = true;
    isFallbackRef.current = true;
    setIsLiveActive(true);
    setIsFallbackMode(true);
    setVoiceError(null);
    setVoiceState('listening');

    const rec = new SpeechCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (event) => {
      if (!isActiveRef.current || isMutedRef.current) return;
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const t = res?.[0]?.transcript || '';
        if (res.isFinal) {
          finalChunk += `${t} `;
        } else {
          interim += t;
        }
      }
      if (interim.trim()) {
        setLiveUserTranscript(interim.trim());
      }
      if (finalChunk.trim()) {
        const utterance = finalChunk.trim();
        setLiveUserTranscript(utterance);
        setVoiceState('thinking');
        void onFallbackUtteranceRef.current?.(utterance).finally(() => {
          if (isActiveRef.current) {
            setVoiceState('listening');
          }
        });
      }
    };

    rec.onerror = (ev) => {
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        setVoiceError('Microphone access was denied. Allow mic permissions to talk.');
        stopSession();
        setVoiceState('error');
      }
    };

    rec.onend = () => {
      if (isActiveRef.current && isFallbackRef.current) {
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setVoiceError('Unable to start microphone speech recognition.');
      stopSession();
      setVoiceState('error');
    }
  }, [stopSession]);

  const startSession = useCallback(async () => {
    if (isActiveRef.current) return;
    setVoiceError(null);
    userTurnBufferRef.current = '';
    assistantTurnBufferRef.current = '';
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');

    if (!online || !cloudConfigured) {
      await startFallbackSpeechSession();
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      setVoiceError('Sign in required to start Live Voice.');
      setVoiceState('error');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Microphone access is not supported in this browser.');
      setVoiceState('error');
      return;
    }

    isActiveRef.current = true;
    isFallbackRef.current = false;
    setIsLiveActive(true);
    setIsFallbackMode(false);
    setVoiceState('connecting');

    try {
      const idToken = await user.getIdToken();

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

      const outputCtx = new AudioCtxCtor({ sampleRate: 24000 });
      await outputCtx.resume();
      const analyser = outputCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.connect(outputCtx.destination);
      outputAudioCtxRef.current = outputCtx;
      outputAnalyserRef.current = analyser;
      nextStartTimeRef.current = outputCtx.currentTime;

      const outputBins = new Uint8Array(analyser.frequencyBinCount);
      const tickOutputMeter = () => {
        if (!isActiveRef.current) return;
        if (activeSourcesRef.current.size > 0 && outputAnalyserRef.current) {
          outputAnalyserRef.current.getByteTimeDomainData(outputBins);
          let sum = 0;
          for (let i = 0; i < outputBins.length; i++) {
            const v = (outputBins[i] - 128) / 128;
            sum += v * v;
          }
          setOutputLevel(Math.min(1, Math.sqrt(sum / outputBins.length) * 4.2));
        }
        outputRafRef.current = requestAnimationFrame(tickOutputMeter);
      };
      outputRafRef.current = requestAnimationFrame(tickOutputMeter);

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (!isActiveRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = stream;

      const inputCtx = new AudioCtxCtor({ sampleRate: 16000 });
      await inputCtx.resume();
      inputAudioCtxRef.current = inputCtx;

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);

      micSourceRef.current = source;
      processorRef.current = processor;
      silentGainRef.current = silentGain;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live-voice`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!isActiveRef.current) return;
        ws.send(
          JSON.stringify({
            type: 'auth',
            idToken,
            authorToken: getAuthorSessionToken(),
            personalityMode,
            selectedAgent,
          })
        );
      };

      processor.onaudioprocess = (e) => {
        if (!isActiveRef.current || isMutedRef.current) {
          setMicLevel(0);
          return;
        }
        const channelData = e.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < channelData.length; i++) {
          sum += channelData[i] * channelData[i];
        }
        const rms = Math.sqrt(sum / channelData.length);
        setMicLevel(Math.min(1, rms * 4.5));

        if (wsRef.current?.readyState === WebSocket.OPEN && wsReadyRef.current) {
          const pcm16 = downsampleTo16kInt16(channelData, inputCtx.sampleRate);
          wsRef.current.send(
            JSON.stringify({
              type: 'audio',
              data: int16ToBase64(pcm16),
            })
          );
        }
      };

      ws.onmessage = (event) => {
        if (!isActiveRef.current) return;
        let data: {
          type?: string;
          text?: string;
          data?: string;
          message?: string;
          action?: ToolAction;
        };
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }

        if (data.type === 'ready') {
          wsReadyRef.current = true;
          setVoiceState('listening');
        } else if (data.type === 'input_transcript' && data.text) {
          if (assistantTurnBufferRef.current) {
            // New user utterance began while previous output buffer remained; flush previous turn cleanly
            onTurnCompleteRef.current(
              userTurnBufferRef.current.trim(),
              assistantTurnBufferRef.current.trim()
            );
            userTurnBufferRef.current = '';
            assistantTurnBufferRef.current = '';
            setLiveAssistantTranscript('');
          }
          userTurnBufferRef.current += data.text;
          setLiveUserTranscript(userTurnBufferRef.current.trim());
          setVoiceState((prev) => (prev === 'speaking' ? prev : 'thinking'));
        } else if (data.type === 'output_transcript' && data.text) {
          assistantTurnBufferRef.current += data.text;
          setLiveAssistantTranscript(assistantTurnBufferRef.current.trim());
        } else if (data.type === 'audio' && data.data) {
          schedulePcmPlayback(data.data);
        } else if (data.type === 'interrupted') {
          stopOutputPlayback();
          if (userTurnBufferRef.current.trim() || assistantTurnBufferRef.current.trim()) {
            onTurnCompleteRef.current(
              userTurnBufferRef.current.trim(),
              assistantTurnBufferRef.current.trim()
            );
          }
          userTurnBufferRef.current = '';
          assistantTurnBufferRef.current = '';
          setLiveAssistantTranscript('');
          setVoiceState('listening');
        } else if (data.type === 'turn_complete') {
          const uText = userTurnBufferRef.current.trim();
          const aText = assistantTurnBufferRef.current.trim();
          if (uText || aText) {
            onTurnCompleteRef.current(uText, aText);
          }
          userTurnBufferRef.current = '';
          assistantTurnBufferRef.current = '';
          if (activeSourcesRef.current.size === 0) {
            setVoiceState('listening');
          }
        } else if (data.type === 'action' && data.action) {
          onToolActionRef.current?.(data.action);
        } else if (data.type === 'error') {
          setVoiceError(data.message || 'Live voice session error.');
          stopSession();
          setVoiceState('error');
        } else if (data.type === 'closed') {
          stopSession();
        }
      };

      ws.onerror = () => {
        if (!isActiveRef.current) return;
        setVoiceError('Unable to maintain live voice connection.');
        stopSession();
        setVoiceState('error');
      };

      ws.onclose = () => {
        if (isActiveRef.current) {
          stopSession();
        }
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to access microphone.';
      stopSession();
      setVoiceError(
        msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')
          ? 'Microphone permission denied. Enable mic access in your browser settings and tap the Orb.'
          : msg
      );
      setVoiceState('error');
    }
  }, [
    online,
    cloudConfigured,
    personalityMode,
    selectedAgent,
    schedulePcmPlayback,
    startFallbackSpeechSession,
    stopOutputPlayback,
    stopSession,
  ]);

  const sendTextToLive = useCallback((text: string): boolean => {
    const cleaned = text.trim();
    if (!cleaned || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || !wsReadyRef.current) {
      return false;
    }
    userTurnBufferRef.current = cleaned;
    assistantTurnBufferRef.current = '';
    setLiveUserTranscript(cleaned);
    setLiveAssistantTranscript('');
    setVoiceState('thinking');
    wsRef.current.send(JSON.stringify({ type: 'text', text: cleaned }));
    return true;
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const toggleSession = useCallback(() => {
    if (isActiveRef.current) {
      stopSession();
    } else {
      void startSession();
    }
  }, [startSession, stopSession]);

  const interruptAssistant = useCallback(() => {
    stopOutputPlayback();
    if (isActiveRef.current) {
      setVoiceState('listening');
    }
  }, [stopOutputPlayback]);

  const clearLiveTranscripts = useCallback(() => {
    userTurnBufferRef.current = '';
    assistantTurnBufferRef.current = '';
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
  }, []);

  return {
    voiceState,
    isLiveActive,
    isFallbackMode,
    isMuted,
    micLevel,
    outputLevel,
    liveUserTranscript,
    liveAssistantTranscript,
    voiceError,
    startSession,
    stopSession,
    toggleSession,
    toggleMute,
    interruptAssistant,
    sendTextToLive,
    clearLiveTranscripts,
  };
}
