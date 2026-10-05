<script setup lang="ts">
/**
 * Product mark: professional cyber-security shield cookie emblem + wordmark.
 */
withDefaults(defineProps<{ size?: number; iconOnly?: boolean }>(), {
  size: 36,
  iconOnly: false,
})
</script>

<template>
  <span class="flex items-center gap-2.5 select-none">
    <img
      src="/logo.png"
      alt="CookieCheck Logo"
      class="shrink-0 rounded-[10px] shadow-xs object-cover ring-1 ring-forest/15 dark:ring-green/25"
      :style="{ width: `${size}px`, height: `${size}px` }"
      draggable="false"
    >
    <span v-if="!iconOnly" class="leading-none">
      <span class="block font-display text-[19px] font-extrabold tracking-[-0.03em] text-forest">
        CookieCheck
      </span>
      <span class="mt-0.5 block text-[10px] font-bold tracking-[0.14em] text-muted uppercase">
        Session Validator
      </span>
    </span>
  </span>
</template>
