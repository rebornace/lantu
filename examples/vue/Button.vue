<script setup lang="ts">
withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false });
</script>

<template>
  <button type="button" class="lantu-button" :disabled="disabled">
    <slot />
  </button>
</template>

<style scoped>
/* Default numbered variables from lantu-tokens.css; replace with alias names when configured. */
.lantu-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-1, 8px);
  background: var(--color-1, #2878ff);
  color: var(--color-2, #ffffff);
  box-shadow: var(--shadow-1, 0 4px 12px rgba(0, 0, 0, 0.12));
  font-family: var(--font-family-1, sans-serif);
  font-size: var(--font-size-1, 14px);
  font-weight: var(--font-weight-1, 500);
  line-height: var(--line-height-1, 20px);
  cursor: pointer;
}

.lantu-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
