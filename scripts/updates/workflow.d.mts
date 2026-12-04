import type { UpdateConfig } from './config.mjs';
import type { PrepareUpdateOptions } from '../prepare-update-artifacts.mjs';
export const buildUpdateRelease: (options: {
  root: string; config: UpdateConfig; version: string; notes?: string; env?: Record<string, string | undefined>;
  runBuild: (env: Record<string, string | undefined>, config: UpdateConfig) => Promise<unknown>;
  verifyIdentity: (identity: string) => Promise<void>;
  prepare?: (options: PrepareUpdateOptions) => Promise<string>;
}) => Promise<{ version: string; installers: string; release: string; feed: string }>;
export const nextPatchVersion: (version: string) => string;
export const suggestedVersion: (root: string, config: UpdateConfig) => Promise<string>;
