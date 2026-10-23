<script setup lang="ts">
/**
 * Upload — the hall's intake desk.
 *
 * Imports Netscape cookies.txt files, parses cookies locally, and determines cookie
 * metadata status (Valid / Not expired, Expired, Session, Unknown). All parsing and
 * analysis runs 100% locally and never makes network requests.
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
    <!-- The board: the current batch, read first on every screen. -->
    <div class="mb-6 xl:hidden">
      <BoardBand />
    </div>

    <header class="max-w-3xl">
      <h1 class="sign-title text-[clamp(34px,5.2vw,54px)] text-forest">
        Cookie session validator
      </h1>
      <p class="mt-3 max-w-[68ch] text-[15px] leading-relaxed text-body">
        Drop your Netscape <span class="sign-digits text-forest">cookies.txt</span> exports and every
        session is cleared for import: <span class="font-semibold text-ok">Valid</span>,
        <span class="font-semibold text-danger">Expired</span>, or
        <span class="font-semibold text-forest">Session</span>. Parsed on this machine, with no
        network traffic.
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
