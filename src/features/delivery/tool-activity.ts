import { isAgentIdentifier } from '../agent/run-model';
import type { ExportFormat } from './export-policy';

export type ToolActivity = {
  id: string;
  projectId: string;
  designId: string;
  title: string;
  tool: 'export-image' | 'export-psd' | 'copy-image';
  format?: ExportFormat;
  state: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
  createdAt: string;
  updatedAt: string;
  path?: string;
  error?: string;
};

export const isToolActivity = (value: unknown): value is ToolActivity => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return [entry.id, entry.projectId, entry.designId].every(isAgentIdentifier)
    && typeof entry.title === 'string' && entry.title.length <= 2000
    && ['export-image', 'export-psd', 'copy-image'].includes(String(entry.tool))
    && ['running', 'completed', 'failed', 'cancelled', 'interrupted'].includes(String(entry.state))
    && [entry.createdAt, entry.updatedAt].every((date) => typeof date === 'string' && Number.isFinite(Date.parse(date)))
    && (entry.format === undefined || ['png', 'jpeg', 'webp', 'pdf', 'psd'].includes(String(entry.format)))
    && (entry.path === undefined || typeof entry.path === 'string' && entry.path.length <= 4096 && !/[\u0000-\u001f]/u.test(entry.path))
    && (entry.error === undefined || typeof entry.error === 'string' && entry.error.length <= 1000);
};
