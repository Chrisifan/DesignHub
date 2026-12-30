/** @jsxImportSource solid-js */
import { createEffect, onCleanup, onMount } from "solid-js";
import { createThinkingOrbsRuntime } from "./motion-runtime";
import type { ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

export function ThinkingOrbs(props: { options?: ThinkingOrbsOptions }) {
  let host: HTMLSpanElement | undefined;
  const runtime = createThinkingOrbsRuntime();

  createEffect(() => runtime.update({ ...props.options }));
  onMount(() => {
    runtime.update({ ...props.options });
    if (host) runtime.mount(host);
  });
  onCleanup(() => runtime.destroy());

  return <span ref={(element) => { host = element; }} style={{ display: "contents" }} />;
}
