<script setup lang="ts">
/**
 * Realtime table of VALID sessions and the non-sensitive account details we
 * extracted from the current validation run. Historical SQLite rows live on the
 * dedicated Validated sessions page.
 */
const { validBundles, running } = useCookieValidation()

interface ValidRow {
  key: string
  site: string
  platform: string | null
  metadata: Record<string, unknown> | null
  cookieCount: number
}

const rows = computed<ValidRow[]>(() => {
  return validBundles.value.map((u) => ({
    key: u.id,
    site: u.site,
    platform: u.platform ?? null,
    metadata: u.metadata && Object.keys(u.metadata).length ? u.metadata : null,
    cookieCount: u.cookieCount,
  }))
})

const expanded = ref<Set<string>>(new Set())
function toggle(key: string) {
  const next = new Set(expanded.value)
  next.has(key) ? next.delete(key) : next.add(key)
  expanded.value = next
}

function label(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}
function isUrl(v: unknown): v is string {
  return typeof v === 'string' && /^https?:\/\//.test(v)
}
function display(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (v === null || v === undefined) return '—'
  if (typeof v === 'number') return v.toLocaleString('en-US')
  return String(v)
}
function metaEntries(m: Record<string, unknown> | null): [string, unknown][] {
  if (!m) return []
  return Object.entries(m).filter(([k, v]) => !k.startsWith('__') && v !== null && v !== undefined && v !== '')
}

const HIGHLIGHT = [
  'username', 'nickname', 'name', 'handle', 'accountName', 'email', 'plan',
  'country', 'followers', 'following', 'likes', 'videos', 'tweets', 'posts', 'views',
  'coins', 'robux', 'credits', 'balance', 'cc', 'games', 'friends', 'inbox', 'unread',
  'nitro', 'prime', 'wallet', 'storage', 'level', 'partner', 'affiliate', 'bio',
]
function chips(m: Record<string, unknown> | null): [string, unknown][] {
  const entries = metaEntries(m)
  const byKey = new Map(entries)
  const picked = HIGHLIGHT.filter((k) => byKey.has(k)).map((k) => [k, byKey.get(k)] as [string, unknown])
  return (picked.length ? picked : entries).slice(0, 6)
}
</script>

<template>
  <section aria-label="Valid sessions" class="rounded-panel border border-line bg-panel p-4">
    <div class="flex flex-wrap items-center gap-2">
      <IconShieldCheck :size="17" class="text-green" aria-hidden="true" />
      <h2 class="text-[15px] font-bold text-forest">Valid sessions &amp; account details</h2>
      <span class="rounded-cell bg-ok-tile px-2 py-0.5 text-[11px] font-bold text-ok">{{ rows.length }}</span>
      <span v-if="running" class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-green">
        <IconLoaderCircle :size="12" class="animate-spin" aria-hidden="true" /> extracting live…
      </span>
      <span class="ml-auto text-[11px] text-muted">Current validation run only</span>
    </div>

    <p v-if="!rows.length" class="mt-3 text-[13px] text-muted">
      No valid sessions yet. Import cookies — valid sessions and the account details we can extract
      will appear here in realtime.
    </p>

    <div v-else class="mt-3 max-h-[32rem] overflow-auto rounded-card border border-line">
      <table class="w-full min-w-[720px] border-collapse text-left text-[13px]">
        <thead>
          <tr class="sticky top-0 z-10 bg-sand/95 text-[11px] font-bold tracking-wide text-muted uppercase backdrop-blur-sm">
            <th scope="col" class="px-3 py-2.5">Platform</th>
            <th scope="col" class="px-3 py-2.5">Site</th>
            <th scope="col" class="px-3 py-2.5">Account details</th>
            <th scope="col" class="px-3 py-2.5">Session cookies</th>
            <th scope="col" class="px-3 py-2.5">Checked</th>
          </tr>
        </thead>
        <tbody class="rows-resolve">
          <template v-for="row in rows" :key="row.key">
            <tr class="border-t border-line align-top hover:bg-sand/30">
              <!-- Platform -->
              <td class="px-3 py-2.5">
                <span
                  v-if="row.platform && row.platform !== 'generic'"
                  class="rounded-cell bg-forest px-2 py-0.5 text-[11px] font-bold tracking-wide text-cream uppercase"
                >{{ row.platform }}</span>
                <span v-else class="text-muted">generic</span>
              </td>
              <!-- Site -->
              <td class="px-3 py-2.5">
                <span class="font-semibold text-forest">{{ row.site }}</span>
              </td>
              <!-- Account details (highlight chips) -->
              <td class="px-3 py-2.5">
                <div v-if="chips(row.metadata).length" class="flex flex-wrap items-center gap-1.5">
                  <span
                    v-for="[k, v] in chips(row.metadata)"
                    :key="k"
                    class="inline-flex items-center gap-1 rounded-cell bg-sand px-2 py-0.5 text-[11px]"
                  >
                    <span class="text-muted">{{ label(k) }}</span>
                    <span class="font-semibold text-forest">{{ display(v) }}</span>
                  </span>
                  <button
                    v-if="metaEntries(row.metadata).length > chips(row.metadata).length || metaEntries(row.metadata).length"
                    type="button"
                    class="inline-flex items-center gap-1 rounded-cell px-1.5 py-0.5 text-[11px] font-semibold text-green transition-colors hover:bg-ok-tile"
                    :aria-expanded="expanded.has(row.key)"
                    @click="toggle(row.key)"
                  >
                    <IconChevronDown :size="12" class="transition-transform" :class="expanded.has(row.key) ? '' : '-rotate-90'" aria-hidden="true" />
                    {{ expanded.has(row.key) ? 'hide fields' : `${metaEntries(row.metadata).length} account fields` }}
                  </button>
                </div>
                <span v-else class="text-muted">—</span>
              </td>
              <!-- Cookies -->
              <td class="px-3 py-2.5 tabular-nums text-body">{{ row.cookieCount }}</td>
              <!-- Checked -->
              <td class="px-3 py-2.5 whitespace-nowrap">
                <span class="inline-flex items-center gap-1 text-[11px] font-semibold text-green">
                  <span class="size-1.5 rounded-full bg-green" aria-hidden="true" /> just now
                </span>
              </td>
            </tr>

            <!-- Full metadata -->
            <tr v-if="expanded.has(row.key)" class="border-t border-line bg-cream/40">
              <td :colspan="5" class="px-3 py-3">
                <dl class="grid grid-cols-1 gap-x-6 gap-y-1 text-[12px] sm:grid-cols-2 lg:grid-cols-3">
                  <div v-for="[k, v] in metaEntries(row.metadata)" :key="k" class="flex gap-2">
                    <dt class="shrink-0 text-muted">{{ label(k) }}</dt>
                    <dd class="min-w-0 break-words font-medium text-forest">
                      <a v-if="isUrl(v)" :href="String(v)" target="_blank" rel="noopener noreferrer" class="text-green underline underline-offset-2">{{ v }}</a>
                      <template v-else>{{ display(v) }}</template>
                    </dd>
                  </div>
                </dl>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </section>
</template>
