<script setup lang="ts">
/**
 * The content column every section on the site sits in.
 *
 * Width comes from the `--container-page` token (see tailwind.css) so the whole
 * site retunes from one value. Gutters step up with the viewport — 20px on phones
 * where every pixel counts, 56px on wide displays so the column does not run to
 * the very edge of the glass.
 */
withDefaults(defineProps<{ as?: string }>(), { as: 'div' })
</script>

<template>
  <component :is="as" class="mx-auto w-full max-w-page px-5 sm:px-8 lg:px-10 2xl:px-14">
    <slot />
  </component>
</template>
