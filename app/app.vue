<script setup lang="ts">
/**
 * Root. Sets the document language and lets each page own its head via useSeoMeta.
 */
useHead({
  htmlAttrs: { lang: 'en' },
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
