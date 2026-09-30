<script setup lang="ts">
/**
 * Collapsible list of lines that could not be parsed. Invalid lines never abort an
 * import; they are surfaced here so the user can inspect them.
 * Snippets are truncated and sanitized to ensure no raw cookie credentials leak.
 */
const { issues } = useCookieAnalysis()
const open = ref(false)

const MAX_DISPLAYED_ISSUES = 60
const visibleIssues = computed(() => issues.value.slice(0, MAX_DISPLAYED_ISSUES))
const remainingCount = computed(() => Math.max(0, issues.value.length - MAX_DISPLAYED_ISSUES))
</script>

<template>
  <section v-if="issues.length" class="rounded-panel border border-danger/30 bg-panel">
    <button
      type="button"
      class="flex w-full items-center gap-2 px-4 py-3 text-left cursor-pointer"
      :aria-expanded="open"
      @click="open = !open"
    >
      <IconTriangleAlert :size="16" class="shrink-0 text-danger" aria-hidden="true" />
      <span class="text-[13px] font-bold text-forest">
        {{ issues.length.toLocaleString() }} line{{ issues.length === 1 ? '' : 's' }} could not be parsed
      </span>
      <span class="text-[12px] text-muted">
        (malformed format or invalid token syntax)
      </span>
      <IconChevronDown
        :size="16"
        class="ml-auto text-muted transition-transform"
        :class="open ? '' : '-rotate-90'"
        aria-hidden="true"
      />
    </button>

    <div v-show="open" class="max-h-72 overflow-y-auto border-t border-line">
      <ul class="divide-y divide-line">
        <li v-for="(issue, i) in visibleIssues" :key="i" class="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-[12px]">
          <span class="font-mono text-muted">{{ issue.file }}{{ issue.lineNumber ? `:${issue.lineNumber}` : '' }}</span>
          <span class="font-semibold text-danger">{{ issue.reason }}</span>
          <code class="w-full truncate font-mono text-[11px] text-body bg-sand/60 px-1.5 py-0.5 rounded">{{ issue.snippet }}</code>
        </li>
        <li v-if="remainingCount > 0" class="px-4 py-2.5 text-[12px] font-medium text-muted bg-sand/30">
          ... and {{ remainingCount.toLocaleString() }} more diagnostic issue{{ remainingCount === 1 ? '' : 's' }} recorded.
        </li>
      </ul>
    </div>
  </section>
</template>
