/**
 * Mirrors a boolean, but only turns **on** once it has stayed on for `delay` ms.
 * Turning off is always immediate.
 *
 * This is the standard fix for flashing loaders. A category switch on a fast
 * connection resolves in tens of milliseconds; showing a skeleton for that long
 * reads as a blink — a visual glitch, not feedback. Below the threshold nothing
 * happens at all and the content simply swaps; above it, the load is slow enough
 * that a skeleton genuinely helps.
 *
 * Turning off immediately matters just as much: holding the skeleton for a minimum
 * duration after the data lands would add latency the visitor can see.
 */
export function useDelayedFlag(source: Ref<boolean> | ComputedRef<boolean>, delay = 200) {
  const shown = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  watch(
    source,
    (active) => {
      clear()
      if (!active) {
        shown.value = false
        return
      }
      // Server renders never wait on a timer — SSR data is already resolved.
      if (import.meta.server) return
      timer = setTimeout(() => {
        shown.value = true
      }, delay)
    },
    { immediate: true },
  )

  onScopeDispose(clear)

  return readonly(shown)
}
