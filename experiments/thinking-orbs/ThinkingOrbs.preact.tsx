/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import { createThinkingOrbsRuntime } from "./motion-runtime";
import type { ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

export function ThinkingOrbs({ options }: { options?: ThinkingOrbsOptions }) {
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
