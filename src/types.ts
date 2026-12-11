export type ThinkingDepth = 'low' | 'medium' | 'high';
export type PersonalityMode =
  | 'normal'
  | 'professional'
  | 'developer'
  | 'research'
  | 'casual'
  | 'voice_assistant';

export type RoutingMode = 'auto' | 'local' | 'cloud';
export type InterfaceMode = 'desktop' | 'hud';
export type FrontPageStyle = 'horizon' | 'core';

export type AgentId = 'auto' | 'qurio' | 'developer';

export type WorkspaceView =
  | 'chat'
  | 'memory'
  | 'knowledge'
  | 'tasks'
  | 'developer'
  | 'monitor'
  | 'voice'
  | 'settings'
  | 'profile'
  | 'author';

export type MemoryCategory =
  | 'preferences'
  | 'projects'
  | 'conversations'
  | 'user_info'
  | 'ongoing_tasks'
  | 'frequent_commands'
  | 'dev_history';

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  active: boolean;
  approved: boolean;
  embedding?: number[];
  createdAt: number;
  updatedAt: number;
}

export interface TaskItem {
  id: string;
  title: string;
  dueLabel?: string;
  priority: 'normal' | 'high';
  completed: boolean;
  createdAt: number;
}

export type AutonomousTaskStatus =
  | 'planning'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AutonomousStep {
  id: string;
  title: string;
  agent: AgentId;
  requiresApproval: boolean;
  status: 'pending' | 'awaiting_approval' | 'running' | 'completed' | 'failed' | 'skipped';
  actionType?: 'research_report' | 'scaffold_project' | 'organize_files' | 'run_command' | 'write_file' | 'analyze';
  actionParams?: Record<string, string>;
  output?: string;
}

export interface AutonomousTask {
  id: string;
  goal: string;
  agent: AgentId;
  status: AutonomousTaskStatus;
  steps: AutonomousStep[];
  summary?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  documentName: string;
  chunkIndex: number;
  text: string;
  embedding?: number[];
}

export interface DocumentRecord {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  wordCount: number;
  chunkCount: number;
  indexedWithEmbeddings: boolean;
  summary: string;
  extractedText: string;
  includeInContext: boolean;
  createdAt: number;
}

export interface RagCitation {
  documentId: string;
  documentName: string;
  chunkIndex: number;
  score: number;
  snippet: string;
}

export interface UserProfile {
  name: string;
  role: string;
  preferredLanguage: string;
  personalityMode: PersonalityMode;
  customInstructions: string;
  frontPageStyle?: FrontPageStyle;
}

export interface PrivacySettings {
  memoryEnabled: boolean;
  allowWebSearch: boolean;
  allowLocalModelRouting: boolean;
  askBeforeSensitiveTools: boolean;
  askBeforeWorkspaceCommands: boolean;
  storeHistoryLocally: boolean;
  ollamaUrl: string;
  routingMode: RoutingMode;
  preferredModelId: string;
}

export interface VoiceSettings {
  sttEnabled: boolean;
  ttsEnabled: boolean;
  autoSpeak: boolean;
  wakeWordEnabled: boolean;
  wakePhrase: string;
  voiceName: string;
  rate: number;
  pitch: number;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  data: string; // base64 for image/pdf or extracted text
  isText?: boolean;
  previewUrl?: string;
  wordCount?: number;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ToolAction {
  id: string;
  type:
    | 'save_memory'
    | 'add_task'
    | 'complete_task'
    | 'workspace_write_file'
    | 'workspace_mkdir'
    | 'workspace_run_command'
    | 'workspace_delete';
  summary: string;
  requiresApproval?: boolean;
  approved?: boolean;
  dismissed?: boolean;
  executionResult?: string;
  payload: {
    content?: string;
    category?: MemoryCategory;
    title?: string;
    dueLabel?: string;
    priority?: TaskItem['priority'];
    taskIdOrTitle?: string;
    path?: string;
    command?: string;
  };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: ChatAttachment[];
  sources?: GroundingSource[];
  citations?: RagCitation[];
  actions?: ToolAction[];
  agentUsed?: AgentId;
  modelUsed?: string;
  createdAt: number;
  error?: string;
}

export interface Conversation {
  id: string;
  title: string;
  pinned: boolean;
  modelId: string;
  personalityMode: PersonalityMode;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ModelOption {
  id: string;
  label: string;
  provider: 'ollama' | 'gemini';
  available: boolean;
  detail?: string;
}

export interface SystemStatus {
  online: boolean;
  ollamaReachable: boolean;
  ollamaUrl: string;
  ollamaError?: string;
  cloudConfigured: boolean;
  emergencyStopActive: boolean;
  models: ModelOption[];
}

export interface SystemTelemetry {
  timestamp: number;
  hostname: string;
  platform: string;
  cpuModel: string;
  cpuCores: number;
  cpuUsagePercent: number;
  loadAvg1m: number;
  totalMemoryBytes: number;
  usedMemoryBytes: number;
  memoryUsagePercent: number;
  diskTotalBytes: number | null;
  diskUsedBytes: number | null;
  diskUsagePercent: number | null;
  uptimeSeconds: number;
  temperatureNote: string;
  networkOnline: boolean;
  ollamaReachable: boolean;
}

export interface GuardianAuditEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  decision: 'allowed' | 'approved_by_user' | 'blocked' | 'denied_by_user' | 'emergency_stop';
  detail?: string;
  createdAt: number;
}

export interface WorkspaceFileEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  sizeBytes: number;
  modifiedAt: number;
}

export interface MakerUserRecord {
  uid: string;
  email: string;
  name: string;
  picture?: string;
  firstSeenAt?: number;
  lastSeenAt?: number;
  createdAt?: number;
  updatedAt?: number;
  requestCount: number;
  conversationCount: number;
  memoryCount: number;
  taskCount: number;
  documentCount: number;
  removed?: boolean;
}

export interface GlobalBroadcast {
  message: string;
  active: boolean;
  updatedBy?: string;
  updatedAt: number;
  expiresAt?: number;
}
