import type { AgentRun, AgentBudgetLimits } from '../features/agent/run-model';
import type { ProjectMemoryEntry, ProjectMemoryScope } from '../features/agent/project-memory';
import type { EvidenceSource } from '../features/agent/evidence';

export type AgentContextSettings = { maxInputTokens: number; modelContextTokens: number; reservedOutputTokens: number };
export const defaultAgentContext: AgentContextSettings = { maxInputTokens: 16000, modelContextTokens: 20096, reservedOutputTokens: 4096 };
export type AgentSettings = { context?: AgentContextSettings; enabled: boolean; toolMode: 'native' | 'structured'; search: { enabled: boolean; baseUrl: string } };
export const defaultAgentSettings: AgentSettings = { enabled: true, toolMode: 'structured', search: { enabled: false, baseUrl: 'https://api.tavily.com' } };
export type AgentMessageInput = ProjectMemoryScope & { message: string; assetIds?: string[]; runId?: string; preferences?: { imageCount?: number; generationRatio?: string } };
export type AgentRunControl = ProjectMemoryScope & { runId: string; action: 'pause' | 'resume' | 'stop' | 'approve' | 'reject' | 'goal' | 'budget' | 'input' | 'accept'; approvalId?: string; goal?: string; budget?: Partial<AgentBudgetLimits>; stepId?: string; params?: Record<string, unknown> };
export type AgentMemoryControl = ProjectMemoryScope & { action: 'confirm' | 'delete' | 'update'; id: string; text?: string; status?: 'active' | 'inactive' };
export type AgentExportDirectory = { id: string; label: string };
export type AgentDesktopApi = {
  onAgentRunChanged?: (listener: (run: AgentRun) => void) => () => void;
  listAgentRuns?: (input: ProjectMemoryScope) => Promise<AgentRun[] | null>;
  submitAgentRun?: (input: ProjectMemoryScope & { goal: string }) => Promise<AgentRun | null>;
  sendAgentMessage?: (input: AgentMessageInput) => Promise<AgentRun | null>;
  controlAgentRun?: (input: AgentRunControl) => Promise<AgentRun | null>;
  listAgentMemory?: (input: ProjectMemoryScope) => Promise<ProjectMemoryEntry[] | null>;
  updateAgentMemory?: (input: AgentMemoryControl) => Promise<ProjectMemoryEntry[] | null>;
  listAgentEvidence?: (input: ProjectMemoryScope & { runId: string }) => Promise<EvidenceSource[] | null>;
  openAgentEvidence?: (input: ProjectMemoryScope & { runId: string; evidenceId: string }) => Promise<boolean>;
  loadAgentSettings?: () => Promise<AgentSettings | null>;
  saveAgentSettings?: (input: AgentSettings) => Promise<boolean>;
  chooseAgentExportDirectory?: (input: ProjectMemoryScope) => Promise<AgentExportDirectory | null>;
};
