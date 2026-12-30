import { mountThinkingOrbs } from "./ThinkingOrbsEngine.js";
import type { ThinkingOrbsInstance, ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

const optionKeys = [
  "height",
  "reducedMotion",
  "variant",
  "mode",
  "size",
  "status",
  "onModeChange",
  "onSizeChange",
  "onStatusChange",
] as const satisfies readonly (keyof ThinkingOrbsOptions)[];

export interface ThinkingOrbsRuntime {
  mount(host: HTMLElement): void;
  update(options?: ThinkingOrbsOptions): void;
  destroy(): void;
}

export function createThinkingOrbsRuntime(): ThinkingOrbsRuntime {
  let instance: ThinkingOrbsInstance | undefined;
  let previous: ThinkingOrbsOptions = {};

  return {
    mount(host) {
      instance?.destroy();
      instance = mountThinkingOrbs(host, previous);
    },
    update(options = {}) {
      const patch: ThinkingOrbsOptions = {};
      let changed = false;

      for (const key of optionKeys) {
        if (!Object.is(previous[key], options[key])) {
          Object.assign(patch, { [key]: options[key] });
          changed = true;
        }
      }

      previous = { ...options };
      if (changed) instance?.update(patch);
    },
    destroy() {
      instance?.destroy();
      instance = undefined;
    },
  };
}
