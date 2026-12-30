<script lang="ts">
  import { onMount } from "svelte";
  import { createThinkingOrbsRuntime } from "./motion-runtime";
  import type { ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

  let { options }: { options?: ThinkingOrbsOptions } = $props();
  let host: HTMLSpanElement;
  const runtime = createThinkingOrbsRuntime();

  $effect(() => {
    runtime.update({ ...options });
  });

  onMount(() => {
    runtime.update({ ...options });
    runtime.mount(host);
    return () => runtime.destroy();
  });
</script>

<span bind:this={host} style="display: contents"></span>
