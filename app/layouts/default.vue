<script setup lang="ts">
/**
 * App shell. The hamburger in the header toggles the sidebar in both directions:
 * on desktop it collapses/expands the fixed sidebar; on mobile it opens/closes a
 * slide-over drawer. One button, breakpoint-aware, driven by `useMediaQuery`.
 */
const desktopOpen = ref(true) // desktop sidebar shown by default
const drawerOpen = ref(false) // mobile drawer closed by default
const isDesktop = useMediaQuery('(min-width: 768px)')

// Which panel the hamburger currently reflects (for the open/closed animation).
const panelOpen = computed(() => (isDesktop.value ? desktopOpen.value : drawerOpen.value))

function toggleSidebar() {
  if (isDesktop.value) desktopOpen.value = !desktopOpen.value
  else drawerOpen.value = !drawerOpen.value
}

const route = useRoute()
watch(() => route.path, () => (drawerOpen.value = false))
</script>

<template>
  <div class="min-h-screen bg-cream">
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-100 focus:rounded-field focus:bg-forest focus:px-5 focus:py-3 focus:text-sm focus:font-bold focus:text-cream"
    >
      Skip to content
    </a>

    <div class="flex min-h-screen">
      <!-- Desktop sidebar (collapsible) -->
      <Transition name="rail">
        <aside
          v-if="desktopOpen"
          class="sticky top-0 hidden h-screen w-64 shrink-0 overflow-hidden border-r border-line md:block"
        >
          <SiteSidebar />
        </aside>
      </Transition>

      <!-- Mobile drawer -->
      <Transition name="drawer">
        <div v-if="drawerOpen" class="fixed inset-0 z-50 md:hidden">
          <div class="absolute inset-0 bg-scrim/60" @click="drawerOpen = false" />
          <aside class="absolute inset-y-0 left-0 h-full border-r border-line shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
            <SiteSidebar @navigate="drawerOpen = false" />
          </aside>
        </div>
      </Transition>

      <!-- Main column -->
      <div class="flex min-w-0 flex-1 flex-col">
        <SiteHeader :open="panelOpen" @toggle-sidebar="toggleSidebar" />

        <main id="main" class="flex-1">
          <slot />
        </main>

        <SiteFooter />
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * The rail slides shut like a blind: its width animates, the fixed-width panel
 * inside stays put and is clipped. This is the same open/closed gesture as the
 * drawer below, so the shell has one way of hiding the rail, not two.
 */
.rail-enter-active,
.rail-leave-active {
  transition:
    width 0.22s var(--ease-out-soft),
    opacity 0.16s var(--ease-out-soft);
}

.rail-enter-from,
.rail-leave-to {
  width: 0;
  opacity: 0;
}

.drawer-enter-active,
.drawer-leave-active {
  transition: opacity 0.2s ease;
}
.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
}

/* The drawer's panel follows the finger in from the edge; the scrim only fades. */
.drawer-enter-active aside,
.drawer-leave-active aside {
  transition: transform 0.24s var(--ease-out-soft);
}

.drawer-enter-from aside,
.drawer-leave-to aside {
  transform: translateX(-100%);
}
</style>
