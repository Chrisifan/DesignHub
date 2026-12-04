export const startUpdateServer: (options: { root: string; port?: number; prefix?: string; host?: string }) => Promise<{ url: string; close: () => Promise<void> }>;
