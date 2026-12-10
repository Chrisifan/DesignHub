import type { DesignScene } from '../../features/canvas/scene';
import type { ExportFormat } from '../../features/delivery/export-policy';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { isTrustedProjectLibraryRequest } from './workspace';
import { isScene } from '../../features/canvas/scene';
import type { PsdExportResult, PsdExportScope } from '../../features/delivery/psd-export';
import { isAgentIdentifier } from '../../features/agent/run-model';

export const exportProjectDesignChannel = 'project:design-export';
export const psdExportProgressChannel = 'project:psd-export-progress';
export const psdExportCancelChannel = 'project:psd-export-cancel';
export const psdExportListChannel = 'project:psd-export-list';
export const psdExportDismissChannel = 'project:psd-export-dismiss';

type ExportSender = { mainFrame: { url: string }; getURL: () => string };
type ExportRequest = { sender: ExportSender; senderFrame: { url: string } | null };
type ExportWindow = { webContents: ExportSender };
export type ExportBridgeInput = { libraryId: string; projectId: string; designId: string; format: ExportFormat; scene: DesignScene; requestId?: string; background?: string; archiveCopy?: boolean; chooseDirectory?: boolean };
export type ExportBridgeResult = PsdExportResult;

const isFormat = (value: unknown): value is ExportFormat => value === 'png' || value === 'jpeg' || value === 'webp' || value === 'pdf' || value === 'psd';
export const isPsdExportScope = (value: unknown): value is PsdExportScope => {
  if (!value || typeof value !== 'object') return false;
  const scope = value as Record<string, unknown>;
  return [scope.libraryId, scope.projectId, scope.requestId].every((entry) => typeof entry === 'string' && entry.trim().length > 0 && entry.length <= 200);
};
const isInput = (value: unknown): value is ExportBridgeInput => {
  if (!value || typeof value !== 'object') return false;
  const input = value as Record<string, unknown>;
  return [input.libraryId, input.projectId, input.designId].every((item) => typeof item === 'string' && item.trim().length > 0)
    && (input.requestId === undefined || isAgentIdentifier(input.requestId))
    && (input.chooseDirectory === undefined || typeof input.chooseDirectory === 'boolean')
    && isFormat(input.format) && Boolean(input.scene && typeof input.scene === 'object')
    && (input.format !== 'psd' || isScene(input.scene) && isPsdExportScope(input));
};

export const exportProjectDesignHandler = (
  window: ExportWindow,
  trustedUrl: string,
  getLibrary: () => ProjectLibraryHandle | null,
  exportScene: (workspace: ProjectLibraryHandle, input: ExportBridgeInput) => Promise<ExportBridgeResult | null>,
) => async (event: ExportRequest, input: unknown): Promise<ExportBridgeResult | null> => {
  if (!isTrustedProjectLibraryRequest(event, window, trustedUrl) || !isInput(input)) return null;
  const workspace = getLibrary();
  if (!workspace || workspace.library.libraryId !== input.libraryId) return null;
  return exportScene(workspace, input);
};
