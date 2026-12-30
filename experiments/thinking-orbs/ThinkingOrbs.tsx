import { useEffect, useRef, useState } from "react";
import { createThinkingOrbsRuntime } from "./motion-runtime";
import { mountThinkingOrbCanvas } from "./ThinkingOrbsEngine.js";
import type { ThinkingOrbCanvasInstance, ThinkingOrbMode, ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

export type { ThinkingOrbMode, ThinkingOrbStatus, ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

export interface ThinkingOrbsProps {
  options?: ThinkingOrbsOptions;
}

export function ThinkingOrbs({ options }: ThinkingOrbsProps) {
  const host = useRef<HTMLSpanElement>(null);
  const [runtime] = useState(createThinkingOrbsRuntime);

  useEffect(() => {
    runtime.update(options);
  }, [options, runtime]);

  useEffect(() => {
    if (host.current) runtime.mount(host.current);
    return () => runtime.destroy();
  }, [runtime]);

  return <span ref={host} style={{ display: "contents" }} />;
}

export const ThinkingOrbCanvas = ({ mode, className }: { mode: ThinkingOrbMode; className: string }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const animation = useRef<ThinkingOrbCanvasInstance>(null);

  useEffect(() => {
    if (!canvas.current) return;
    const instance = mountThinkingOrbCanvas(canvas.current);
    canvas.current.toggleAttribute("data-orb-fallback", !instance.supported);
    animation.current = instance;
    return () => {
      instance.destroy();
      animation.current = null;
    };
  }, []);

  useEffect(() => {
    animation.current?.update({ mode });
  }, [mode]);

  return <canvas ref={canvas} className={className} data-orb-mode={mode} aria-hidden="true" />;
};
