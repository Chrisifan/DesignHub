export type ThinkingOrbMode =
  | "search"
  | "reason"
  | "listen"
  | "read"
  | "write"
  | "analyze"
  | "generate"
  | "sync"
  | "wait";

export type ThinkingOrbStatus = "idle" | "running" | "success" | "error" | "interrupted";

export interface ThinkingOrbsOptions {
  /** Pixel height of the demo stage, including the status caption. Minimum 96. */
  height?: number;
  /** Overrides the operating system motion preference when supplied. */
  reducedMotion?: boolean;
  /** Show the full controls by default, or render an inline indicator. */
  variant?: "demo" | "orb";
  mode?: ThinkingOrbMode;
  /** Canvas diameter in CSS pixels, clamped to 16–360 and available space. */
  size?: number;
  status?: ThinkingOrbStatus;
  onModeChange?: (mode: ThinkingOrbMode) => void;
  onSizeChange?: (size: number) => void;
  onStatusChange?: (status: ThinkingOrbStatus) => void;
}

export interface ThinkingOrbsInstance {
  /** Apply a partial update. Omitted properties keep their current values. */
  update(patch?: ThinkingOrbsOptions): void;
  destroy(): void;
}

export type ThinkingOrbCanvasOptions = Pick<ThinkingOrbsOptions, "mode" | "status" | "reducedMotion">;

export interface ThinkingOrbCanvasInstance {
  readonly supported: boolean;
  update(patch?: ThinkingOrbCanvasOptions): void;
  destroy(): void;
}

export function mountThinkingOrbCanvas(canvas: HTMLCanvasElement, options?: ThinkingOrbCanvasOptions): ThinkingOrbCanvasInstance;
export function mountThinkingOrbs(host: HTMLElement, options?: ThinkingOrbsOptions): ThinkingOrbsInstance;
