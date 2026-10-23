<script setup lang="ts">
import type { NuxtError } from '#app'

/**
 * Error page. Wrapped in the default shell so a 404 still looks like the app.
 */
const props = defineProps<{ error: NuxtError }>()

const isNotFound = computed(() => props.error.statusCode === 404)

useSeoMeta({
  title: isNotFound.value
    ? 'Page not found — CookieCheck'
    : 'Something went wrong — CookieCheck',
})
</script>

<template>
  <NuxtLayout name="default">
    <UiContainer class="flex min-h-[60vh] flex-col justify-center py-24">
      <p class="text-[12px] font-extrabold tracking-[0.14em] text-green uppercase">
        {{ error.statusCode }}
      </p>
      <h1 class="mt-3 max-w-[18ch] font-display text-[clamp(34px,6vw,60px)] leading-[0.98] font-bold tracking-[-0.04em] text-forest">
        {{ isNotFound ? 'This page doesn’t exist.' : 'Something broke.' }}
      </h1>
      <p class="mt-4 max-w-[46ch] text-[15px] leading-relaxed text-body">
        {{
          isNotFound
            ? 'The page has moved or never existed. Head back to the validator.'
            : 'An unexpected error occurred. Try again, or head back to the validator.'
        }}
      </p>
      <div>
        <button
          type="button"
          class="mt-7 cursor-pointer rounded-cell bg-forest px-6 py-3 text-[14px] font-bold text-cream transition-colors hover:bg-green"
          @click="clearError({ redirect: '/' })"
        >
          Back to the validator
        </button>
      </div>
    </UiContainer>
  </NuxtLayout>
</template>
