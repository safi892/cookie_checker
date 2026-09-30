import type { ProxyItem } from '#shared/types/proxy'

export function useProxyPool() {
  const proxies = useState<ProxyItem[]>('cc:proxyPoolList', () => [])
  const poolEnabled = useState<boolean>('cc:proxyPoolEnabled', () => false)
  const workingOnly = useState<boolean>('cc:proxyPoolWorkingOnly', () => true)
  const validating = useState<boolean>('cc:proxyPoolValidating', () => false)
  const importing = useState<boolean>('cc:proxyPoolImporting', () => false)
  const progressText = useState<string>('cc:proxyPoolProgress', () => '')
  const error = useState<string>('cc:proxyPoolError', () => '')

  // Load from localStorage on client
  if (import.meta.client) {
    const saved = localStorage.getItem('cc:proxyPoolList')
    if (saved && proxies.value.length === 0) {
      try {
        proxies.value = JSON.parse(saved)
      } catch {
        // ignore parse error
      }
    }

    const savedEnabled = localStorage.getItem('cc:proxyPoolEnabled')
    if (savedEnabled !== null) {
      poolEnabled.value = savedEnabled === 'true'
    }

    watch(
      proxies,
      (val) => {
        try {
          localStorage.setItem('cc:proxyPoolList', JSON.stringify(val))
        } catch {
          // ignore storage quota
        }
      },
      { deep: true },
    )

    watch(poolEnabled, (val) => {
      localStorage.setItem('cc:proxyPoolEnabled', String(val))
    })
  }

  const workingProxies = computed(() => proxies.value.filter((p) => p.status === 'working'))
  const deadProxies = computed(() => proxies.value.filter((p) => p.status === 'dead'))
  const untestedProxies = computed(() => proxies.value.filter((p) => p.status === 'untested'))

  /**
   * URLs of proxies ready to be used by the validator.
   * If workingOnly is true, only returns validated working proxies.
   */
  const activeProxyUrls = computed<string[]>(() => {
    if (!poolEnabled.value) return []
    const source = workingOnly.value ? workingProxies.value : proxies.value
    return source.map((p) => p.fullUrl)
  })

  async function importFromText(text: string): Promise<number> {
    if (!text.trim()) return 0
    importing.value = true
    error.value = ''
    try {
      const res = await $fetch<{ ok: boolean; total: number; proxies: ProxyItem[] }>('/api/proxy/import', {
        method: 'POST',
        body: { text },
      })

      // Merge and deduplicate by fullUrl
      const existingUrls = new Set(proxies.value.map((p) => p.fullUrl.toLowerCase()))
      const newItems = res.proxies.filter((p) => !existingUrls.has(p.fullUrl.toLowerCase()))
      proxies.value = [...proxies.value, ...newItems]
      return newItems.length
    } catch (err: any) {
      error.value = err?.data?.statusMessage || err.message || 'Failed to import proxies from text.'
      throw err
    } finally {
      importing.value = false
    }
  }

  async function importFromFile(filePath: string): Promise<number> {
    const path = filePath.trim()
    if (!path) return 0
    importing.value = true
    error.value = ''
    try {
      const res = await $fetch<{ ok: boolean; total: number; proxies: ProxyItem[] }>('/api/proxy/import', {
        method: 'POST',
        body: { filePath: path },
      })

      const existingUrls = new Set(proxies.value.map((p) => p.fullUrl.toLowerCase()))
      const newItems = res.proxies.filter((p) => !existingUrls.has(p.fullUrl.toLowerCase()))
      proxies.value = [...proxies.value, ...newItems]
      return newItems.length
    } catch (err: any) {
      error.value = err?.data?.statusMessage || err.message || 'Failed to read proxy file.'
      throw err
    } finally {
      importing.value = false
    }
  }

  async function validatePool(concurrency = 10, timeoutMs = 6000): Promise<{ working: number; dead: number }> {
    if (proxies.value.length === 0 || validating.value) return { working: 0, dead: 0 }

    validating.value = true
    error.value = ''
    progressText.value = `Testing ${proxies.value.length} proxies...`

    // Mark all as testing
    proxies.value = proxies.value.map((p) => ({ ...p, status: 'testing' as const }))

    try {
      const res = await $fetch<{
        ok: boolean
        total: number
        workingCount: number
        deadCount: number
        results: ProxyItem[]
      }>('/api/proxy/validate-pool', {
        method: 'POST',
        body: {
          proxies: proxies.value,
          concurrency,
          timeoutMs,
        },
      })

      // Update in-place by matching id or fullUrl
      const resultMap = new Map(res.results.map((r) => [r.id, r]))
      proxies.value = proxies.value.map((p) => resultMap.get(p.id) || p)

      progressText.value = `Completed: ${res.workingCount} working, ${res.deadCount} dead.`
      return { working: res.workingCount, dead: res.deadCount }
    } catch (err: any) {
      error.value = err?.data?.statusMessage || err.message || 'Proxy validation failed.'
      proxies.value = proxies.value.map((p) =>
        p.status === 'testing' ? { ...p, status: 'untested' as const } : p,
      )
      throw err
    } finally {
      validating.value = false
    }
  }

  function removeDead(): void {
    proxies.value = proxies.value.filter((p) => p.status !== 'dead')
  }

  function removeProxy(id: string): void {
    proxies.value = proxies.value.filter((p) => p.id !== id)
  }

  function clearPool(): void {
    proxies.value = []
    error.value = ''
    progressText.value = ''
  }

  return {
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
    activeProxyUrls,
    importFromText,
    importFromFile,
    validatePool,
    removeDead,
    removeProxy,
    clearPool,
  }
}
