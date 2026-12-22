export type PrepareUpdateOptions = {
  input: string; output: string; platform: string; arch: string; version: string; baseUrl: string; notes?: string;
  channel?: 'stable' | 'test'; updateOnly?: boolean; macIdentity?: string;
  verifySignatures?: (options: { platform: string; arch: string; packagePath: string; setupPath?: string; channel: string; appName: string; macIdentity?: string }) => Promise<void>;
};
export const prepareUpdateArtifacts: (options: PrepareUpdateOptions) => Promise<string>;
