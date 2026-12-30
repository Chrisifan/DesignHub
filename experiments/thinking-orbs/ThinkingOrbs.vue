<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { createThinkingOrbsRuntime } from "./motion-runtime";
import type { ThinkingOrbsOptions } from "./ThinkingOrbsEngine.js";

const props = defineProps<{ options?: ThinkingOrbsOptions }>();
const host = ref<HTMLSpanElement | null>(null);
const runtime = createThinkingOrbsRuntime();

watch(() => ({ ...props.options }), (options) => runtime.update(options), { immediate: true });
onMounted(() => {
  if (host.value) runtime.mount(host.value);
});
onUnmounted(() => runtime.destroy());
</script>

<template>
  <span ref="host" style="display: contents"></span>
</template>
