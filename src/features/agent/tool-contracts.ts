import { imageTools } from '../image-tools/target';
import { isAgentIdentifier, isAgentParams } from './run-model';

export const AGENT_TOOL_ALLOWLIST = [
  'read-project', 'read-canvas', 'generate-image', 'edit-image', ...imageTools, 'inspect-image', 'export-image',
  'remember-requirement', 'discuss', 'search-web', 'read-web',
] as const;

export type AgentTool = (typeof AGENT_TOOL_ALLOWLIST)[number];

export type AgentToolRequest = {
  tool: string;
  target: Record<string, unknown>;
  params: unknown;
};
export type AgentToolValidation =
  | { ok: true }
  | { ok: false; reason: 'TOOL_NOT_ALLOWED' | 'TARGET_REQUIRED' | 'INVALID_TARGET' | 'PARAMS_REQUIRED' | 'UNSAFE_PARAMS' };

export const isAllowedAgentTool = (tool: string): tool is AgentTool =>
  (AGENT_TOOL_ALLOWLIST as readonly string[]).includes(tool);

export const validateAgentToolRequest = (request: AgentToolRequest): AgentToolValidation => {
  if (!isAllowedAgentTool(request.tool)) return { ok: false, reason: 'TOOL_NOT_ALLOWED' };
  if (!request.target || typeof request.target !== 'object' || Array.isArray(request.target) || !isAgentIdentifier(request.target.projectId)) {
    return { ok: false, reason: 'TARGET_REQUIRED' };
  }
  if (Object.values(request.target).some((value) => value !== undefined && !isAgentIdentifier(value))) {
    return { ok: false, reason: 'INVALID_TARGET' };
  }
  if (!request.params || typeof request.params !== 'object' || Array.isArray(request.params)) {
    return { ok: false, reason: 'PARAMS_REQUIRED' };
  }
  if (!isAgentParams(request.params)) return { ok: false, reason: 'UNSAFE_PARAMS' };
  return { ok: true };
};
