/**
 * Light/dark theme, shared by every caller: app.vue paints the window chrome and
 * owns the <html> class, the header owns the button.
 *
 * Dark is the default and is what the server renders, so this starts there too and
 * re-syncs after mount rather than reading the DOM during setup — the same reason
 * `useReducedMotion` waits, namely keeping server and first client render equal.
 * app.vue ships a tiny inline script that applies the saved choice before first
 * paint, so reading the class back is always the truth.
 */
const isDark = ref(true)

export function useTheme() {
  onMounted(() => {
    isDark.value = document.documentElement.classList.contains('dark')
  })

  /*
   * Only flips the state. The class itself is rendered from `isDark` by app.vue's
   * `useHead`: unhead re-applies `htmlAttrs` whenever the head changes, so a
   * `classList.toggle()` here would be silently reverted on the very next update.
   */
  function toggleTheme() {
    isDark.value = !isDark.value
    localStorage.setItem('cc-theme', isDark.value ? 'dark' : 'light')
  }

  return { isDark, toggleTheme }
}
