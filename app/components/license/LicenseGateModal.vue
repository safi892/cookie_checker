<template>
  <div
    v-if="!isLicensed && !isChecking"
    class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-forest/85 backdrop-blur-md animate-in fade-in duration-200"
    role="dialog"
    aria-modal="true"
    aria-labelledby="license-modal-title"
  >
    <div class="relative w-full max-w-md overflow-hidden rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-forest/50 sm:p-8">
      <!-- Ambient subtle glow -->
      <div class="pointer-events-none absolute -top-24 left-1/2 -z-10 h-48 w-48 -translate-x-1/2 rounded-full bg-green/15 blur-3xl" />

      <!-- Header -->
      <div class="flex flex-col items-center text-center">
        <div class="grid h-12 w-12 place-items-center rounded-2xl border border-green/30 bg-green/10 text-green shadow-inner">
          <IconKey :size="24" />
        </div>
        <h2 id="license-modal-title" class="mt-3 text-xl font-bold tracking-tight text-forest">
          Activation Required
        </h2>
        <p class="mt-1 text-xs text-muted leading-relaxed max-w-xs">
          This software is restricted. Please enter your authorized license key to unlock access.
        </p>
      </div>

      <!-- Hardware ID Chip -->
      <div class="mt-5 rounded-xl border border-line bg-cream/60 p-3 text-left">
        <div class="flex items-center justify-between">
          <span class="flex items-center gap-1.5 text-[11px] font-semibold text-muted uppercase tracking-wider">
            <IconCpu :size="12" class="text-green" />
            <span>Machine Hardware ID (HWID)</span>
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1 text-[11px] font-bold text-green hover:underline cursor-pointer"
            @click="copyHwid"
          >
            <IconCheck v-if="copiedHwid" :size="12" class="text-ok" />
            <IconCopy v-else :size="12" />
            <span>{{ copiedHwid ? 'Copied!' : 'Copy ID' }}</span>
          </button>
        </div>
        <div class="mt-1.5 font-mono text-xs font-bold text-forest select-all">
          {{ hwid || 'Extracting Hardware ID...' }}
        </div>
        <p class="mt-1 text-[10px] text-muted">
          Your key will be permanently locked to this computer.
        </p>
      </div>

      <!-- Error Alert -->
      <div
        v-if="errorMessage"
        class="mt-4 flex items-start gap-2 rounded-xl border border-fail/30 bg-fail/10 p-3 text-xs text-fail leading-relaxed"
      >
        <IconAlertCircle :size="16" class="mt-0.5 shrink-0" />
        <span>{{ errorMessage }}</span>
      </div>

      <!-- Activation Form -->
      <form class="mt-5 space-y-4" @submit.prevent="submitActivation">
        <div>
          <label for="license-input" class="block text-xs font-bold text-forest">
            License Key
          </label>
          <div class="relative mt-1.5">
            <input
              id="license-input"
              v-model="inputKey"
              type="text"
              placeholder="CK-PRO-XXXX-XXXX-XXXX"
              required
              autofocus
              autocomplete="off"
              class="w-full rounded-xl border border-line bg-cream px-3.5 py-2.5 font-mono text-xs font-bold text-forest uppercase placeholder:text-muted/60 placeholder:font-normal focus:border-green focus:outline-none focus:ring-1 focus:ring-green transition-all"
            />
          </div>
        </div>

        <!-- Optional Server URL Accordion (Collapsible) -->
        <div class="border-t border-line/60 pt-3">
          <button
            type="button"
            class="flex items-center gap-1.5 text-[11px] font-semibold text-muted hover:text-forest transition-colors cursor-pointer"
            @click="showServerConfig = !showServerConfig"
          >
            <IconServer :size="12" />
            <span>{{ showServerConfig ? 'Hide License Server URL' : 'Configure License Server' }}</span>
          </button>

          <div v-if="showServerConfig" class="mt-2">
            <input
              v-model="customServerUrl"
              type="url"
              placeholder="https://your-license-portal.vercel.app"
              class="w-full rounded-lg border border-line bg-cream px-3 py-1.5 text-[11px] text-forest placeholder:text-muted/60 focus:border-green focus:outline-none"
            />
            <p class="mt-1 text-[10px] text-muted">
              Enter the URL of your Vercel license portal. Leave empty to use app default.
            </p>
          </div>
        </div>

        <button
          type="submit"
          :disabled="isActivating || !inputKey.trim()"
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-forest py-3 text-xs font-bold text-cream hover:bg-forest/90 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md"
        >
          <div v-if="isActivating" class="h-4 w-4 animate-spin rounded-full border-2 border-cream border-t-transparent" />
          <span>{{ isActivating ? 'Verifying Hardware License...' : 'Activate Computer' }}</span>
        </button>
      </form>

      <!-- Footer contact note -->
      <div class="mt-5 text-center">
        <p class="text-[11px] text-muted">
          Need a license key? Contact your software administrator.
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useLicense } from '~~/app/composables/useLicense'

const {
  isLicensed,
  isChecking,
  isActivating,
  hwid,
  errorMessage,
  activateLicense,
  initLicense,
  getLicenseServerUrl,
} = useLicense()

const inputKey = ref('')
const customServerUrl = ref('')
const showServerConfig = ref(false)
const copiedHwid = ref(false)

function copyHwid() {
  if (!hwid.value) return
  navigator.clipboard.writeText(hwid.value)
  copiedHwid.value = true
  setTimeout(() => {
    copiedHwid.value = false
  }, 2000)
}

async function submitActivation() {
  if (!inputKey.value.trim()) return
  await activateLicense(inputKey.value, customServerUrl.value)
}

onMounted(async () => {
  customServerUrl.value = getLicenseServerUrl()
  await initLicense()
})
</script>
