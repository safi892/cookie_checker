<template>
  <div
    v-if="(!isLicensed && !isChecking) || showLicenseModal"
    class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-forest/85 backdrop-blur-md animate-in fade-in duration-200"
    role="dialog"
    aria-modal="true"
    aria-labelledby="license-modal-title"
  >
    <div class="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-panel p-6 shadow-2xl shadow-forest/50 sm:p-8">
      <!-- Ambient subtle glow -->
      <div
        class="pointer-events-none absolute -top-24 left-1/2 -z-10 h-48 w-48 -translate-x-1/2 rounded-full blur-3xl"
        :class="isLicensed ? 'bg-green/15' : 'bg-gold/15'"
      />

      <!-- Close Button (available when already licensed) -->
      <button
        v-if="isLicensed"
        type="button"
        class="absolute top-4 right-4 grid size-8 place-items-center rounded-lg text-muted hover:bg-sand hover:text-forest transition-colors cursor-pointer"
        title="Close License Manager"
        @click="showLicenseModal = false"
      >
        <IconX :size="18" />
      </button>

      <!-- Header -->
      <div class="flex flex-col items-center text-center">
        <div
          class="grid h-12 w-12 place-items-center rounded-2xl border shadow-inner"
          :class="isLicensed ? 'border-green/30 bg-green/10 text-green' : 'border-gold/30 bg-gold/10 text-gold'"
        >
          <IconShieldCheck v-if="isLicensed" :size="24" />
          <IconKey v-else :size="24" />
        </div>
        <h2 id="license-modal-title" class="mt-3 text-xl font-bold tracking-tight text-forest">
          {{ isLicensed ? 'License & Authorization' : 'Activation Required' }}
        </h2>
        <p class="mt-1 text-xs text-muted leading-relaxed max-w-sm">
          {{ isLicensed
            ? 'Your device is authenticated and authorized for cookie testing.'
            : 'This software is restricted. Please enter your authorized license key to unlock access.'
          }}
        </p>
      </div>

      <!-- ACTIVE LICENSE VIEW (When already licensed) -->
      <div v-if="isLicensed && !showChangeInput" class="mt-6 space-y-4">
        <!-- Active Key Card -->
        <div class="rounded-xl border border-green/30 bg-green/5 p-4">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold uppercase tracking-wider text-green flex items-center gap-1.5">
              <IconCheckCircle2 :size="13" />
              <span>Active Token</span>
            </span>
            <span class="rounded-md bg-green/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-green">
              {{ remainingFormatted || 'Authorized' }}
            </span>
          </div>

          <div class="mt-2 flex items-center justify-between rounded-lg border border-line bg-cream px-3 py-2 font-mono text-xs font-bold text-forest">
            <span>{{ showFullKey ? licenseData?.key : displayToken }}</span>
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="rounded p-1 text-muted hover:text-forest cursor-pointer"
                :title="showFullKey ? 'Mask token' : 'Show full token'"
                @click="showFullKey = !showFullKey"
              >
                <IconEyeOff v-if="showFullKey" :size="13" />
                <IconEye v-else :size="13" />
              </button>
              <button
                type="button"
                class="rounded p-1 text-muted hover:text-forest cursor-pointer"
                title="Copy token"
                @click="copyKey"
              >
                <IconCheck v-if="copiedKey" :size="13" class="text-ok" />
                <IconCopy v-else :size="13" />
              </button>
            </div>
          </div>

          <!-- Metadata info -->
          <div class="mt-3 grid grid-cols-3 gap-2 text-[11px] text-muted border-t border-line/60 pt-2.5">
            <div>
              <span class="text-muted/70">Client:</span>
              <strong class="ml-1 text-forest truncate block">{{ licenseData?.clientName || 'Client' }}</strong>
            </div>
            <div>
              <span class="text-muted/70">Plan:</span>
              <strong class="ml-1 text-forest uppercase font-mono block">{{ licenseData?.plan || '30D' }}</strong>
            </div>
            <div>
              <span class="text-muted/70">Server:</span>
              <strong class="ml-1 text-forest font-mono truncate block text-[10px]" :title="customServerUrl || 'https://key-dashboard-rouge.vercel.app'">{{ customServerUrl || 'https://key-dashboard-rouge.vercel.app' }}</strong>
            </div>
          </div>
        </div>

        <!-- Machine Hardware ID Card -->
        <div class="rounded-xl border border-line bg-cream/60 p-3 text-left">
          <div class="flex items-center justify-between">
            <span class="flex items-center gap-1.5 text-[11px] font-semibold text-muted uppercase tracking-wider">
              <IconCpu :size="12" class="text-green" />
              <span>Locked Computer HWID</span>
            </span>
            <button
              type="button"
              class="inline-flex items-center gap-1 text-[11px] font-bold text-green hover:underline cursor-pointer"
              @click="copyHwid"
            >
              <IconCheck v-if="copiedHwid" :size="12" class="text-ok" />
              <IconCopy v-else :size="12" />
              <span>{{ copiedHwid ? 'Copied!' : 'Copy' }}</span>
            </button>
          </div>
          <div class="mt-1 font-mono text-xs font-bold text-forest select-all">
            {{ hwid }}
          </div>
        </div>

        <!-- Buttons: Change Token / Disconnect -->
        <div class="flex items-center gap-2 pt-2">
          <button
            type="button"
            class="flex-1 rounded-xl border border-forest bg-forest py-2.5 text-xs font-bold text-cream hover:bg-forest/90 transition-all cursor-pointer shadow-xs text-center"
            @click="showChangeInput = true"
          >
            Change / Renew Token
          </button>
          <button
            type="button"
            class="rounded-xl border border-fail/30 bg-fail/5 px-3 py-2.5 text-xs font-semibold text-fail hover:bg-fail/15 transition-all cursor-pointer"
            title="Deactivate license on this computer"
            @click="handleDisconnect"
          >
            Deactivate
          </button>
        </div>
      </div>

      <!-- TOKEN INPUT FORM (First Activation OR Changing Token) -->
      <div v-else class="mt-5">
        <!-- Hardware ID Chip -->
        <div class="rounded-xl border border-line bg-cream/60 p-3 text-left">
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

        <!-- Success Message -->
        <div
          v-if="successMessage"
          class="mt-4 flex items-start gap-2 rounded-xl border border-ok/30 bg-ok/10 p-3 text-xs text-ok leading-relaxed"
        >
          <IconCheckCircle2 :size="16" class="mt-0.5 shrink-0" />
          <span>{{ successMessage }}</span>
        </div>

        <!-- Activation Form -->
        <form class="mt-4 space-y-4" @submit.prevent="submitActivation">
          <div>
            <label for="license-input" class="block text-xs font-bold text-forest">
              {{ isLicensed ? 'Enter New License Key' : 'License Key' }}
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

          <!-- License Server URL Indicator / Configuration -->
          <div class="rounded-xl border border-line bg-cream/60 p-3 text-left">
            <div class="flex items-center justify-between">
              <span class="flex items-center gap-1.5 text-[11px] font-semibold text-muted uppercase tracking-wider">
                <IconServer :size="12" class="text-green" />
                <span>License Server</span>
              </span>
              <button
                type="button"
                class="text-[11px] font-bold text-green hover:underline cursor-pointer"
                @click="showServerConfig = !showServerConfig"
              >
                {{ showServerConfig ? 'Done' : 'Change' }}
              </button>
            </div>
            <div v-if="!showServerConfig" class="mt-1 font-mono text-xs font-semibold text-forest truncate flex items-center gap-1.5">
              <span class="inline-block size-2 rounded-full bg-emerald-500"></span>
              <span>{{ customServerUrl || 'https://key-dashboard-rouge.vercel.app' }}</span>
            </div>
            <div v-else class="mt-2 space-y-1.5">
              <input
                v-model="customServerUrl"
                type="url"
                placeholder="https://key-dashboard-rouge.vercel.app"
                class="w-full rounded-lg border border-line bg-cream px-3 py-1.5 font-mono text-[11px] text-forest placeholder:text-muted/60 focus:border-green focus:outline-none"
              />
              <p class="text-[10px] text-muted">
                Connects to your license portal (e.g. <code>https://key-dashboard-rouge.vercel.app</code>) to register your hardware ID.
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 pt-1">
            <button
              v-if="isLicensed"
              type="button"
              class="rounded-xl border border-line px-4 py-2.5 text-xs font-semibold text-muted hover:text-forest cursor-pointer"
              @click="showChangeInput = false"
            >
              Cancel
            </button>
            <button
              type="submit"
              :disabled="isActivating || !inputKey.trim()"
              class="flex flex-1 items-center justify-center gap-2 rounded-xl bg-forest py-2.5 text-xs font-bold text-cream hover:bg-forest/90 active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-md"
            >
              <div v-if="isActivating" class="h-4 w-4 animate-spin rounded-full border-2 border-cream border-t-transparent" />
              <span>{{ isActivating ? 'Verifying Hardware License...' : (isLicensed ? 'Update License Key' : 'Activate Computer') }}</span>
            </button>
          </div>
        </form>
      </div>

      <!-- Footer contact note -->
      <div v-if="!isLicensed" class="mt-5 text-center">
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
  showLicenseModal,
  hwid,
  licenseData,
  errorMessage,
  remainingFormatted,
  displayToken,
  activateLicense,
  initLicense,
  clearLicense,
  getLicenseServerUrl,
} = useLicense()

const inputKey = ref('')
const customServerUrl = ref('')
const showServerConfig = ref(false)
const showChangeInput = ref(false)
const showFullKey = ref(false)
const copiedHwid = ref(false)
const copiedKey = ref(false)
const successMessage = ref('')

function copyHwid() {
  if (!hwid.value) return
  navigator.clipboard.writeText(hwid.value)
  copiedHwid.value = true
  setTimeout(() => {
    copiedHwid.value = false
  }, 2000)
}

function copyKey() {
  if (!licenseData.value?.key) return
  navigator.clipboard.writeText(licenseData.value.key)
  copiedKey.value = true
  setTimeout(() => {
    copiedKey.value = false
  }, 2000)
}

async function submitActivation() {
  if (!inputKey.value.trim()) return
  successMessage.value = ''
  const res = await activateLicense(inputKey.value, customServerUrl.value)
  if (res.success) {
    successMessage.value = res.message
    inputKey.value = ''
    showChangeInput.value = false
    setTimeout(() => {
      successMessage.value = ''
      showLicenseModal.value = false
    }, 1200)
  }
}

function handleDisconnect() {
  if (confirm('Are you sure you want to deactivate and remove this license from this computer?')) {
    clearLicense()
    showChangeInput.value = false
    showLicenseModal.value = true
  }
}

onMounted(async () => {
  customServerUrl.value = getLicenseServerUrl()
  await initLicense()
})
</script>
