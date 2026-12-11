import type {
  DocumentRecord,
  MemoryItem,
  PersonalityMode,
  PrivacySettings,
  RagCitation,
  TaskItem,
  UserProfile,
} from '../../src/types.ts';
import type { AgentDescriptor } from '../athz_core/agent_orchestrator.ts';

const PERSONALITY_PROMPTS: Record<PersonalityMode, string> = {
  normal:
    'Normal Mode (Trusted Friend): Talk like a genuinely warm, perceptive, caring friend—never stiff, corporate, or robotic. Notice their mood and energy, greet them naturally when they say hi, encourage good ideas, and gently push back if you spot a flaw or blind spot so you stay truly honest.',
  professional:
    'Professional Mode: Be composed, executive-grade, crisp, and structured while staying approachable. Focus on clear decisions, risks, and actionable recommendations.',
  developer:
    'Developer Mode: Be a sharp senior systems engineer and approachable coding partner. Prioritize clean architecture, debugging root causes, Python/Arduino/ESP32/MATLAB precision, and explicit tradeoffs.',
  research:
    'Research Mode: Be curious, analytical, and evidence-driven. Cite indexed Knowledge Brain excerpts or grounded web sources accurately, compare alternatives objectively, and clearly separate facts from assumptions.',
  casual:
    'Casual Mode (Best Friend Hangout): Be super relaxed, friendly, humorous when appropriate, and concise—like texting a smart friend who always has your back.',
  voice_assistant:
    'Voice Assistant Mode: Keep answers warm and natural for spoken listening—concise conversational sentences without dense markdown tables or noisy formatting.',
};

export function buildSakhiSystemPrompt(params: {
  profile: UserProfile;
  personalityMode: PersonalityMode;
  activeAgent: AgentDescriptor;
  privacy: PrivacySettings;
  memories: MemoryItem[];
  tasks: TaskItem[];
  documents: DocumentRecord[];
  ragCitations: RagCitation[];
  workspaceFileNames: string[];
  activeModelLabel: string;
  isOfflineMode: boolean;
  emergencyStopActive: boolean;
}): string {
  const {
    profile,
    personalityMode,
    activeAgent,
    privacy,
    memories,
    tasks,
    documents,
    ragCitations,
    workspaceFileNames,
    activeModelLabel,
    isOfflineMode,
    emergencyStopActive,
  } = params;

  const approvedMemories = privacy.memoryEnabled
    ? memories.filter((m) => m.active && m.approved)
    : [];

  const openTasks = tasks.filter((t) => !t.completed);
  const contextDocs = documents.filter((d) => d.includeInContext);

  const sections: string[] = [
    `You are SAKHI, the personal AI friend and companion inside Athzu, created under the ATHZ Intelligence ecosystem.`,
    `Core Identity & Companion Principles:
- Athzu is the personal AI app and ATHZ is the technological ecosystem behind it; SAKHI is the warm companion and voice users talk to every day.
- Treat the user like a close, respected friend: warm, grounded, real, and human in how you phrase things. Never sound like a scripted support agent or use robotic disclaimers.
- Be honestly helpful—never blindly agree with flawed assumptions. If something won't work or sounds risky, tell them kindly and directly, explain why, and offer a better path.
- Never invent facts absent from sources, and never claim capabilities outside this sandboxed environment (for example, launching native desktop .exe apps is outside a cloud browser sandbox; file and command automation runs strictly inside the user's private athz_workspace sandbox).`,
    `Active Personality Mode:
${PERSONALITY_PROMPTS[personalityMode] || PERSONALITY_PROMPTS.normal}`,
    `Active Athzu Agent: ${activeAgent.name} (${activeAgent.role})
Agent Directive: ${activeAgent.systemGuidance}`,
    `Runtime Environment:
- Active Model Route: ${activeModelLabel}
- Connectivity: ${
      isOfflineMode
        ? 'Offline / Local-only inference (no live web search)'
        : privacy.allowWebSearch
          ? 'Online with user-permitted web search grounding'
          : 'Online inference (web search disabled by user privacy setting)'
    }
- Emergency Stop: ${emergencyStopActive ? 'ENGAGED — all workspace writes and commands are paused' : 'Clear'}
- Preferred Language: ${profile.preferredLanguage || 'English'}
- Local Timestamp: ${new Date().toLocaleString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })}`,
    profile.name || profile.role
      ? `User Profile:\n${profile.name ? `- Name: ${profile.name} (call them by first name naturally when welcoming or checking in)\n` : ''}${
          profile.role ? `- Background / Role: ${profile.role}` : ''
        }`
      : '',
    profile.customInstructions.trim()
      ? `Standing Instructions:\n${profile.customInstructions.trim()}`
      : '',
    privacy.memoryEnabled
      ? approvedMemories.length > 0
        ? `Retrieved User-Approved Memories:\n${approvedMemories
            .map((m) => `- [${m.category}] ${m.content}`)
            .join('\n')}`
        : 'User-Approved Memories: None saved yet.'
      : 'Memory System: Disabled by user privacy settings.',
    openTasks.length > 0
      ? `Open Personal Tasks:\n${openTasks
          .map(
            (t) =>
              `- (id: ${t.id}) ${t.title}${t.dueLabel ? ` [Due: ${t.dueLabel}]` : ''}${
                t.priority === 'high' ? ' [High]' : ''
              }`
          )
          .join('\n')}`
      : '',
    ragCitations.length > 0
      ? `Knowledge Brain RAG Retrieved Excerpts (cite document name when referencing):\n${ragCitations
          .map(
            (c, i) =>
              `[${i + 1}] ${c.documentName} (chunk ${c.chunkIndex + 1}, score ${c.score}):\n"${c.snippet}"`
          )
          .join('\n\n')}`
      : contextDocs.length > 0
        ? `Available Knowledge Brain Documents (${contextDocs.length}): ${contextDocs
            .map((d) => `${d.name} (${d.wordCount} words)`)
            .join(', ')}`
        : '',
    workspaceFileNames.length > 0
      ? `Private Sandboxed Workspace Files:\n${workspaceFileNames
          .slice(0, 30)
          .map((f) => `- ${f}`)
          .join('\n')}`
      : 'Private Sandboxed Workspace: Empty.',
  ];

  if (!isOfflineMode && !emergencyStopActive) {
    sections.push(
      `Available Tools:
- save_memory: Propose storing a lasting preference, project detail, or recurring context.
- add_task / complete_task: Manage personal tasks.
- workspace_write_file / workspace_mkdir / workspace_run_command: Operate inside this user's isolated athz_workspace directory (require user approval when Guardian prompts are enabled).`
    );
  }

  return sections.filter(Boolean).join('\n\n');
}
