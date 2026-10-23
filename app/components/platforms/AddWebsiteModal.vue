<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import type { AutoDetectResult, RecipeDefinition } from '#shared/types/recipe'

const emit = defineEmits<{ close: []; saved: [RecipeDefinition] }>()

const activeTab = ref<'probe' | 'catalog'>('probe')

// Probe state
const probeDomain = ref('')
const probeCookies = ref('')
const probeValidationUrl = ref('')
const probing = ref(false)
const probeError = ref('')
const probeResult = ref<AutoDetectResult | null>(null)
const saveSuccess = ref(false)

// Recipe editing form state
const formName = ref('')
const formHostname = ref('')
const formValidationUrl = ref('')
const formSuccessType = ref<'url' | 'selector' | 'response'>('selector')
const formSuccessValue = ref('')
const formFailureUrls = ref('')
const formFailureSelectors = ref('')
const formRequiredCookies = ref('')

// Catalog state
const catalogRecipes = ref<RecipeDefinition[]>([])
const loadingCatalog = ref(false)
const catalogSearch = ref('')

onMounted(async () => {
  await fetchCatalog()
})

async function fetchCatalog() {
  loadingCatalog.value = true
  try {
    const data: any = await $fetch('/api/platforms/recipes')
    if (data?.ok && Array.isArray(data.recipes)) {
      catalogRecipes.value = data.recipes
    }
  } catch (err: any) {
    console.error('Failed to load recipe catalog:', err)
  } finally {
    loadingCatalog.value = false
  }
}

async function handleRunProbe() {
  probeError.value = ''
  probeResult.value = null
  saveSuccess.value = false

  const domain = probeDomain.value.trim()
  if (!domain) {
    probeError.value = 'Please enter a target domain or website URL.'
    return
  }

  probing.value = true
  try {
    const res: any = await $fetch('/api/platforms/auto-detect', {
      method: 'POST',
      body: {
        domain,
        sampleCookies: probeCookies.value.trim() || undefined,
        customValidationUrl: probeValidationUrl.value.trim() || undefined,
      },
    })

    if (res?.ok && res.result) {
      probeResult.value = res.result
      // Populate form
      const r = res.result.recipe
      formName.value = r.name || ''
      formHostname.value = r.hostname || ''
      formValidationUrl.value = r.validationUrl || ''
      formSuccessType.value = r.successType || 'selector'
      formSuccessValue.value = r.successValue || ''
      formFailureUrls.value = (r.failureUrls || []).join(', ')
      formFailureSelectors.value = (r.failureSelectors || []).join(', ')
      formRequiredCookies.value = (r.requiredCookies || []).join(', ')
    } else {
      probeError.value = res?.error || 'Failed to detect platform structure.'
    }
  } catch (err: any) {
    probeError.value = err.data?.message || err.message || 'Auto-detection request failed'
  } finally {
    probing.value = false
  }
}

async function handleSaveRecipe(recipeToSave?: RecipeDefinition) {
  const recipe: RecipeDefinition = recipeToSave || {
    hostname: formHostname.value.trim().toLowerCase(),
    name: formName.value.trim() || formHostname.value.trim(),
    category: 'other',
    validationUrl: formValidationUrl.value.trim(),
    successType: formSuccessType.value,
    successValue: formSuccessValue.value.trim() || null,
    failureUrls: formFailureUrls.value.split(',').map((s) => s.trim()).filter(Boolean),
    failureSelectors: formFailureSelectors.value.split(',').map((s) => s.trim()).filter(Boolean),
    requiredCookies: formRequiredCookies.value.split(',').map((s) => s.trim()).filter(Boolean),
    timeoutMs: 15000,
  }

  if (!recipe.hostname || !recipe.validationUrl) {
    probeError.value = 'Hostname and Validation URL are required.'
    return
  }

  try {
    await $fetch('/api/platforms/custom', {
      method: 'POST',
      body: { recipe },
    })
    saveSuccess.value = true
    emit('saved', recipe)
    await fetchCatalog()
  } catch (err: any) {
    probeError.value = err.data?.message || err.message || 'Failed to save recipe'
  }
}

const filteredCatalog = computed(() => {
  const q = catalogSearch.value.toLowerCase().trim()
  if (!q) return catalogRecipes.value
  return catalogRecipes.value.filter(
    (r) =>
      r.name.toLowerCase().includes(q) ||
      r.hostname.toLowerCase().includes(q) ||
      r.category?.toLowerCase().includes(q) ||
      r.description?.toLowerCase().includes(q),
  )
})

function applyCatalogRecipe(r: RecipeDefinition) {
  formName.value = r.name
  formHostname.value = r.hostname
  formValidationUrl.value = r.validationUrl
  formSuccessType.value = r.successType as any
  formSuccessValue.value = r.successValue || ''
  formFailureUrls.value = (r.failureUrls || []).join(', ')
  formFailureSelectors.value = (r.failureSelectors || []).join(', ')
  formRequiredCookies.value = (r.requiredCookies || []).join(', ')
  activeTab.value = 'probe'
  probeResult.value = {
    recipe: r,
    confidence: 1.0,
    evidence: {
      unauthFinalUrl: '',
      authFinalUrl: r.validationUrl,
      redirectDivergence: true,
      domDivergence: {
        authUniqueSelectors: [r.successValue || ''],
        unauthUniqueSelectors: r.failureSelectors || [],
      },
      detectedAuthCookies: r.requiredCookies || [],
    },
  }
}
</script>

<template>
  <div class="overlay-in fixed inset-0 z-50 flex items-center justify-center p-4 bg-scrim/70 backdrop-blur-xs">
    <div
      class="panel-in relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-panel border border-line bg-panel shadow-2xl text-left overflow-hidden"
    >
      <!-- Header -->
      <div class="flex items-center justify-between px-6 py-4 border-b border-line bg-surface/50">
        <div class="flex items-center gap-2.5">
          <span class="grid size-8 place-items-center rounded-field bg-sand text-green" aria-hidden="true">
            <IconSparkles :size="18" />
          </span>
          <div>
            <h2 class="text-[16px] font-bold text-forest">Add Website / Platform</h2>
            <p class="text-[12px] text-muted">
              Auto-learn validation recipes via Twin-Context probe or choose from catalog
            </p>
          </div>
        </div>
        <button
          class="grid size-7 place-items-center rounded-field text-muted hover:text-forest hover:bg-sand transition-colors cursor-pointer"
          @click="emit('close')"
        >
          <IconX :size="16" />
        </button>
      </div>

      <!-- Navigation Tabs -->
      <div class="flex border-b border-line px-6 bg-surface/20">
        <button
          class="px-4 py-2.5 text-[13px] font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5"
          :class="
            activeTab === 'probe'
              ? 'border-green text-green'
              : 'border-transparent text-muted hover:text-forest'
          "
          @click="activeTab = 'probe'"
        >
          <IconZap :size="14" />
          <span>⚡ Twin-Context Auto-Probe</span>
        </button>
        <button
          class="px-4 py-2.5 text-[13px] font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5"
          :class="
            activeTab === 'catalog'
              ? 'border-green text-green'
              : 'border-transparent text-muted hover:text-forest'
          "
          @click="activeTab = 'catalog'"
        >
          <IconBookOpen :size="14" />
          <span>📚 Recipe Catalog ({{ catalogRecipes.length }})</span>
        </button>
      </div>

      <!-- Content Body -->
      <div class="p-6 overflow-y-auto space-y-5 flex-1">
        <!-- Error Alert -->
        <div
          v-if="probeError"
          class="flex items-start gap-2.5 p-3 rounded-field bg-err/10 border border-err/30 text-err text-[12px]"
        >
          <IconAlertTriangle :size="16" class="shrink-0 mt-0.5" />
          <span>{{ probeError }}</span>
        </div>

        <!-- Success Alert -->
        <div
          v-if="saveSuccess"
          class="flex items-center gap-2 p-3 rounded-field bg-ok/10 border border-ok/30 text-ok text-[12px] font-bold"
        >
          <IconCheck :size="16" />
          <span>Platform recipe saved successfully into SQLite database!</span>
        </div>

        <!-- TAB 1: AUTO-PROBE -->
        <div v-if="activeTab === 'probe'" class="space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-[12px] font-bold text-forest mb-1">Target Website / Domain</label>
              <input
                v-model="probeDomain"
                type="text"
                placeholder="e.g. discord.com or portal.saas.io"
                class="w-full px-3 py-2 text-[13px] rounded-field border border-line bg-surface text-forest focus:border-green focus:outline-hidden"
              />
            </div>
            <div>
              <label class="block text-[12px] font-bold text-forest mb-1">Validation Path (Optional)</label>
              <input
                v-model="probeValidationUrl"
                type="text"
                placeholder="Default: https://domain/ (or /account, /dashboard)"
                class="w-full px-3 py-2 text-[13px] rounded-field border border-line bg-surface text-forest focus:border-green focus:outline-hidden"
              />
            </div>
          </div>

          <div>
            <label class="block text-[12px] font-bold text-forest mb-1">
              Sample Cookie Line (Optional but recommended for auto-detect)
            </label>
            <textarea
              v-model="probeCookies"
              rows="2"
              placeholder="Paste 1 Netscape cookie line or raw session string (e.g. sid=xyz; token=abc)"
              class="w-full px-3 py-2 text-[12px] font-mono rounded-field border border-line bg-surface text-forest focus:border-green focus:outline-hidden"
            />
            <p class="mt-1 text-[12px] text-muted">
              The Twin-Context probe launches 2 parallel tabs: Clean (0 cookies) vs Authenticated (with sample cookies) to auto-discover divergence.
            </p>
          </div>

          <div class="flex items-center justify-between pt-2">
            <button
              :disabled="probing || !probeDomain.trim()"
              class="px-4 py-2 rounded-field bg-green text-cream font-bold text-[13px] hover:bg-green/90 transition-colors disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer shadow-xs"
              @click="handleRunProbe"
            >
              <span v-if="probing" class="size-3.5 border-2 border-cream/30 border-t-cream rounded-full animate-spin" />
              <IconSparkles v-else :size="14" />
              <span>{{ probing ? 'Probing Divergence (Twin-Context)...' : '⚡ Auto-Detect Recipe' }}</span>
            </button>
          </div>

          <!-- PROBE RESULTS REVIEW & CONFIGURATION -->
          <div v-if="probeResult" class="mt-4 pt-4 border-t border-line/60 space-y-3">
            <div class="flex items-center justify-between p-3 rounded-field bg-surface border border-line">
              <div class="flex items-center gap-2">
                <span class="font-bold text-[13px] text-forest">Auto-Discovery Verdict:</span>
                <span
                  class="px-2 py-0.5 rounded-cell text-[11px] font-bold font-mono"
                  :class="
                    probeResult.confidence >= 0.8
                      ? 'bg-ok/15 text-ok'
                      : probeResult.confidence >= 0.6
                      ? 'bg-warn/15 text-warn'
                      : 'bg-sand text-muted'
                  "
                >
                  {{ Math.round(probeResult.confidence * 100) }}% Confidence
                </span>
              </div>
              <span class="text-[11px] text-muted">
                {{ probeResult.recipe.successType.toUpperCase() }} match
              </span>
            </div>

            <!-- Divergence Evidence -->
            <div class="p-3 rounded-field bg-surface/60 border border-line text-[11px] space-y-1.5">
              <div class="flex items-center gap-2">
                <span class="font-bold text-muted uppercase">Clean Tab Result:</span>
                <span class="font-mono text-body truncate max-w-sm">{{ probeResult.evidence.unauthFinalUrl || 'Stayed on root' }}</span>
              </div>
              <div class="flex items-center gap-2">
                <span class="font-bold text-muted uppercase">Auth Tab Result:</span>
                <span class="font-mono text-body truncate max-w-sm">{{ probeResult.evidence.authFinalUrl }}</span>
              </div>
              <div v-if="probeResult.evidence.detectedAuthCookies.length > 0" class="flex items-center gap-2">
                <span class="font-bold text-muted uppercase">Auth Cookies:</span>
                <span class="font-mono text-green font-bold">{{ probeResult.evidence.detectedAuthCookies.join(', ') }}</span>
              </div>
            </div>

            <!-- Editable Fields -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div>
                <label class="block text-[11px] font-bold text-forest mb-0.5">Platform Name</label>
                <input
                  v-model="formName"
                  type="text"
                  class="w-full px-2.5 py-1.5 text-[12px] rounded-field border border-line bg-surface"
                />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-forest mb-0.5">Success Selector</label>
                <input
                  v-model="formSuccessValue"
                  type="text"
                  placeholder="e.g. [data-testid='user-avatar']"
                  class="w-full px-2.5 py-1.5 text-[12px] font-mono rounded-field border border-line bg-surface"
                />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-forest mb-0.5">Failure Login URLs (comma-separated)</label>
                <input
                  v-model="formFailureUrls"
                  type="text"
                  placeholder="/login, /signin"
                  class="w-full px-2.5 py-1.5 text-[12px] font-mono rounded-field border border-line bg-surface"
                />
              </div>
              <div>
                <label class="block text-[11px] font-bold text-forest mb-0.5">Required Auth Cookie Names</label>
                <input
                  v-model="formRequiredCookies"
                  type="text"
                  placeholder="token, session_id"
                  class="w-full px-2.5 py-1.5 text-[12px] font-mono rounded-field border border-line bg-surface"
                />
              </div>
            </div>

            <div class="pt-3 flex justify-end">
              <button
                class="px-4 py-2 rounded-field bg-forest text-cream font-bold text-[13px] hover:bg-forest/90 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                @click="() => handleSaveRecipe()"
              >
                <IconCheck :size="14" />
                <span>Save Platform &amp; Enable</span>
              </button>
            </div>
          </div>
        </div>

        <!-- TAB 2: RECIPE CATALOG -->
        <div v-if="activeTab === 'catalog'" class="space-y-4">
          <div class="flex items-center justify-between gap-3">
            <input
              v-model="catalogSearch"
              type="text"
              placeholder="Search pre-verified platforms (e.g. Discord, GitHub, Steam)..."
              class="w-full px-3 py-2 text-[12px] rounded-field border border-line bg-surface text-forest focus:border-green focus:outline-hidden"
            />
          </div>

          <div class="space-y-2 max-h-[380px] overflow-y-auto pr-1">
            <div
              v-for="r in filteredCatalog"
              :key="r.hostname"
              class="flex items-center justify-between p-3 rounded-field border border-line bg-surface/50 hover:bg-surface hover:border-line/80 transition-colors text-left"
            >
              <div>
                <div class="flex items-center gap-2">
                  <span class="text-[13px] font-bold text-forest">{{ r.name }}</span>
                  <span class="text-[11px] px-1.5 py-0.2 rounded-cell font-mono bg-sand text-forest">{{ r.hostname }}</span>
                  <span v-if="r.isBuiltin" class="text-[11px] px-1.5 py-0.2 rounded-cell font-bold bg-ok/15 text-ok uppercase">
                    Verified
                  </span>
                  <span v-else class="text-[11px] px-1.5 py-0.2 rounded-cell font-bold bg-green/15 text-green uppercase">
                    Custom DB
                  </span>
                </div>
                <p class="mt-0.5 text-[12px] text-muted">{{ r.description || r.validationUrl }}</p>
                <div class="mt-1 flex items-center gap-2 text-[11px] font-mono text-muted">
                  <span>{{ r.successType.toUpperCase() }}: <span class="text-body font-semibold">{{ r.successValue || '200 OK' }}</span></span>
                  <span v-if="r.requiredCookies?.length" class="text-green font-bold">Cookies: {{ r.requiredCookies.join(', ') }}</span>
                </div>
              </div>

              <div class="flex items-center gap-2">
                <button
                  class="px-2.5 py-1 text-[11px] font-bold rounded-field bg-sand hover:bg-line text-forest transition-colors cursor-pointer"
                  @click="applyCatalogRecipe(r)"
                >
                  Configure
                </button>
                <button
                  class="px-2.5 py-1 text-[11px] font-bold rounded-field bg-green text-cream hover:bg-green/90 transition-colors cursor-pointer"
                  @click="handleSaveRecipe(r)"
                >
                  Add
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
