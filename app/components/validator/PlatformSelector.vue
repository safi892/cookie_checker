<script setup lang="ts">
import { PLATFORMS, CATEGORY_LABELS } from '~/data/platforms'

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

const isExpanded = ref(false)
const newCustomDomain = ref('')
const customDomainError = ref('')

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

const popularPlatforms = [
  'YouTube',
  'Netflix',
  'Spotify',
  'ChatGPT',
  'Claude',
  'Kimi',
  'OpenRouter',
  'TikTok',
  'Reddit',
  'Instagram',
  'X / Twitter',
  'Discord',
  'Steam',
  'GitHub',
  'Airbnb',
  'TradingView',
  'Ahrefs',
  'Semrush',
  'Moz',
]
</script>

<template>
  <div class="rounded-panel border border-line bg-panel p-4 text-left shadow-sm">
    <!-- Top Header & Filter Mode Toggle -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-center gap-2">
        <span class="grid size-7 place-items-center rounded-field bg-sand text-green" aria-hidden="true">
          <IconShieldCheck :size="16" />
        </span>
        <div>
          <h2 class="text-[13px] font-bold text-forest">
            Targeted Platforms
          </h2>
          <p class="text-[12px] text-muted">
            {{
              filterEnabled
                ? `Only checking cookies for ${addedPlatformNames.length + customSites.length} selected platforms (${activeDomains.length} domains)`
                : 'Checking all cookies regardless of platform (unfiltered mode)'
            }}
          </p>
        </div>
      </div>

      <!-- Mode Toggle Switch -->
      <div class="flex items-center gap-2">
        <label class="relative inline-flex items-center cursor-pointer">
          <input
            v-model="filterEnabled"
            type="checkbox"
            class="sr-only peer"
            aria-label="Filter by added platforms"
          >
          <div
            class="w-9 h-5 bg-sand-deep peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white dark:peer-checked:after:border-forest after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white dark:after:bg-forest after:border-line after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-green"
          />
          <span class="ml-2 whitespace-nowrap text-[12px] font-bold text-forest">
            {{ filterEnabled ? 'Only Added Platforms' : 'Check All' }}
          </span>
        </label>

        <button
          type="button"
          class="rounded-field border border-line bg-cream px-2.5 py-1 text-[11px] font-bold whitespace-nowrap text-forest hover:border-forest/40 cursor-pointer ml-2"
          @click="isExpanded = !isExpanded"
        >
          {{ isExpanded ? 'Hide Manager' : 'Manage Platforms' }}
        </button>
      </div>
    </div>

    <!-- Active Platforms Chips Preview -->
    <div v-if="filterEnabled" class="mt-3 flex flex-wrap items-center gap-1.5 pt-2 border-t border-line/60">
      <span class="text-[11px] font-semibold text-muted mr-1">Active:</span>

      <!-- Popular Quick-Toggle Chips -->
      <button
        v-for="name in popularPlatforms"
        :key="name"
        type="button"
        class="inline-flex cursor-pointer items-center gap-1 rounded-cell border px-2.5 py-1 text-[11px] font-semibold transition-colors"
        :class="
          isPlatformAdded(name)
            ? 'border-green/40 bg-green/10 text-green'
            : 'border-transparent bg-sand/60 text-muted hover:border-line'
        "
        @click="togglePlatform(name)"
      >
        <span class="lamp size-1.5" :class="isPlatformAdded(name) ? 'lamp-sign' : 'lamp-neutral'" />
        {{ name }}
      </button>

      <!-- Custom Domain Tags -->
      <span
        v-for="custom in customSites"
        :key="custom"
        class="inline-flex items-center gap-1 rounded-cell bg-forest text-cream px-2.5 py-0.5 text-[11px] font-semibold"
      >
        <span>{{ custom }}</span>
        <button
          type="button"
          class="text-cream/70 hover:text-cream cursor-pointer ml-0.5"
          title="Remove custom domain"
          @click="removeCustomSite(custom)"
        >
          ×
        </button>
      </span>

      <span v-if="addedPlatformNames.length > popularPlatforms.length" class="text-[11px] text-muted font-medium ml-1">
        +{{ addedPlatformNames.length - popularPlatforms.filter(isPlatformAdded).length }} more
      </span>
    </div>

    <!-- Expanded Platform & Domain Management Drawer -->
    <div v-if="isExpanded" class="mt-4 rounded-field border border-line bg-sand/30 p-3 text-left">
      <!-- Custom Domain Addition Bar -->
      <div class="mb-3 flex flex-col sm:flex-row gap-2">
        <div class="flex-1">
          <input
            v-model="newCustomDomain"
            type="text"
            placeholder="Add custom domain (e.g. crunchyroll.com, myapp.org)"
            class="w-full rounded-field border border-line bg-panel px-3 py-1.5 text-[12px] text-forest placeholder:text-muted focus:outline-none focus:border-green"
            @keydown.enter.prevent="handleAddCustom"
          >
          <p v-if="customDomainError" class="mt-1 text-[12px] text-danger">
            {{ customDomainError }}
          </p>
        </div>
        <button
          type="button"
          class="rounded-field bg-green px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer shrink-0"
          @click="handleAddCustom"
        >
          + Add Domain
        </button>
      </div>

      <!-- Quick Action Buttons -->
      <div class="flex items-center justify-between pb-2 border-b border-line/60 text-[11px]">
        <span class="font-bold text-forest">Supported Platform Catalog</span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="text-green font-bold hover:underline cursor-pointer"
            @click="selectAllPlatforms"
          >
            Select All
          </button>
          <span>·</span>
          <button
            type="button"
            class="text-danger font-bold hover:underline cursor-pointer"
            @click="deselectAllPlatforms"
          >
            Deselect All
          </button>
          <span>·</span>
          <button
            type="button"
            class="text-muted font-bold hover:underline cursor-pointer"
            @click="resetToDefaults"
          >
            Reset
          </button>
        </div>
      </div>

      <!-- Checkbox Grid of All Platforms -->
      <div class="mt-2.5 max-h-56 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pr-1">
        <label
          v-for="p in PLATFORMS"
          :key="p.name"
          class="flex items-center gap-2 text-[12px] rounded p-1.5 hover:bg-panel cursor-pointer transition-colors"
          :class="isPlatformAdded(p.name) ? 'font-bold text-forest' : 'text-body'"
        >
          <input
            type="checkbox"
            :checked="isPlatformAdded(p.name)"
            class="size-3.5 rounded border-line text-green focus:ring-green"
            @change="togglePlatform(p.name)"
          >
          <span class="truncate">{{ p.name }}</span>
        </label>
      </div>
    </div>
  </div>
</template>
