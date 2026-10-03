<template>
  <div class="grid min-h-screen place-items-center">
    <div class="flex items-center gap-3 text-slate-400">
      <div class="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-emerald-400" />
      <span class="text-sm font-medium">Loading portal...</span>
    </div>
  </div>
</template>

<script setup lang="ts">
onMounted(async () => {
  try {
    const res = await $fetch<{ authenticated: boolean }>('/api/admin/me')
    if (res.authenticated) {
      await navigateTo('/admin')
    } else {
      await navigateTo('/login')
    }
  } catch {
    await navigateTo('/login')
  }
})
</script>
