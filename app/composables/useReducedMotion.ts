/**
 * Whether the visitor has asked their OS to reduce motion.
 *
 * Returns `false` during SSR and on the very first client render, then updates
 * after mount. That ordering is deliberate: reading `matchMedia` during setup
 * would make the server and client disagree about the initial markup and break
 * hydration. Everything gated on this must therefore be safe to start in its
 * "motion allowed" state for one tick.
 */
export function useReducedMotion() {
  const reduced = ref(false)

  onMounted(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    reduced.value = query.matches

    const onChange = (event: MediaQueryListEvent) => {
      reduced.value = event.matches
    }
    query.addEventListener('change', onChange)

    onBeforeUnmount(() => query.removeEventListener('change', onChange))
  })

  return reduced
}
