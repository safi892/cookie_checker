/**
 * Concurrency tuning shared by the client (which shows it) and the server (which enforces it).
 *
 * The thread count is the overall session budget, but browser-tier platforms also need a
 * per-domain ceiling so one IP is never hammered. That ceiling used to be a fixed 2, which is
 * why 30 and 50 threads produced the same speed: every domain was pinned at 2 browser tabs no
 * matter what the user selected. It now scales with the thread count and stops at a level a
 * single residential IP can still take.
 */

/** Thread count actually used by the pool (mirrors the server-side clamp). */
export function clampThreads(threads: number): number {
  return Math.max(1, Math.min(50, Math.floor(threads) || 1))
}

/** Per-domain browser-session ceiling for a thread count: 8 threads → 2, 30 → 6, 50 → 8. */
export function deriveDomainCap(threads: number): number {
  return Math.max(2, Math.min(8, 1 + Math.floor(clampThreads(threads) / 6)))
}
