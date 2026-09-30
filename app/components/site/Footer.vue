<script setup lang="ts">
/**
 * Slim footer. States the one rule the whole tool is built around so it is never
 * off-screen: local expiry is not the same as an accepted session.
 */
</script>

<template>
  <footer class="mt-16 border-t border-line bg-sand/60">
    <UiContainer class="flex flex-col gap-3 py-8 text-[13px] text-body sm:flex-row sm:items-center sm:justify-between">
      <p class="flex items-center gap-2">
        <IconShieldCheck :size="15" class="text-green" aria-hidden="true" />
        <span><span class="font-semibold text-forest">Not expired</span> is a local check — it never means the site still accepts the session.</span>
      </p>
      <p class="text-muted">Cookie Session Validator · validation-first</p>
    </UiContainer>
  </footer>
</template>
