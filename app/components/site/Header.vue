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

const { isLicensed, displayToken, remainingFormatted, showLicenseModal } = useLicense()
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

    <!-- License Token Option & Status (Available on all platforms) -->
    <button
      type="button"
      class="ml-auto inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-all cursor-pointer shadow-xs"
      :class="isLicensed ? 'border-green/40 bg-panel text-forest hover:bg-sand' : 'border-gold/40 bg-gold/10 text-gold hover:bg-gold/20'"
      title="Click to view or change license token"
      @click="showLicenseModal = true"
    >
      <span class="size-2 rounded-full" :class="isLicensed ? 'bg-green' : 'bg-gold animate-pulse'" />
      <span class="font-mono text-xs">{{ isLicensed ? displayToken : 'Enter Token' }}</span>
      <span v-if="isLicensed && remainingFormatted" class="hidden text-[11px] text-muted sm:inline">
        ({{ remainingFormatted }})
      </span>
      <IconKey :size="12" class="text-muted" />
    </button>
  </header>
</template>
