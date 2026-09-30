<script setup lang="ts">
/**
 * Product mark: a cookie glyph in a rounded green tile plus the wordmark. Pure
 * markup so it scales crisply and needs no asset request.
 */
withDefaults(defineProps<{ size?: number }>(), { size: 34 })
</script>

<template>
  <span class="flex items-center gap-2.5">
    <span
      class="grid shrink-0 place-items-center rounded-[10px] bg-linear-[135deg,var(--color-forest),var(--color-green)] text-cream"
      :style="{ width: `${size}px`, height: `${size}px` }"
      aria-hidden="true"
    >
      <IconCookie :size="Math.round(size * 0.56)" :stroke-width="2.1" />
    </span>
    <span class="leading-none">
      <span class="block font-display text-[19px] font-extrabold tracking-[-0.03em] text-forest">
        CookieCheck
      </span>
      <span class="mt-0.5 block text-[10px] font-bold tracking-[0.14em] text-muted uppercase">
        Session Validator
      </span>
    </span>
  </span>
</template>
