import type { RouterConfig } from '@nuxt/schema'

/**
 * Scroll behaviour. Restore on back/forward, stay put when only the query changes
 * (status filters rewrite the URL state without navigating away), and land anchor
 * links below the sticky header.
 */
export default <RouterConfig>{
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.path === from.path) return false
    if (to.hash) return { el: to.hash, top: 88 }
    return { left: 0, top: 0 }
  },
}
