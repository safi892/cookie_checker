<script setup lang="ts">
/**
 * Root. Sets the document language and lets each page own its head via useSeoMeta.
 */
useHead({
  htmlAttrs: { lang: 'en' },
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
