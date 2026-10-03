<template>
  <div class="relative flex min-h-screen items-center justify-center p-4">
    <!-- Ambient background glow -->
    <div class="pointer-events-none absolute -top-40 left-1/2 -z-10 h-96 w-96 -translate-x-1/2 rounded-full bg-emerald-500/10 blur-[128px]" />

    <div class="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl shadow-black/80 backdrop-blur-xl">
      <!-- Header -->
      <div class="flex flex-col items-center text-center">
        <div class="grid h-14 w-14 place-items-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 shadow-inner">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect width="18" height="11" x="3" y="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>
        <h1 class="mt-4 text-2xl font-bold tracking-tight text-white">License Manager</h1>
        <p class="mt-1 text-sm text-slate-400">Cookie Validator Central Administration</p>
      </div>

      <!-- Error alert -->
      <div v-if="errorMessage" class="mt-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-center text-sm text-rose-300">
        {{ errorMessage }}
      </div>

      <!-- Form -->
      <form class="mt-6 space-y-4" @submit.prevent="handleLogin">
        <div>
          <label for="password" class="block text-xs font-semibold uppercase tracking-wider text-slate-400">
            Admin Master Password
          </label>
          <div class="relative mt-2">
            <input
              id="password"
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="••••••••••••"
              autofocus
              required
              class="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-4 py-3 text-sm text-white placeholder-slate-600 transition-all focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
            <button
              type="button"
              class="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-500 hover:text-slate-300 cursor-pointer"
              @click="showPassword = !showPassword"
            >
              <span class="text-xs">{{ showPassword ? 'Hide' : 'Show' }}</span>
            </button>
          </div>
        </div>

        <button
          type="submit"
          :disabled="loading || !password"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 transition-all hover:bg-emerald-400 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer shadow-lg shadow-emerald-500/20"
        >
          <div v-if="loading" class="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />
          <span>{{ loading ? 'Authenticating...' : 'Sign In to Dashboard' }}</span>
        </button>
      </form>

      <div class="mt-6 border-t border-slate-800/80 pt-4 text-center">
        <p class="text-xs text-slate-500">
          Set <code class="rounded bg-slate-800 px-1 py-0.5 text-slate-300 font-mono">ADMIN_PASSWORD</code> in your Vercel or local <code class="text-slate-300">.env</code>
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const password = ref('')
const showPassword = ref(false)
const loading = ref(false)
const errorMessage = ref('')

async function handleLogin() {
  if (!password.value.trim()) return
  loading.value = true
  errorMessage.value = ''

  try {
    const res = await $fetch<{ success: boolean }>('/api/admin/login', {
      method: 'POST',
      body: { password: password.value },
    })

    if (res.success) {
      await navigateTo('/admin')
    }
  } catch (err: any) {
    errorMessage.value = err?.statusMessage || err?.data?.statusMessage || 'Invalid password. Access denied.'
  } finally {
    loading.value = false
  }
}
</script>
