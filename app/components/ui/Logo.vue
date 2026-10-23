<script setup lang="ts">
/**
 * Product mark on the rail: the lock emblem and a signage wordmark. The rail is dark
 * in both themes, so the lockup is inked in rail tokens rather than theme tokens.
 */
withDefaults(defineProps<{ size?: number; iconOnly?: boolean }>(), {
  size: 34,
  iconOnly: false,
})
</script>

<template>
  <span class="flex items-center gap-2.5 select-none">
    <img
      src="/logo.png"
      alt="CookieCheck Logo"
      class="shrink-0 object-cover ring-1 ring-rail-quiet/30"
      :style="{ width: `${size}px`, height: `${size}px`, borderRadius: 'var(--radius-field)' }"
      draggable="false"
    >
    <span v-if="!iconOnly" class="leading-none">
      <span class="sign-title block text-[19px] tracking-[0.01em] text-rail-ink">CookieCheck</span>
      <span class="sign-label mt-1 block text-rail-quiet">Session validator</span>
    </span>
  </span>
</template>
