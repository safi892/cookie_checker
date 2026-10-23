<script setup lang="ts">
/**
 * The hall's information strip: a signage rule across the top, the current
 * destination in the signage voice, the live departures band, the licence cell and
 * the theme toggle. Opaque, not frosted — the strip is part of the building.
 */
defineProps<{ open: boolean }>()
defineEmits<{ toggleSidebar: [] }>()

const route = useRoute()
const title = computed(() => {
  if (route.path.startsWith('/validate')) {
    return route.query.tab === 'history' ? 'Validation History' : 'Current Validation'
  }
  if (route.path.startsWith('/platforms')) return 'Platforms'
  return 'Upload'
})

const { isLicensed, displayToken, remainingFormatted, showLicenseModal } = useLicense()
const { isDark, toggleTheme } = useTheme()
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-line bg-cream">
    <div class="sign-rule" aria-hidden="true" />

    <div class="flex h-[64px] items-center gap-3 px-4 sm:px-6">
      <button
        type="button"
        class="grid size-9 shrink-0 cursor-pointer place-items-center rounded-field border border-line bg-panel text-forest transition-colors hover:border-muted"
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

      <p class="sign-title truncate text-[18px] tracking-[0.02em] text-forest">{{ title }}</p>

      <div class="ml-auto flex min-w-0 items-center gap-3">
        <BoardBand compact class="hidden xl:flex" />

        <!-- Licence cell: the token, its state lamp, and the days left. -->
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-2 rounded-field border px-2.5 py-1.5 text-[12px] font-semibold transition-colors"
          :class="isLicensed ? 'border-line bg-panel text-forest hover:border-muted' : 'border-sign/50 bg-panel text-green'"
          title="Click to view or change license token"
          @click="showLicenseModal = true"
        >
          <span class="lamp size-2" :class="isLicensed ? 'lamp-ok' : 'lamp-warn'" />
          <span class="sign-digits text-[11px]">{{ isLicensed ? displayToken : 'Enter token' }}</span>
          <span v-if="isLicensed && remainingFormatted" class="hidden text-[11px] text-muted sm:inline">
            {{ remainingFormatted }}
          </span>
          <IconKey :size="12" class="text-muted" />
        </button>

        <!-- Theme toggle, last so it lands in the top-right corner. -->
        <button
          type="button"
          class="theme-toggle grid size-9 shrink-0 cursor-pointer place-items-center rounded-field border border-line bg-panel text-muted transition-colors hover:border-muted hover:text-forest"
          :aria-label="isDark ? 'Switch to light theme' : 'Switch to dark theme'"
          :title="isDark ? 'Switch to light theme' : 'Switch to dark theme'"
          @click="toggleTheme"
        >
          <!-- Day and night change like a value on the board: the glyph flips over. -->
          <Transition name="glyph" mode="out-in">
            <IconSun v-if="isDark" key="sun" :size="16" aria-hidden="true" class="toggle-glyph" />
            <IconMoon v-else key="moon" :size="16" aria-hidden="true" class="toggle-glyph" />
          </Transition>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.theme-toggle {
  perspective: 320px;
}

.toggle-glyph {
  display: block;
  transform-origin: 50% 0%;
}

.glyph-enter-active {
  animation: cc-flap-flip 300ms var(--ease-flap);
}
</style>
