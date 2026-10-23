<script setup lang="ts">
/**
 * Root. Sets the document language and lets each page own its head via useSeoMeta.
 */
const { isDark } = useTheme()

useHead({
  // `.dark` drives Tailwind's class-based dark variant (see tailwind.css). Dark is
  // the default theme, so the server renders the class and the script below removes
  // it for visitors who picked light. Rendered from `isDark` so the head's htmlAttrs
  // stay in step with the toggle instead of overwriting it.
  htmlAttrs: { lang: 'en', class: computed(() => (isDark.value ? 'dark' : '')) },
  meta: [
    // Paints the native window / address bar area to match the page background.
    { name: 'theme-color', content: computed(() => (isDark.value ? '#0b1523' : '#eceff4')) },
  ],
  script: [
    {
      // Runs in <head> before first paint: without it a light-mode visitor sees a
      // dark flash on every load. Kept to one line so it stays cheap.
      innerHTML:
        "try{if(localStorage.getItem('cc-theme')==='light')document.documentElement.classList.remove('dark')}catch(e){}",
    },
  ],
  link: [
    { rel: 'icon', type: 'image/png', href: '/favicon.png' },
    { rel: 'apple-touch-icon', href: '/logo.png' },
  ],
})
</script>

<template>
  <div>
    <NuxtRouteAnnouncer />
    <LicenseGateModal />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </div>
</template>
