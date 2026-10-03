<template>
  <div class="min-h-screen bg-[#0b0f12] text-slate-200 antialiased selection:bg-emerald-500/20 selection:text-emerald-300">
    <NuxtPage />
  </div>
</template>

<script setup lang="ts">
useHead({
  title: 'Cookie Validator — License Control Portal',
  meta: [
    { name: 'description', content: 'Centralized HWID license manager for Cookie Validator' },
    { name: 'viewport', content: 'width=device-width, initial-scale=1' },
  ],
})
</script>
