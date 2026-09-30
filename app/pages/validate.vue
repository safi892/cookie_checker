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
    <header class="max-w-3xl">
      <p class="text-[12px] font-extrabold tracking-[0.14em] text-green uppercase">
        Browser Validation &amp; Database
      </p>
      <h1 class="mt-2 font-display text-[clamp(28px,4.5vw,40px)] leading-[1.05] font-bold tracking-[-0.03em] text-forest">
        Validation &amp; Session History
      </h1>
      <p class="mt-3 text-[15px] leading-relaxed text-body">
        Monitor the <span class="font-semibold text-forest">Current Validation</span> pipeline in real time,
        or browse the <span class="font-semibold text-forest">Validation History</span> of all verified sessions
        persisted to your local SQLite database.
      </p>
    </header>

    <!-- Navigation Tabs & View Toggle -->
    <div class="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-4">
      <div class="inline-flex rounded-field border border-line bg-panel p-1" role="tablist" aria-label="Validation Views">
        <!-- Current Validation Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'current' && !showBoth"
          class="relative inline-flex items-center gap-2 rounded-[12px] px-4 py-2 text-[13px] font-bold transition-all cursor-pointer"
          :class="
            activeTab === 'current' && !showBoth
              ? 'bg-forest text-cream shadow-sm'
              : 'text-body hover:text-forest hover:bg-sand/50'
          "
          @click="setTab('current')"
        >
          <IconPlay :size="14" />
          <span>Current Validation</span>
          <span
            v-if="running"
            class="flex size-2 rounded-full bg-ok animate-ping"
            title="Validation in progress"
          />
          <span
            v-else-if="testableCount > 0"
            class="rounded-full bg-sand px-1.5 py-0.2 text-[10px] font-bold text-forest"
          >
            {{ testableCount }}
          </span>
        </button>

        <!-- Validation History Tab -->
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'history' && !showBoth"
          class="inline-flex items-center gap-2 rounded-[12px] px-4 py-2 text-[13px] font-bold transition-all cursor-pointer"
          :class="
            activeTab === 'history' && !showBoth
              ? 'bg-forest text-cream shadow-sm'
              : 'text-body hover:text-forest hover:bg-sand/50'
          "
          @click="setTab('history')"
        >
          <IconDatabase :size="14" />
          <span>Validation History</span>
          <span
            v-if="historyRef?.total"
            class="rounded-full bg-sand px-1.5 py-0.2 text-[10px] font-bold text-forest"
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
          <span v-if="running" class="rounded-full bg-ok-tile px-2 py-0.5 text-[10px] font-bold text-ok">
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
