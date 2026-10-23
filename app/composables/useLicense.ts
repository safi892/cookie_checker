import { ref, computed } from 'vue'

export interface LicenseSessionData {
  key: string
  clientName: string
  plan: string
  hwid: string
  token: string
  expiresAt: string | null
  lastVerifiedAt: number
}

const STORAGE_KEY = 'cookie_validator_license_v1'
const DEV_HWID_KEY = 'cookie_validator_dev_hwid_v1'

const isLicensed = ref(false)
const isChecking = ref(true)
const isActivating = ref(false)
const hwid = ref('')
const licenseData = ref<LicenseSessionData | null>(null)
const errorMessage = ref('')
const needsRebind = ref(false)
const isTauriEnv = ref(false)
const showLicenseModal = ref(false)

function getLicenseServerUrl(): string {
  if (import.meta.client) {
    const custom = localStorage.getItem('cookie_validator_server_url')
    if (custom && custom.trim() && !custom.includes('localhost:3001')) {
      return custom.trim().replace(/\/+$/, '')
    }
  }
  const config = useRuntimeConfig()
  const configured = (config.public?.licenseServerUrl as string) || ''
  if (configured && configured.trim()) return configured.trim().replace(/\/+$/, '')

  // Default to live Vercel license server
  return 'https://key-dashboard-rouge.vercel.app'
}


export function useLicense() {
  const daysRemaining = computed(() => {
    if (!licenseData.value) return 0
    if (!licenseData.value.expiresAt) return 9999 // Lifetime
    const exp = new Date(licenseData.value.expiresAt).getTime()
    const diff = exp - Date.now()
    if (diff <= 0) return 0
    return Math.ceil(diff / (1000 * 60 * 60 * 24))
  })

  const remainingFormatted = computed(() => {
    if (!licenseData.value) return ''
    if (!licenseData.value.expiresAt) return 'Lifetime'
    const exp = new Date(licenseData.value.expiresAt).getTime()
    const diff = exp - Date.now()
    if (diff <= 0) return 'Expired'
    const days = Math.floor(diff / (1000 * 60 * 60 * 24))
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))

    if (days > 0) return `${days}d ${hours}h left`
    if (hours > 0) return `${hours}h ${minutes}m left`
    if (minutes > 0) return `${minutes}m left`
    return '< 1m left'
  })

  const displayToken = computed(() => {
    const k = licenseData.value?.key
    if (!k) return 'No Token'
    if (k.length > 12) {
      return `${k.slice(0, 7)}•••${k.slice(-4)}`
    }
    return k
  })

  const isExpired = computed(() => {
    if (!licenseData.value?.expiresAt) return false
    return new Date(licenseData.value.expiresAt).getTime() <= Date.now()
  })

  /**
   * Extract permanent HWID across Windows, macOS, or development fallback
   */
  async function resolveHwid(): Promise<string> {
    if (hwid.value) return hwid.value

    // Check Tauri environment
    if (import.meta.client && (window as any).__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import('@tauri-apps/api/core')
        const detected = await invoke<string>('get_device_hwid')
        if (detected && typeof detected === 'string' && detected.trim()) {
          hwid.value = detected.trim().toUpperCase()
          isTauriEnv.value = true
          return hwid.value
        }
      } catch (err) {
        console.warn('[License] Tauri get_device_hwid call failed, falling back:', err)
      }
    }

    // Web / Dev mode fallback (persisted in localStorage)
    if (import.meta.client) {
      let storedDevId = localStorage.getItem(DEV_HWID_KEY)
      if (!storedDevId) {
        const array = new Uint8Array(6)
        crypto.getRandomValues(array)
        const hex = Array.from(array, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
        storedDevId = `DEV-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`
        localStorage.setItem(DEV_HWID_KEY, storedDevId)
      }
      hwid.value = storedDevId
      return hwid.value
    }

    return 'DEV-UNKNOWN-HWID'
  }

  /**
   * Initializes license state on application boot
   */
  async function initLicense() {
    isChecking.value = true
    errorMessage.value = ''
    needsRebind.value = false

    try {
      await resolveHwid()

      if (!import.meta.client) return

      // First check native hardware-locked Rust encrypted storage
      if ((window as any).__TAURI_INTERNALS__) {
        try {
          const { invoke } = await import('@tauri-apps/api/core')
          const nativeSession = await invoke<any>('get_native_license_status')
          if (nativeSession && nativeSession.key) {
            const session: LicenseSessionData = {
              key: nativeSession.key,
              clientName: nativeSession.client_name || 'Client',
              plan: nativeSession.plan || '30d',
              hwid: nativeSession.hwid,
              token: nativeSession.token,
              expiresAt: nativeSession.expires_at,
              lastVerifiedAt: Date.now(),
            }
            licenseData.value = session
            isLicensed.value = true
            isChecking.value = false
            return
          }
        } catch (err) {
          console.warn('[License] Native status check fallback:', err)
        }
      }

      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) {
        isLicensed.value = false
        return
      }

      const parsed: LicenseSessionData = JSON.parse(raw)
      if (!parsed?.token || !parsed?.key) {
        localStorage.removeItem(STORAGE_KEY)
        isLicensed.value = false
        return
      }

      // Purge stale local dummy tokens so the app communicates with the real dashboard
      if (parsed.token?.startsWith('LOCAL-')) {
        localStorage.removeItem(STORAGE_KEY)
        licenseData.value = null
        isLicensed.value = false
        return
      }

      // Check client-side expiration
      if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() <= Date.now()) {
        isLicensed.value = false
        errorMessage.value = 'Your license key has expired. Please enter a renewed key.'
        return
      }

      // Device binding.
      // Sessions activated while `get_device_hwid` was still ACL-denied are bound to a random
      // per-install "DEV-" id, and their token is cryptographically signed for that id: it can
      // never be re-bound to this machine's hardware without a new activation. Keep such a
      // session running (verifyLicense still checks it against its own binding) instead of
      // locking the user out of a paid licence; surface it so they can re-activate.
      const boundHwid = parsed.hwid?.toUpperCase()
      if (boundHwid && hwid.value && boundHwid !== hwid.value.toUpperCase()) {
        if (!boundHwid.startsWith('DEV-')) {
          isLicensed.value = false
          errorMessage.value = 'License is bound to another hardware profile.'
          return
        }
        needsRebind.value = true
      }

      licenseData.value = parsed
      isLicensed.value = true

      // Trigger silent background verification if more than 2 hours since last check
      const twoHoursMs = 2 * 60 * 60 * 1000
      if (Date.now() - (parsed.lastVerifiedAt || 0) > twoHoursMs) {
        verifyLicense().catch(() => {
          // Ignore network errors during silent background check
        })
      }
    } catch {
      isLicensed.value = false
    } finally {
      isChecking.value = false
    }
  }

  /**
   * Activates a license key with the server
   */
  async function activateLicense(key: string, customServerUrl?: string): Promise<{ success: boolean; message: string }> {
    const cleanKey = key.trim().toUpperCase()
    if (!cleanKey) {
      errorMessage.value = 'Please enter a valid license key.'
      return { success: false, message: errorMessage.value }
    }

    isActivating.value = true
    errorMessage.value = ''

    try {
      const activeHwid = await resolveHwid()
      const serverBase = (customServerUrl || getLicenseServerUrl()).replace(/\/+$/, '')

      if (customServerUrl && import.meta.client) {
        localStorage.setItem('cookie_validator_server_url', customServerUrl.trim())
      }

      if (!serverBase) {
        throw new Error('License server URL is not configured. Please set your License Server URL (e.g. http://localhost:3001).')
      }

      const res = await $fetch<{
        success: boolean
        token: string
        clientName: string
        plan: string
        expiresAt: string | null
        message?: string
      }>(`${serverBase}/api/license/activate`, {
        method: 'POST',
        body: {
          key: cleanKey,
          hwid: activeHwid,
          deviceName: typeof navigator !== 'undefined' ? navigator.userAgent : 'DesktopApp',
        },
      })

      if (res.success && res.token) {
        const session: LicenseSessionData = {
          key: cleanKey,
          clientName: res.clientName || 'Client',
          plan: res.plan || '30d',
          hwid: activeHwid,
          token: res.token,
          expiresAt: res.expiresAt,
          lastVerifiedAt: Date.now(),
        }

        if (import.meta.client) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(session))

          // Encrypt and persist session in native Rust enclave
          if ((window as any).__TAURI_INTERNALS__) {
            try {
              const { invoke } = await import('@tauri-apps/api/core')
              await invoke('set_native_license', {
                key: cleanKey,
                token: res.token,
              })
            } catch (err) {
              console.warn('[License] Native license encryption:', err)
            }
          }
        }

        licenseData.value = session
        isLicensed.value = true
        needsRebind.value = false
        return { success: true, message: res.message || 'License activated successfully!' }
      }

      throw new Error('Activation failed. Please check your license key.')
    } catch (err: any) {
      const msg = err?.data?.statusMessage || err?.statusMessage || err?.message || 'Failed to activate license.'
      errorMessage.value = msg
      return { success: false, message: msg }
    } finally {
      isActivating.value = false
    }
  }

  /**
   * Silent background verification check
   */
  async function verifyLicense(): Promise<boolean> {
    if (!licenseData.value?.key || !licenseData.value?.token) return false
    const serverBase = getLicenseServerUrl()
    if (!serverBase) return true // In local mode, bypass remote verify

    try {
      // Verify the session against the hardware id its token was issued for, not whatever this
      // machine reports now: a re-resolved id would make the licence server reject a session it
      // previously accepted and purge it.
      const activeHwid = licenseData.value.hwid || (await resolveHwid())
      const res = await $fetch<{ valid: boolean; clientName?: string; expiresAt?: string | null }>(
        `${serverBase}/api/license/verify`,
        {
          method: 'POST',
          body: {
            key: licenseData.value.key,
            hwid: activeHwid,
          },
        }
      )

      if (res.valid) {
        licenseData.value.lastVerifiedAt = Date.now()
        if (res.expiresAt !== undefined) {
          licenseData.value.expiresAt = res.expiresAt
        }
        if (import.meta.client) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(licenseData.value))
        }
        return true
      }

      throw new Error('License is no longer valid.')
    } catch (err: any) {
      if (err?.statusCode === 403 || err?.statusCode === 404) {
        // Explicit revocation by admin -> lock app immediately
        isLicensed.value = false
        errorMessage.value = err?.data?.statusMessage || 'License has been revoked or expired.'
        if (import.meta.client) {
          localStorage.removeItem(STORAGE_KEY)
        }
        return false
      }
      // If network unreachable, retain grace period
      return true
    }
  }

  function clearLicense() {
    isLicensed.value = false
    licenseData.value = null
    if (import.meta.client) {
      localStorage.removeItem(STORAGE_KEY)
      if ((window as any).__TAURI_INTERNALS__) {
        import('@tauri-apps/api/core')
          .then(({ invoke }) => invoke('clear_native_license'))
          .catch(() => {})
      }
    }
  }

  return {
    isLicensed,
    isChecking,
    isActivating,
    showLicenseModal,
    hwid,
    licenseData,
    errorMessage,
    daysRemaining,
    remainingFormatted,
    displayToken,
    isExpired,
    isTauriEnv,
    needsRebind,
    getLicenseServerUrl,
    initLicense,
    activateLicense,
    verifyLicense,
    clearLicense,
  }
}
