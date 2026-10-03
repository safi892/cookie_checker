export default defineNuxtPlugin(() => {
  // Only apply aggressive anti-tampering lockdown in production
  if (import.meta.dev) return

  if (typeof window === 'undefined') return

  // 1. Disable right-click context menu (blocks "Inspect Element")
  window.addEventListener(
    'contextmenu',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      return false
    },
    { capture: true }
  )

  // 2. Intercept and block DevTools keyboard shortcuts
  window.addEventListener(
    'keydown',
    (e) => {
      const isMac = navigator.platform.toUpperCase().includes('MAC')
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey

      // F12
      if (e.key === 'F12') {
        e.preventDefault()
        e.stopPropagation()
        return false
      }

      // Cmd+Option+I (macOS) or Ctrl+Shift+I (Windows)
      if (cmdOrCtrl && (e.altKey || e.shiftKey) && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault()
        e.stopPropagation()
        return false
      }

      // Cmd+Option+J (macOS) or Ctrl+Shift+J (Windows) - Console
      if (cmdOrCtrl && (e.altKey || e.shiftKey) && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault()
        e.stopPropagation()
        return false
      }

      // Cmd+Option+C (macOS) or Ctrl+Shift+C (Windows) - Element Picker
      if (cmdOrCtrl && (e.altKey || e.shiftKey) && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault()
        e.stopPropagation()
        return false
      }

      // Ctrl+U or Cmd+Option+U - View Source
      if (cmdOrCtrl && (e.key === 'u' || e.key === 'U')) {
        e.preventDefault()
        e.stopPropagation()
        return false
      }
    },
    { capture: true }
  )
})
