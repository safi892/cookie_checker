<script setup lang="ts">
/**
 * Validation Hub:
 * - Current Validation: live browser pipeline testing the currently loaded cookies in real-time.
 * - Validation History: database of browser-verified sessions saved to SQLite from current and past runs.
 */
useSeoMeta({
  title: 'Session Validation & History — Cookie Session Validator',
  description:
    'Live browser validation pipeline and SQLite validation history of verified sessions with extracted account metadata.',
})

const route = useRoute()
const router = useRouter()

const { running, testableCount, validCount } = useCookieValidation()
const { records } = useCookieAnalysis()

const activeTab = ref<'current' | 'history'>(route.query.tab === 'history' ? 'history' : 'current')
const showBoth = ref(false)
const historyRef = ref<{ refresh: () => Promise<void>; total: number } | null>(null)

function setTab(tab: 'current' | 'history') {
  activeTab.value = tab
  showBoth.value = false
  router.replace({ query: { ...route.query, tab } })
}

watch(
  () => route.query.tab,
  (tab) => {
    if (tab === 'history') activeTab.value = 'history'
    else if (tab === 'current' || !tab) activeTab.value = 'current'
  },
)

// Auto-switch to current if a validation job starts
watch(running, (isRunning) => {
  if (isRunning) {
    setTab('current')
  } else {
    // When a job finishes, refresh the SQLite history table
    historyRef.value?.refresh()
  }
})

// Auto-refresh history when validCount increases
watch(validCount, () => {
  historyRef.value?.refresh()
})
</script>

<template>
  <UiContainer class="py-8 sm:py-10">
    <!-- The board: threads, how many are cleared, how many still board, the rate. -->
    <div class="mb-6 xl:hidden">
      <BoardBand />
    </div>

    <header class="max-w-3xl">
      <h1 class="sign-title text-[clamp(32px,4.8vw,46px)] text-forest">
        Validation &amp; session history
      </h1>
      <p class="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-body">
        Watch the <span class="font-semibold text-forest">current validation</span> pipeline clear the
        loaded sessions in real time, or read the
        <span class="font-semibold text-forest">validation history</span> of every browser-verified
        session in the local SQLite database.
      </p>
    </header>

    <!-- Navigation Tabs & View Toggle -->
    <div class="mt-6 flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="inline-flex rounded-field border border-line bg-panel p-1" role="tablist" aria-label="Validation Views">
        <!-- Current Validation Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'current' && !showBoth"
          class="relative inline-flex cursor-pointer items-center gap-2 rounded-cell px-4 py-2 text-[13px] font-bold transition-colors"
          :class="
            activeTab === 'current' && !showBoth
              ? 'bg-green text-cream'
              : 'text-body hover:bg-sand/60 hover:text-forest'
          "
          @click="setTab('current')"
        >
          <IconPlay :size="14" />
          <span>Current Validation</span>
          <span
            v-if="running"
            class="lamp lamp-ok size-2 animate-pulse"
            title="Validation in progress"
          />
          <span
            v-else-if="testableCount > 0"
            class="sign-digits rounded-cell bg-sand px-1.5 text-[11px] font-bold text-forest"
          >
            {{ testableCount }}
          </span>
        </button>

        <!-- Validation History Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'history' && !showBoth"
          class="inline-flex cursor-pointer items-center gap-2 rounded-cell px-4 py-2 text-[13px] font-bold transition-colors"
          :class="
            activeTab === 'history' && !showBoth
              ? 'bg-green text-cream'
              : 'text-body hover:bg-sand/60 hover:text-forest'
          "
          @click="setTab('history')"
        >
          <IconDatabase :size="14" />
          <span>Validation History</span>
          <span
            v-if="historyRef?.total"
            class="sign-digits rounded-cell bg-sand px-1.5 text-[11px] font-bold text-forest"
          >
            {{ historyRef.total }}
          </span>
        </button>
      </div>

      <!-- Show Both Toggle -->
      <div class="flex items-center gap-2">
        <label class="flex items-center gap-2 text-[12px] font-semibold text-body cursor-pointer">
          <input
            v-model="showBoth"
            type="checkbox"
            class="size-4 rounded border-line text-green focus:ring-green cursor-pointer"
          >
          <span>Show Current &amp; History together</span>
        </label>
      </div>
    </div>

    <!-- Main Content Area -->
    <div class="mt-6 space-y-8">
      <!-- Section 1: Current Validation Pipeline -->
      <section
        v-if="showBoth || activeTab === 'current'"
        aria-labelledby="current-validation-heading"
        class="space-y-4"
      >
        <div v-if="showBoth" class="flex items-center gap-2">
          <IconPlay :size="16" class="text-green" />
          <h2 id="current-validation-heading" class="text-[16px] font-bold text-forest">
            Current Validation Pipeline
          </h2>
          <span v-if="running" class="rounded-cell bg-ok-tile px-2 py-0.5 text-[11px] font-bold text-ok">
            In Progress
          </span>
        </div>

        <!-- Live Pipeline Component -->
        <ValidatorValidationPanel />

        <!-- Helper banner and quick folder intake if no cookies are loaded yet -->
        <div
          v-if="records.length === 0 && !running"
          class="space-y-4"
        >
          <div
            class="rounded-panel border border-line bg-sand/30 p-4 text-[13px] text-body flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <span>No cookies currently loaded in this session. Scan a folder below to start validation automatically.</span>
            <NuxtLink
              to="/"
              class="inline-flex items-center gap-1.5 rounded-field bg-forest px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-forest/90 shrink-0"
            >
              <IconUpload :size="14" /> Go to Full Workspace
            </NuxtLink>
          </div>
          <ValidatorUploader />
        </div>
      </section>

      <!-- Section 2: Validation History (Database) -->
      <section
        v-if="showBoth || activeTab === 'history'"
        aria-labelledby="history-heading"
        class="space-y-4"
      >
        <div v-if="showBoth" class="flex items-center gap-2 pt-4 border-t border-line">
          <IconDatabase :size="16" class="text-green" />
          <h2 id="history-heading" class="text-[16px] font-bold text-forest">
            Validation History (SQLite Database)
          </h2>
        </div>

        <!-- SQLite Saved Sessions Table Component -->
        <ValidatorSessionsTable ref="historyRef" />
      </section>
    </div>
  </UiContainer>
</template>
