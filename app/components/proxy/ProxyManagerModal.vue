<script setup lang="ts">
import type { ProxyItem } from '#shared/types/proxy'

const emit = defineEmits<{ close: [] }>()

const {
  proxies,
  poolEnabled,
  workingOnly,
  validating,
  importing,
  progressText,
  error,
  workingProxies,
  deadProxies,
  untestedProxies,
  importFromText,
  importFromFile,
  validatePool,
  removeDead,
  removeProxy,
  clearPool,
} = useProxyPool()

const activeTab = ref<'file' | 'text'>('file')
const filePathInput = ref('')
const textInput = ref('')
const importSuccessMsg = ref('')

const isTauri = ref(false)
onMounted(() => {
  isTauri.value = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__
})

async function handleImportFile() {
  importSuccessMsg.value = ''
  const path = filePathInput.value.trim()
  if (!path) return

  try {
    const count = await importFromFile(path)
    importSuccessMsg.value = `Successfully imported ${count} new proxies from file.`
    filePathInput.value = ''
  } catch {
    // error is already set in useProxyPool
  }
}

async function handlePickFileTauri() {
  try {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const selected = await open({
      directory: false,
      multiple: false,
      title: 'Select Proxies .txt File',
      filters: [{ name: 'Text Files', extensions: ['txt'] }],
    })
    if (!selected) return
    filePathInput.value = String(selected)
    await handleImportFile()
  } catch (err: any) {
    console.error('Tauri file dialog failed:', err)
  }
}

async function handleImportText() {
  importSuccessMsg.value = ''
  const text = textInput.value.trim()
  if (!text) return

  try {
    const count = await importFromText(text)
    importSuccessMsg.value = `Successfully imported ${count} new proxies.`
    textInput.value = ''
  } catch {
    // error is already set in useProxyPool
  }
}

async function handleValidateAll() {
  importSuccessMsg.value = ''
  try {
    await validatePool(10, 6000)
  } catch {
    // handled
  }
}
</script>

<template>
  <div
    class="overlay-in fixed inset-0 z-50 flex items-center justify-center bg-scrim/70 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-labelledby="proxy-modal-title"
  >
    <div
      class="panel-in flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-2xl text-left"
    >
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-line bg-cream/60 px-5 py-4">
        <div class="flex items-center gap-2.5">
          <div class="grid size-8 place-items-center rounded-field bg-sand text-green">
            <IconGlobe :size="18" aria-hidden="true" />
          </div>
          <div>
            <h2 id="proxy-modal-title" class="text-[16px] font-bold text-forest">
              Proxy Pool Manager
            </h2>
            <p class="text-[12px] text-muted">
              Import a list or .txt file of proxies, test connectivity, and use only working proxies for validation.
            </p>
          </div>
        </div>

        <button
          type="button"
          class="rounded-field border border-line bg-cream p-1.5 text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
          aria-label="Close modal"
          @click="emit('close')"
        >
          <IconX :size="16" aria-hidden="true" />
        </button>
      </div>

      <!-- Main Body -->
      <div class="flex-1 overflow-y-auto p-5 space-y-4">
        <!-- Import Controls (Tabs) -->
        <div class="rounded-panel border border-line bg-cream/40 p-3.5 space-y-3">
          <div class="flex items-center gap-2 border-b border-line pb-2 text-[12px] font-bold">
            <button
              type="button"
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-field transition-colors cursor-pointer"
              :class="activeTab === 'file' ? 'bg-forest text-cream shadow-xs' : 'text-body hover:text-forest hover:bg-sand'"
              @click="activeTab = 'file'"
            >
              <IconFileText :size="14" />
              <span>Import .txt File Path</span>
            </button>
            <button
              type="button"
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-field transition-colors cursor-pointer"
              :class="activeTab === 'text' ? 'bg-forest text-cream shadow-xs' : 'text-body hover:text-forest hover:bg-sand'"
              @click="activeTab = 'text'"
            >
              <IconList :size="14" />
              <span>Paste Proxy List</span>
            </button>
          </div>

          <!-- Tab 1: File Path -->
          <div v-if="activeTab === 'file'" class="space-y-2">
            <label for="proxy-file-path" class="block text-[11px] font-bold text-forest">
              Local File Path (.txt)
            </label>
            <div class="flex gap-2">
              <input
                id="proxy-file-path"
                v-model="filePathInput"
                type="text"
                placeholder="/path/to/proxies.txt or C:\proxies.txt"
                class="flex-1 rounded-field border border-line bg-cream px-3 py-2 text-[12px] font-mono text-forest placeholder:text-muted focus:border-green focus:outline-none"
                @keydown.enter="handleImportFile"
              />
              <button
                v-if="isTauri"
                type="button"
                :disabled="importing"
                class="rounded-field border border-line bg-cream px-3 py-2 text-[12px] font-bold text-forest hover:bg-sand transition-colors cursor-pointer disabled:opacity-50"
                @click="handlePickFileTauri"
              >
                Browse .txt
              </button>
              <button
                type="button"
                :disabled="!filePathInput.trim() || importing"
                class="rounded-field bg-green px-4 py-2 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed"
                @click="handleImportFile"
              >
                {{ importing ? 'Importing…' : 'Import File' }}
              </button>
            </div>
            <p class="text-[12px] text-muted">
              Reads proxies directly from your local file system. Supports standard proxy text exports.
            </p>
          </div>

          <!-- Tab 2: Textarea -->
          <div v-else class="space-y-2">
            <label for="proxy-text-input" class="block text-[11px] font-bold text-forest">
              Paste Proxies (One per line)
            </label>
            <textarea
              id="proxy-text-input"
              v-model="textInput"
              rows="3"
              placeholder="123.45.67.89:8080&#10;123.45.67.89:8080:username:password&#10;http://user:pass@proxy.io:8080&#10;socks5://user:pass@127.0.0.1:1080"
              class="w-full rounded-field border border-line bg-cream px-3 py-2 text-[11px] font-mono text-forest placeholder:text-muted focus:border-green focus:outline-none"
            />
            <div class="flex justify-between items-center">
              <span class="text-[11px] text-muted">
                Supports IP:Port, IP:Port:User:Pass, HTTP, HTTPS, and SOCKS5.
              </span>
              <button
                type="button"
                :disabled="!textInput.trim() || importing"
                class="rounded-field bg-green px-4 py-1.5 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed"
                @click="handleImportText"
              >
                {{ importing ? 'Importing…' : 'Import List' }}
              </button>
            </div>
          </div>

          <!-- Success / Error Notice -->
          <p v-if="importSuccessMsg" class="text-[12px] font-bold text-green flex items-center gap-1">
            <IconCheck :size="13" /> {{ importSuccessMsg }}
          </p>
          <p v-if="error" class="text-[12px] font-bold text-danger flex items-center gap-1">
            <IconAlertCircle :size="13" /> {{ error }}
          </p>
        </div>

        <!-- Master Pool Bar & Action Controls -->
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-panel border border-line bg-cream/30 p-3">
          <!-- Pool Toggle & Working Only Filter -->
          <div class="flex flex-wrap items-center gap-4">
            <label class="flex items-center gap-2 cursor-pointer select-none">
              <input
                v-model="poolEnabled"
                type="checkbox"
                class="size-4 rounded border-line text-green focus:ring-green accent-green cursor-pointer"
              />
              <span class="text-[12px] font-bold text-forest flex items-center gap-1.5">
                <span>Enable Proxy Pool</span>
                <span
                  v-if="poolEnabled"
                  class="rounded bg-ok-tile px-1.5 py-0.2 text-[11px] font-bold text-green uppercase"
                >
                  Active
                </span>
              </span>
            </label>

            <label class="flex items-center gap-2 cursor-pointer select-none">
              <input
                v-model="workingOnly"
                type="checkbox"
                class="size-4 rounded border-line text-green focus:ring-green accent-green cursor-pointer"
              />
              <span class="text-[12px] font-semibold text-body">
                Route via working proxies only
              </span>
            </label>
          </div>

          <!-- Validate & Maintenance Buttons -->
          <div class="flex items-center gap-2">
            <button
              type="button"
              :disabled="proxies.length === 0 || validating"
              class="inline-flex items-center gap-1.5 rounded-field bg-green px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed"
              @click="handleValidateAll"
            >
              <IconRefreshCw :size="13" :class="{ 'animate-spin': validating }" />
              {{ validating ? 'Testing Proxies…' : 'Validate All Proxies' }}
            </button>

            <button
              v-if="deadProxies.length > 0"
              type="button"
              :disabled="validating"
              class="rounded-field border border-danger/30 bg-danger/5 px-2.5 py-1.5 text-[11px] font-bold text-danger hover:bg-danger hover:text-cream transition-colors cursor-pointer disabled:opacity-50"
              title="Remove dead proxies from list"
              @click="removeDead"
            >
              Remove Dead ({{ deadProxies.length }})
            </button>

            <button
              v-if="proxies.length > 0"
              type="button"
              :disabled="validating"
              class="rounded-field border border-line bg-cream px-2 py-1.5 text-[11px] font-semibold text-muted hover:text-danger transition-colors cursor-pointer disabled:opacity-50"
              title="Clear all proxies"
              @click="clearPool"
            >
              Clear
            </button>
          </div>
        </div>

        <!-- Summary Badges & Progress -->
        <div class="flex items-center justify-between px-1 text-[11px]">
          <div class="flex items-center gap-3">
            <span class="font-bold text-forest">Pool Summary:</span>
            <span class="font-semibold text-body">Total: {{ proxies.length }}</span>
            <span class="font-bold text-green bg-ok-tile px-2 py-0.5 rounded">
              Working: {{ workingProxies.length }}
            </span>
            <span v-if="deadProxies.length > 0" class="font-bold text-danger bg-danger/10 px-2 py-0.5 rounded">
              Dead: {{ deadProxies.length }}
            </span>
            <span v-if="untestedProxies.length > 0" class="text-muted">
              Untested: {{ untestedProxies.length }}
            </span>
          </div>

          <span v-if="progressText" class="font-mono text-[11px] text-green font-bold">
            {{ progressText }}
          </span>
        </div>

        <!-- Proxies Table -->
        <div class="rounded-panel border border-line bg-panel overflow-hidden">
          <div class="max-h-[340px] overflow-y-auto">
            <table v-if="proxies.length > 0" class="w-full text-left text-[11px]">
              <thead class="sticky top-0 border-b border-line bg-cream text-[11px] font-bold uppercase text-muted">
                <tr>
                  <th class="px-3 py-2">Status</th>
                  <th class="px-3 py-2">Proxy Address</th>
                  <th class="px-3 py-2">Protocol</th>
                  <th class="px-3 py-2">Egress IP</th>
                  <th class="px-3 py-2">Latency</th>
                  <th class="px-3 py-2">Details</th>
                  <th class="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-line/60">
                <tr
                  v-for="p in proxies"
                  :key="p.id"
                  class="transition-colors hover:bg-cream/40"
                  :class="p.status === 'working' ? 'bg-ok-tile/20' : p.status === 'dead' ? 'bg-danger/5' : ''"
                >
                  <!-- Status -->
                  <td class="px-3 py-2 font-bold whitespace-nowrap">
                    <span v-if="p.status === 'working'" class="inline-flex items-center gap-1 text-green">
                      <IconCheck :size="13" /> Working
                    </span>
                    <span v-else-if="p.status === 'dead'" class="inline-flex items-center gap-1 text-danger">
                      <IconAlertCircle :size="13" /> Dead
                    </span>
                    <span v-else-if="p.status === 'testing'" class="inline-flex items-center gap-1 text-green animate-pulse">
                      <IconRefreshCw :size="13" class="animate-spin" /> Testing…
                    </span>
                    <span v-else class="text-muted">
                      Untested
                    </span>
                  </td>

                  <!-- Proxy Address -->
                  <td class="px-3 py-2 font-mono font-semibold text-forest">
                    {{ p.host }}:{{ p.port }}
                    <span
                      v-if="p.auth"
                      class="ml-1 rounded bg-sand px-1 py-0.5 text-[11px] font-sans font-bold text-muted uppercase"
                      title="Authenticated Proxy"
                    >
                      Auth ({{ p.auth.username }})
                    </span>
                  </td>

                  <!-- Protocol -->
                  <td class="px-3 py-2 uppercase font-mono font-bold text-muted">
                    {{ p.protocol }}
                  </td>

                  <!-- Egress IP -->
                  <td class="px-3 py-2 font-mono text-forest">
                    {{ p.egressIp || '—' }}
                  </td>

                  <!-- Latency -->
                  <td class="px-3 py-2 font-mono font-bold">
                    <span
                      v-if="p.latencyMs"
                      :class="p.latencyMs < 600 ? 'text-green' : p.latencyMs < 1500 ? 'text-warn' : 'text-danger'"
                    >
                      {{ p.latencyMs }}ms
                    </span>
                    <span v-else class="text-muted">—</span>
                  </td>

                  <!-- Details / Error -->
                  <td class="px-3 py-2 text-muted max-w-[200px] truncate" :title="p.error || ''">
                    <span v-if="p.status === 'working'" class="text-green font-semibold">Ready for validation</span>
                    <span v-else-if="p.error" class="text-danger">{{ p.error }}</span>
                    <span v-else>—</span>
                  </td>

                  <!-- Action -->
                  <td class="px-3 py-2 text-right">
                    <button
                      type="button"
                      class="rounded p-1 text-muted hover:text-danger hover:bg-danger/10 transition-colors cursor-pointer"
                      title="Remove proxy"
                      @click="removeProxy(p.id)"
                    >
                      <IconTrash2 :size="13" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>

            <!-- Empty State -->
            <div v-else class="p-8 text-center space-y-2">
              <div class="mx-auto grid size-10 place-items-center rounded-full bg-sand text-muted">
                <IconGlobe :size="20" />
              </div>
              <p class="text-[13px] font-bold text-forest">No Proxies in Pool</p>
              <p class="text-[12px] text-muted max-w-sm mx-auto">
                Add your proxies via file path or paste them above. You can then test their health and route your validation threads only through alive proxies.
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="flex items-center justify-between border-t border-line bg-cream/60 px-5 py-3 text-[11px]">
        <span class="text-muted">
          Active in validation:
          <strong class="text-forest">
            {{ poolEnabled ? (workingOnly ? `${workingProxies.length} working proxies` : `${proxies.length} proxies`) : 'Disabled (Direct connection)' }}
          </strong>
        </span>
        <button
          type="button"
          class="rounded-field bg-forest px-4 py-1.5 font-bold text-cream hover:bg-green transition-colors cursor-pointer"
          @click="emit('close')"
        >
          Done
        </button>
      </div>
    </div>
  </div>
</template>
