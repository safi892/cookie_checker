<script setup lang="ts">
/**
 * One placeholder block. Size and radius come from the caller's classes so a
 * skeleton can mirror the exact box it stands in for:
 *
 *   <UiSkeleton class="h-[300px] rounded-card" />
 *   <UiSkeleton class="h-4 w-2/3 rounded-full" />
 *
 * The shimmer is a highlight band sweeping across a sand-tinted base — the same
 * warm family as the rest of the page, so a loading screen still looks like the
 * site rather than a grey wireframe. `prefers-reduced-motion` flattens it to a
 * static block (main.css), which stays perfectly readable as a placeholder.
 *
 * Always decorative: the *container* announces loading state via
 * `role="status"`/`aria-busy`, so individual blocks are hidden from assistive tech.
 * See UiSkeletonSection.
 */
</script>

<template>
  <span class="relative isolate block overflow-hidden bg-line/70" aria-hidden="true">
    <span
      class="absolute inset-0 -translate-x-full animate-[cc-shimmer_1.6s_ease-in-out_infinite] bg-linear-to-r from-transparent via-cream/80 to-transparent dark:via-forest/15"
    />
  </span>
</template>
