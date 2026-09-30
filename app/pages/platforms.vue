<script setup lang="ts">
import { ref, computed } from 'vue'
import { PLATFORMS, CATEGORY_LABELS, type Category, type Reliability } from '~/data/platforms'

/**
 * Reference & Configuration page:
 * Users can view supported platforms, toggle which platforms they want to validate cookies for,
 * and add custom platform domains for targeted validation.
 */
useSeoMeta({
  title: 'Supported platforms — Cookie Session Validator',
  description:
    'Manage target platforms and custom domains for local cookie validation and metadata extraction.',
})

const {
  filterEnabled,
  addedPlatformNames,
  customSites,
  activeDomains,
  isPlatformAdded,
  togglePlatform,
  selectAllPlatforms,
  deselectAllPlatforms,
  resetToDefaults,
  addCustomSite,
  removeCustomSite,
} = usePlatformFilter()

const tone: Record<Reliability, 'ok' | 'warn' | 'unknown'> = {
  reliable: 'ok',
  'best-effort': 'warn',
  experimental: 'unknown',
}
const badgeLabel: Record<Reliability, string> = {
  reliable: 'Reliable',
  'best-effort': 'Best-effort',
  experimental: 'Experimental',
}

const activeCategory = ref<Category | 'all'>('all')
const newCustomDomain = ref('')
const customDomainError = ref('')
const showAddModal = ref(false)

function onRecipeSaved(recipe: any) {
  if (recipe?.hostname) {
    addCustomSite(recipe.hostname)
  }
}

function handleAddCustom() {
  customDomainError.value = ''
  const val = newCustomDomain.value.trim()
  if (!val) return

  const success = addCustomSite(val)
  if (success) {
    newCustomDomain.value = ''
  } else {
    customDomainError.value = 'Invalid domain or domain already added.'
  }
}

const filteredPlatforms = computed(() => {
  if (activeCategory.value === 'all') return PLATFORMS
  return PLATFORMS.filter((p) => p.category === activeCategory.value)
})

const getCategoryCount = (cat: Category | 'all') => {
  if (cat === 'all') return PLATFORMS.length
  return PLATFORMS.filter((p) => p.category === cat).length
}
</script>

<template>
  <UiContainer class="py-8 sm:py-10">
    <header class="max-w-2xl">
      <p class="text-[12px] font-extrabold tracking-[0.14em] text-green uppercase">
        Targeted Validation
      </p>
      <h1 class="mt-2 font-display text-[clamp(28px,4.5vw,40px)] leading-[1.05] font-bold tracking-[-0.03em] text-forest">
        Platforms &amp; Target Filter
      </h1>
      <p class="mt-3 text-[15px] leading-relaxed text-body">
        Select which platforms you want to check cookies for. When the target filter is enabled,
        cookie imports and folder scans will <span class="font-semibold text-forest">only check cookies belonging to your added platforms</span>,
        discarding all other unwanted domains and trackers.
      </p>
    </header>

    <!-- Target Filter Control & Custom Domains Panel -->
    <div class="mt-6 rounded-panel border border-line bg-panel p-5 shadow-sm text-left">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-line">
        <div>
          <div class="flex items-center gap-2">
            <span class="grid size-7 place-items-center rounded-field bg-sand text-green" aria-hidden="true">
              <IconShieldCheck :size="16" />
            </span>
            <h2 class="text-[15px] font-bold text-forest">
              Target Validation Filter
            </h2>
          </div>
          <p class="mt-1 text-[12px] text-muted">
            {{
              filterEnabled
                ? `Active: Scanning only ${addedPlatformNames.length + customSites.length} platforms (${activeDomains.length} domains)`
                : 'Disabled: Scanning all cookies from every domain (unfiltered)'
            }}
          </p>
        </div>

        <div class="flex items-center gap-3">
          <label class="relative inline-flex items-center cursor-pointer">
            <input
              v-model="filterEnabled"
              type="checkbox"
              class="sr-only peer"
              aria-label="Toggle target validation filter"
            >
            <div
              class="w-11 h-6 bg-sand-deep peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-line after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green"
            />
            <span class="ml-2.5 text-[13px] font-bold text-forest">
              {{ filterEnabled ? 'Filter Enabled' : 'Filter Disabled' }}
            </span>
          </label>
        </div>
      </div>

      <!-- Add Custom Platform / Domain -->
      <div class="mt-4 pt-1">
        <div class="flex items-center justify-between mb-1.5">
          <label class="text-[12px] font-bold text-forest">Add Custom Platform Domain</label>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-bold rounded-field bg-green text-cream hover:bg-green/90 transition-colors cursor-pointer shadow-xs"
            @click="showAddModal = true"
          >
            <IconSparkles :size="13" />
            <span>⚡ Auto-Detect &amp; Recipe Studio</span>
          </button>
        </div>
        <div class="flex flex-col sm:flex-row gap-2">
          <div class="flex-1">
            <input
              v-model="newCustomDomain"
              type="text"
              placeholder="e.g. crunchyroll.com, internal-crm.net, myaccount.io"
              class="w-full rounded-field border border-line bg-cream px-3 py-2 text-[13px] text-forest placeholder:text-muted focus:outline-none focus:border-green"
              @keydown.enter.prevent="handleAddCustom"
            >
            <p v-if="customDomainError" class="mt-1 text-[11px] text-danger font-semibold">
              {{ customDomainError }}
            </p>
          </div>
          <button
            type="button"
            class="rounded-field bg-green px-4 py-2 text-[13px] font-bold text-white hover:bg-forest transition-colors cursor-pointer shrink-0"
            @click="handleAddCustom"
          >
            + Add Domain
          </button>
        </div>

        <!-- Custom Domain Badges -->
        <div v-if="customSites.length" class="mt-3 flex flex-wrap items-center gap-2">
          <span class="text-[11px] font-semibold text-muted">Custom added domains:</span>
          <span
            v-for="custom in customSites"
            :key="custom"
            class="inline-flex items-center gap-1.5 rounded-full bg-forest text-cream px-3 py-1 text-[12px] font-semibold"
          >
            <span>{{ custom }}</span>
            <button
              type="button"
              class="text-cream/70 hover:text-white cursor-pointer"
              title="Remove domain"
              @click="removeCustomSite(custom)"
            >
              ×
            </button>
          </span>
        </div>
      </div>

      <!-- Quick Action Platform Toolbar -->
      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line/60 text-[12px]">
        <span class="font-semibold text-muted">
          {{ addedPlatformNames.length }} of {{ PLATFORMS.length }} catalog platforms selected
        </span>
        <div class="flex items-center gap-2.5">
          <button
            type="button"
            class="text-green font-bold hover:underline cursor-pointer"
            @click="selectAllPlatforms"
          >
            Select All
          </button>
          <span class="text-line">|</span>
          <button
            type="button"
            class="text-danger font-bold hover:underline cursor-pointer"
            @click="deselectAllPlatforms"
          >
            Deselect All
          </button>
          <span class="text-line">|</span>
          <button
            type="button"
            class="text-muted font-bold hover:underline cursor-pointer"
            @click="resetToDefaults"
          >
            Reset to Popular
          </button>
        </div>
      </div>
    </div>

    <!-- Category Filter Tabs -->
    <div class="mt-8 flex flex-wrap gap-2 border-b border-line pb-4">
      <button
        @click="activeCategory = 'all'"
        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-bold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-green cursor-pointer"
        :class="activeCategory === 'all'
          ? 'bg-green text-white shadow-sm'
          : 'bg-panel border border-line text-muted hover:text-body'"
      >
        <IconLayers :size="14" />
        All
        <span
          class="rounded-full px-1.5 py-0.25 text-[10px] font-semibold"
          :class="activeCategory === 'all' ? 'bg-white/20 text-white' : 'bg-sand text-ink2'"
        >
          {{ getCategoryCount('all') }}
        </span>
      </button>

      <button
        v-for="(info, key) in CATEGORY_LABELS"
        :key="key"
        @click="activeCategory = key"
        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-bold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-green cursor-pointer"
        :class="activeCategory === key
          ? 'bg-green text-white shadow-sm'
          : 'bg-panel border border-line text-muted hover:text-body'"
      >
        <IconMessageSquare v-if="key === 'social'" :size="14" />
        <IconBrain v-else-if="key === 'ai'" :size="14" />
        <IconTv v-else-if="key === 'streaming'" :size="14" />
        <IconGamepad2 v-else-if="key === 'gaming'" :size="14" />
        <IconCpu v-else-if="key === 'productivity'" :size="14" />
        <IconCreditCard v-else-if="key === 'commerce'" :size="14" />
        <IconSearch v-else-if="key === 'seo'" :size="14" />

        {{ info.label }}
        <span
          class="rounded-full px-1.5 py-0.25 text-[10px] font-semibold"
          :class="activeCategory === key ? 'bg-white/20 text-white' : 'bg-sand text-ink2'"
        >
          {{ getCategoryCount(key) }}
        </span>
      </button>
    </div>

    <!-- Platforms Grid with Interactive Add/Remove Toggle -->
    <div class="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="p in filteredPlatforms"
        :key="p.name"
        class="flex flex-col rounded-card border bg-panel p-4 transition-all hover:shadow-sm"
        :class="
          isPlatformAdded(p.name)
            ? 'border-green ring-1 ring-green/30 bg-ok-tile/10'
            : 'border-line hover:border-line-warm opacity-85'
        "
      >
        <div class="flex items-center gap-2">
          <h2 class="text-[15px] font-bold text-forest">{{ p.name }}</h2>
          <span class="ml-auto">
            <StatusBadge
              v-if="p.supported"
              :tone="tone[p.reliability]"
              :label="badgeLabel[p.reliability]"
            />
            <span
              v-else
              class="inline-flex items-center gap-1 rounded bg-sand px-2 py-0.5 text-[10px] font-bold text-muted border border-line"
            >
              <span class="size-1 bg-muted rounded-full" />
              Planned
            </span>
          </span>
        </div>

        <p class="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted">
          <span v-for="s in p.sites" :key="s">{{ s }}</span>
        </p>

        <!-- Category badge inside card -->
        <div v-if="activeCategory === 'all'" class="mt-2.5">
          <span class="inline-flex items-center gap-1 rounded bg-sand/60 border border-line/55 px-1.5 py-0.5 text-[9px] font-bold text-muted uppercase tracking-wider">
            <IconMessageSquare v-if="p.category === 'social'" :size="9" />
            <IconBrain v-else-if="p.category === 'ai'" :size="9" />
            <IconTv v-else-if="p.category === 'streaming'" :size="9" />
            <IconGamepad2 v-else-if="p.category === 'gaming'" :size="9" />
            <IconCpu v-else-if="p.category === 'productivity'" :size="9" />
            <IconCreditCard v-else-if="p.category === 'commerce'" :size="9" />
            <IconSearch v-else-if="p.category === 'seo'" :size="9" />
            {{ CATEGORY_LABELS[p.category].label }}
          </span>
        </div>

        <!-- Extracted Fields list -->
        <div class="mt-3 flex flex-wrap gap-1.5">
          <span
            v-for="f in p.fields"
            :key="f"
            class="rounded bg-sand px-2 py-0.5 text-[11px] font-semibold text-ink2 border border-line/30"
          >{{ f }}</span>
        </div>

        <!-- Interactive Platform Target Toggle Button -->
        <div class="mt-4 pt-3 border-t border-line/60 flex items-center justify-between">
          <span class="text-[11px] text-muted">Validation status:</span>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-field px-3 py-1 text-[12px] font-bold transition-colors cursor-pointer"
            :class="
              isPlatformAdded(p.name)
                ? 'bg-green text-white hover:bg-forest'
                : 'bg-sand text-body border border-line hover:border-forest/40 hover:text-forest'
            "
            @click="togglePlatform(p.name)"
          >
            <IconCheck v-if="isPlatformAdded(p.name)" :size="13" />
            <IconPlus v-else :size="13" />
            <span>{{ isPlatformAdded(p.name) ? 'Target Added' : 'Add Target' }}</span>
          </button>
        </div>
      </div>
    </div>

    <p class="mt-8 max-w-2xl text-[13px] leading-relaxed text-muted">
      Enrichers read only account info the account holder can already see, and are best-effort —
      a field a platform doesn't expose is simply omitted. Implemented platforms use dedicated browser drivers to retrieve status, while Planned platforms currently fall back to generic page headers. See
      <span class="font-mono text-body">docs/PLATFORMS.md</span> for sources and per-platform notes.
    </p>

    <PlatformsAddWebsiteModal
      v-if="showAddModal"
      @close="showAddModal = false"
      @saved="onRecipeSaved"
    />
  </UiContainer>
</template>
