<script setup lang="ts">
/**
 * Slim top bar with an animated hamburger that toggles the sidebar (the layout owns
 * the state and decides desktop-collapse vs mobile-drawer). The three bars morph
 * into an X when the sidebar is open.
 */
defineProps<{ open: boolean }>()
defineEmits<{ toggleSidebar: [] }>()

const route = useRoute()
const title = computed(() => {
  if (route.path.startsWith('/validate')) return 'Validated sessions'
  if (route.path.startsWith('/platforms')) return 'Platforms'
  return 'Upload'
})
</script>

<template>
  <header
    class="sticky top-0 z-40 flex h-[68px] items-center gap-3 border-b border-line bg-cream/85 px-4 backdrop-blur-[12px] sm:px-6"
  >
    <button
      type="button"
      class="grid size-9 shrink-0 place-items-center rounded-field text-forest transition-colors hover:bg-sand"
      :aria-label="open ? 'Collapse sidebar' : 'Open sidebar'"
      :aria-expanded="open"
      @click="$emit('toggleSidebar')"
    >
      <span class="relative block h-3.5 w-5" aria-hidden="true">
        <span
          class="absolute left-0 h-0.5 w-5 rounded-full bg-current transition-all duration-300 ease-out"
          :class="open ? 'top-1.5 rotate-45' : 'top-0'"
        />
        <span
          class="absolute top-1.5 left-0 h-0.5 w-5 rounded-full bg-current transition-all duration-200 ease-out"
          :class="open ? 'opacity-0' : 'opacity-100'"
        />
        <span
          class="absolute left-0 h-0.5 w-5 rounded-full bg-current transition-all duration-300 ease-out"
          :class="open ? 'top-1.5 -rotate-45' : 'top-3'"
        />
      </span>
    </button>

    <p class="font-display text-[16px] font-bold tracking-[-0.01em] text-forest">{{ title }}</p>

    <span
      class="ml-auto hidden items-center gap-2 rounded-full border border-line-warm bg-panel px-3 py-1.5 text-[12px] font-semibold text-body sm:flex"
    >
      <IconShieldCheck :size="13" class="text-green" aria-hidden="true" />
      validation-first
    </span>
  </header>
</template>
