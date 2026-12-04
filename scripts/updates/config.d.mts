export type UpdateConfig = { schemaVersion: number; channel: 'stable' | 'test'; platform: 'darwin' | 'win32'; arch: string; baseUrl: string; port: number; macIdentity: string };
export const normalizeUpdateConfig: (value: Record<string, unknown>, platform?: string) => UpdateConfig;
export const buildEnvironment: (config: UpdateConfig, version: string, inherited?: Record<string, string | undefined>) => Record<string, string | undefined>;
export const saveUpdateConfig: (root: string, value: Record<string, unknown>) => Promise<void>;
export const loadUpdateConfig: (root: string, platform?: string) => Promise<UpdateConfig>;
export const checkUpdatePrerequisites: (config: UpdateConfig, env?: Record<string, string | undefined>) => string[];
export const isVersion: (value: unknown) => boolean;
