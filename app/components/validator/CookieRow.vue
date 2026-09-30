<script setup lang="ts">
import type { CookieRecord } from '#shared/types/cookies'
import { localStatusDisplay } from '#shared/utils/status-display'
import { formatDate, formatRemaining } from '~/utils/format'
import { resolvePlatform } from '~/utils/platform'

/**
 * One cookie as a table row showing Platform badge and local metadata validation status (Valid, Expired, Session, Unknown).
 */
const props = defineProps<{ record: CookieRecord }>()

const { customSites } = usePlatformFilter()
const platform = computed(() => resolvePlatform(props.record.domain, customSites.value))

const local = computed(() => localStatusDisplay(props.record.localStatus))

const soon = computed(
  () =>
    props.record.localStatus === 'NOT_EXPIRED' &&
    props.record.daysRemaining !== null &&
    props.record.daysRemaining <= 7,
)
</script>

<template>
  <tr class="border-t border-line align-top transition-colors hover:bg-sand/40">
    <!-- Platform Badge (matches Validated Sessions style) -->
    <td class="px-3 py-2.5 whitespace-nowrap">
      <span
        class="inline-block rounded px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase"
        :class="
          platform.isKnown
            ? 'bg-forest text-cream'
            : 'bg-sand text-muted border border-line/60'
        "
      >
        {{ platform.name }}
      </span>
    </td>

    <!-- Domain + path + flags -->
    <td class="px-3 py-2.5">
      <span class="block font-semibold text-forest">{{ record.domain }}</span>
      <span class="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
        <span class="font-mono">{{ record.path }}</span>
        <span v-if="record.secure" class="inline-flex items-center gap-0.5" title="Secure">
          <IconLock :size="10" aria-hidden="true" />secure
        </span>
        <span v-if="record.httpOnly" class="inline-flex items-center gap-0.5" title="HttpOnly">
          <IconShield :size="10" aria-hidden="true" />httpOnly
        </span>
      </span>
    </td>

    <!-- Cookie name + masked value -->
    <td class="px-3 py-2.5">
      <span class="block font-semibold text-forest">{{ record.name }}</span>
      <span class="mt-1 block">
        <ValidatorCookieValue :value="record.value" :name="record.name" />
      </span>
    </td>

    <!-- Local status badge -->
    <td class="px-3 py-2.5">
      <ValidatorStatusBadge :tone="local.tone" :label="local.label" />
    </td>

    <!-- Expires (absolute) -->
    <td class="px-3 py-2.5 whitespace-nowrap text-body">
      <template v-if="record.localStatus === 'SESSION'">
        <span class="text-muted font-medium">Session (on browser close)</span>
      </template>
      <template v-else-if="record.expiresAt">
        {{ formatDate(record.expiresAt) }}
      </template>
      <template v-else>
        <span class="text-muted">Unknown</span>
      </template>
    </td>

    <!-- Remaining (relative) -->
    <td class="px-3 py-2.5 whitespace-nowrap tabular-nums">
      <span
        v-if="record.localStatus === 'EXPIRED'"
        class="font-semibold text-danger"
      >Expired</span>
      <span
        v-else-if="record.localStatus === 'NOT_EXPIRED'"
        :class="soon ? 'font-semibold text-danger' : 'text-body font-medium text-ok'"
      >{{ formatRemaining(record.daysRemaining) }}</span>
      <span v-else class="text-muted">—</span>
    </td>

    <!-- Source file -->
    <td class="px-3 py-2.5 text-[12px] text-muted truncate max-w-[160px]" :title="record.sources.join(', ')">
      {{ record.sources.join(', ') || '—' }}
    </td>
  </tr>
</template>
