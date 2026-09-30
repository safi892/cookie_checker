<script setup lang="ts">
/**
 * Cookie Session Validator — local-only desktop dashboard.
 *
 * Imports Netscape cookies.txt files, parses cookies locally, and determines
 * cookie metadata status (Valid / Not expired, Expired, Session, Unknown).
 * All parsing and analysis runs 100% locally and never makes network requests.
 */
const { hasData, records } = useCookieAnalysis()

useSeoMeta({
  title: 'Cookie Session Validator — local cookie file inspector',
  description:
    'Import Netscape cookies.txt files and inspect cookie metadata status (Valid, Expired, Session) locally with zero network requests.',
  ogTitle: 'Cookie Session Validator',
  ogDescription: 'Local Netscape cookies.txt validator — inspect validity, expiration, and session status.',
  ogType: 'website',
})
</script>

<template>
  <UiContainer class="py-8 sm:py-10">
    <!-- Title -->
    <header class="max-w-2xl">
      <p class="text-[12px] font-extrabold tracking-[0.14em] text-green uppercase">
        Local-only cookie validation
      </p>
      <h1 class="mt-2 font-display text-[clamp(30px,5vw,46px)] leading-[1.02] font-bold tracking-[-0.04em] text-forest text-balance">
        Cookie Session Validator
      </h1>
      <p class="mt-3 text-[15px] leading-relaxed text-body">
        Import your Netscape <span class="font-mono text-[13px]">cookies.txt</span> files to validate
        cookie metadata status — <span class="font-semibold text-ok">Valid</span>,
        <span class="font-semibold text-danger">Expired</span>, or
        <span class="font-semibold text-forest">Session</span>. Runs entirely on your machine with zero network traffic.
      </p>
    </header>

    <!-- Intake -->
    <div class="mt-6">
      <ValidatorUploader />
    </div>

    <!-- Local cookie metadata validation & results -->
    <div v-if="hasData" class="mt-8 space-y-6">
      <ValidatorSummary />

      <div v-if="records.length">
        <ValidatorToolbar />
        <div class="mt-4">
          <ValidatorTable />
        </div>
      </div>

      <ValidatorIssuesPanel />
    </div>
  </UiContainer>
</template>
