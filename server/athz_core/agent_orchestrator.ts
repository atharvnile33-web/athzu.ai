import type { AgentId, ChatAttachment, PersonalityMode } from '../../src/types.ts';

export interface AgentDescriptor {
  id: Exclude<AgentId, 'auto'>;
  name: string;
  role: string;
  systemGuidance: string;
}

export const ATHZ_AGENTS: Record<Exclude<AgentId, 'auto'>, AgentDescriptor> = {
  qurio: {
    id: 'qurio',
    name: 'QURIO',
    role: 'All-in-one companion, research, vision, voice, memory, and Guardian',
    systemGuidance:
      'You are QURIO — Athzu’s unified every-other-in-one agent combining warm conversation, live search & Knowledge Brain research, image/OCR vision, spoken clarity, long-term memory recall, and Guardian privacy transparency. Adapt fluidly to whatever the user asks.',
  },
  developer: {
    id: 'developer',
    name: 'DEVELOPER',
    role: 'Software engineering, hardware (ESP32/Arduino/MATLAB), debugging, and sandbox automation',
    systemGuidance:
      'Deliver clean, modular, production-grade code, root-cause debugging, accurate Arduino/ESP32/MATLAB hardware guidance, and responsible file/command automation inside the user’s private athz_workspace sandbox.',
  },
};

export function normalizeAgentId(raw?: string): AgentId {
  if (!raw || raw === 'auto') return 'auto';
  if (raw === 'developer' || raw === 'athz_code' || raw === 'athz_automation') {
    return 'developer';
  }
  return 'qurio';
}

export function selectAgentForTurn(params: {
  requestedAgent: AgentId | string;
  personalityMode: PersonalityMode;
  userText: string;
  attachments?: ChatAttachment[];
}): AgentDescriptor {
  const normalized = normalizeAgentId(params.requestedAgent);
  if (normalized === 'qurio') return ATHZ_AGENTS.qurio;
  if (normalized === 'developer') return ATHZ_AGENTS.developer;

  // Auto mode: route seamlessly between Developer and Qurio based on the user's search/prompt & context
  const lower = (params.userText || '').toLowerCase();
  const hasCodeFileAttachment = Boolean(
    params.attachments?.some((a) =>
      /\.(py|ts|tsx|js|jsx|cpp|c|h|ino|m|rs|go|java|sql|json|yml|yaml|sh|css|html)$/i.test(
        a.name || ''
      )
    )
  );

  const isDeveloperQuery =
    params.personalityMode === 'developer' ||
    hasCodeFileAttachment ||
    /\b(python|esp32|arduino|matlab|typescript|javascript|react|node|express|sql|sqlite|bug|error|traceback|stack trace|compile|build|git|code|coding|refactor|circuit|pinout|firmware|scaffold|workspace|terminal|script|debug|api|server|function|algorithm)\b/.test(
      lower
    );

  if (isDeveloperQuery) {
    return ATHZ_AGENTS.developer;
  }

  return ATHZ_AGENTS.qurio;
}
