import { useLocalStorage } from '@vueuse/core'
import { PLATFORMS, type PlatformInfo } from '~/data/platforms'
import { isDomainAllowed } from '#shared/utils/platform-filter'

const DEFAULT_PLATFORMS = [
  'YouTube',
  'Netflix',
  'Spotify',
  'TikTok',
  'Reddit',
  'Instagram',
  'X / Twitter',
  'Twitter Ads',
  'Discord',
  'Steam',
  'Minecraft',
  'GOG',
  'HoYoLAB',
  'GitHub',
  'Microsoft',
  'Cursor',
  'ChatGPT',
  'Claude',
  'Grok',
  'Kick',
  'Twitch',
  'Kimi',
  'OpenRouter',
  'Booking',
  'Facebook',
  'Amazon',
  'Trustpilot',
  'Loaded',
  'Airbnb',
  'TradingView',
  'PayPal',
  'Ahrefs',
  'Semrush',
  'Moz',
  'Similarweb',
  'SpyFu',
  'SE Ranking',
  'Ubersuggest',
  'Majestic',
  'Mangools',
  'Serpstat',
]

const CURRENT_FILTER_VERSION = 'v7_seo_platforms'

/**
 * Manages user-selected and custom-added platforms for targeted cookie validation.
 * Persisted in localStorage so selections persist across sessions.
 */
export function usePlatformFilter() {
  // Default to false so all imported cookies are validated unless explicitly filtered
  const filterEnabled = useLocalStorage<boolean>('cc:platform_filter_enabled', false)
  const addedPlatformNames = useLocalStorage<string[]>('cc:added_platform_names', [...DEFAULT_PLATFORMS])
  const customSites = useLocalStorage<string[]>('cc:custom_platform_sites', [])
  const filterVersion = useLocalStorage<string>('cc:platform_filter_version', '')

  // Auto-migration: ensure newly introduced platforms are merged into existing users' selections
  if (import.meta.client) {
    if (filterVersion.value !== CURRENT_FILTER_VERSION) {
      const current = new Set(addedPlatformNames.value || [])
      let changed = false
      for (const p of DEFAULT_PLATFORMS) {
        if (!current.has(p)) {
          current.add(p)
          changed = true
        }
      }
      if (changed) {
        addedPlatformNames.value = Array.from(current)
      }
      filterVersion.value = CURRENT_FILTER_VERSION
    }
  }

  /** All domains belonging to the user's active added platforms + custom domains. */
  const activeDomains = computed<string[]>(() => {
    const domains = new Set<string>()

    const addedSet = new Set(addedPlatformNames.value)
    for (const platform of PLATFORMS) {
      if (addedSet.has(platform.name)) {
        for (const site of platform.sites) {
          domains.add(site.toLowerCase().trim().replace(/^\./, ''))
        }
      }
    }

    for (const custom of customSites.value) {
      const clean = custom.toLowerCase().trim().replace(/^\./, '')
      if (clean) domains.add(clean)
    }

    return Array.from(domains)
  })

  function isPlatformAdded(name: string): boolean {
    return addedPlatformNames.value.includes(name)
  }

  function addPlatform(name: string): void {
    if (!addedPlatformNames.value.includes(name)) {
      addedPlatformNames.value = [...addedPlatformNames.value, name]
    }
  }

  function removePlatform(name: string): void {
    addedPlatformNames.value = addedPlatformNames.value.filter((n) => n !== name)
  }

  function togglePlatform(name: string): void {
    if (isPlatformAdded(name)) {
      removePlatform(name)
    } else {
      addPlatform(name)
    }
  }

  function selectAllPlatforms(): void {
    addedPlatformNames.value = PLATFORMS.map((p) => p.name)
  }

  function deselectAllPlatforms(): void {
    addedPlatformNames.value = []
  }

  function resetToDefaults(): void {
    addedPlatformNames.value = [...DEFAULT_PLATFORMS]
    customSites.value = []
    filterEnabled.value = true
  }

  function addCustomSite(rawDomain: string): boolean {
    const clean = rawDomain.toLowerCase().trim().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/.*$/, '').replace(/^\./, '')
    if (!clean || !clean.includes('.')) return false

    if (!customSites.value.includes(clean)) {
      customSites.value = [...customSites.value, clean]
      return true
    }
    return false
  }

  function removeCustomSite(domain: string): void {
    const clean = domain.toLowerCase().trim()
    customSites.value = customSites.value.filter((d) => d.toLowerCase().trim() !== clean)
  }

  function matchesFilter(cookieDomain: string): boolean {
    if (!filterEnabled.value) return true
    return isDomainAllowed(cookieDomain, activeDomains.value)
  }

  return {
    filterEnabled,
    addedPlatformNames,
    customSites,
    activeDomains,
    isPlatformAdded,
    addPlatform,
    removePlatform,
    togglePlatform,
    selectAllPlatforms,
    deselectAllPlatforms,
    resetToDefaults,
    addCustomSite,
    removeCustomSite,
    matchesFilter,
  }
}
