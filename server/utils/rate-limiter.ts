/**
 * Adaptive Per-Domain Concurrency & Rate Limiter (server/utils/rate-limiter.ts).
 *
 * Prevents WAF IP bans, HTTP 429s, and bot challenges when running high parallel threads:
 * 1. Enforces a maximum concurrent browser sessions per unique domain (default: 2).
 * 2. Injects randomized jitter / pacing between consecutive requests to the same domain.
 * 3. Automatically triggers adaptive exponential backoff cooldown when a domain returns HTTP 429 or Bot Challenge.
 *
 * Also hosts the global browser-session budget (`ConcurrencyGate` + `deriveBrowserBudget`):
 * per-domain limits say nothing about how many heavy Chromium contexts this machine can hold,
 * and exceeding physical RAM only causes paging, where every session takes many times longer.
 */

export interface RateLimiterOptions {
  /** Max concurrent operations hitting the exact same domain simultaneously. Default: 2 */
  maxPerDomain?: number
  /** Minimum delay in milliseconds between requests to the same domain. Default: 600ms */
  minIntervalMs?: number
  /** Random jitter in milliseconds added to minIntervalMs. Default: 400ms */
  jitterMs?: number
}

export class DomainRateLimiter {
  private activeCounts = new Map<string, number>()
  private waitQueues = new Map<string, Array<() => void>>()
  private lastRequestTime = new Map<string, number>()
  private backoffUntil = new Map<string, number>()

  readonly maxPerDomain: number
  readonly minIntervalMs: number
  readonly jitterMs: number

  constructor(options: RateLimiterOptions = {}) {
    this.maxPerDomain = Math.max(1, options.maxPerDomain ?? 2)
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 600)
    this.jitterMs = Math.max(0, options.jitterMs ?? 400)
  }

  /**
   * Acquire a slot for the specified domain.
   * If the domain has reached maxPerDomain or is in a backoff cooldown,
   * waits until a slot opens and pacing conditions are met.
   */
  async acquire(domain: string): Promise<void> {
    const key = this.normalizeDomain(domain)

    // Wait if the domain is currently under an active rate-limit backoff cooldown
    const now = Date.now()
    const backoffTime = this.backoffUntil.get(key) || 0
    if (backoffTime > now) {
      const waitTime = backoffTime - now
      await new Promise((resolve) => setTimeout(resolve, waitTime))
    }

    const isSensitive = key.includes('reddit.com') || key.includes('steampowered.com') || key.includes('steamcommunity.com')
    const domainLimit = isSensitive ? 1 : this.maxPerDomain

    // Wait for an available concurrent slot for this domain
    while ((this.activeCounts.get(key) || 0) >= domainLimit) {
      await new Promise<void>((resolve) => {
        let queue = this.waitQueues.get(key)
        if (!queue) {
          queue = []
          this.waitQueues.set(key, queue)
        }
        queue.push(resolve)
      })

      // Recheck backoff if awakened
      const currentNow = Date.now()
      const currentBackoff = this.backoffUntil.get(key) || 0
      if (currentBackoff > currentNow) {
        await new Promise((resolve) => setTimeout(resolve, currentBackoff - currentNow))
      }
    }

    // Allocate slot
    this.activeCounts.set(key, (this.activeCounts.get(key) || 0) + 1)

    // Apply domain pacing interval with randomized jitter
    const minInterval = isSensitive ? Math.max(this.minIntervalMs, 800) : this.minIntervalMs
    const lastTime = this.lastRequestTime.get(key) || 0
    const delayNeeded = lastTime + minInterval + Math.random() * this.jitterMs - Date.now()
    if (delayNeeded > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayNeeded))
    }
    this.lastRequestTime.set(key, Date.now())
  }

  /** Release active slot for domain and wake up the next queued worker. */
  release(domain: string): void {
    const key = this.normalizeDomain(domain)
    const current = (this.activeCounts.get(key) || 1) - 1
    if (current <= 0) {
      this.activeCounts.delete(key)
    } else {
      this.activeCounts.set(key, current)
    }

    const queue = this.waitQueues.get(key)
    if (queue && queue.length > 0) {
      const next = queue.shift()
      if (queue.length === 0) {
        this.waitQueues.delete(key)
      }
      next?.()
    }
  }

  /**
   * Called when a 429 (Rate Limit) or 403 (Bot Challenge) is returned by the platform.
   * Enforces a cooldown so subsequent requests don't deepen the ban.
   */
  reportRateLimit(domain: string, cooldownSeconds = 12): void {
    const key = this.normalizeDomain(domain)
    const now = Date.now()
    // Cooldown relative to now; avoids compounding freezes when multiple parallel workers hit 429
    const newBackoff = now + cooldownSeconds * 1000
    this.backoffUntil.set(key, newBackoff)
  }

  /** Check if a domain is currently under a rate-limit cooldown. */
  isBackingOff(domain: string): boolean {
    const key = this.normalizeDomain(domain)
    return (this.backoffUntil.get(key) || 0) > Date.now()
  }

  private normalizeDomain(domain: string): string {
    return (domain || 'unknown').toLowerCase().trim().replace(/^www\./, '')
  }
}

/**
 * Global counting gate for heavy browser sessions (one Chromium context per session).
 *
 * Sized from free RAM when a job starts: a busy SPA context costs a few hundred MB, so a
 * machine with ~1 GB free simply cannot hold 50 of them — the OS pages, every session slows
 * down several-fold, and raising the thread count appears to do nothing. Queueing instead of
 * paging keeps per-session latency predictable, which is what actually moves wall-clock time.
 */
export class ConcurrencyGate {
  private active = 0
  private waiters: Array<() => void> = []
  readonly capacity: number

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity)
  }

  /** Take a slot only if one is free right now (lets callers keep doing other work). */
  tryAcquire(): boolean {
    if (this.active >= this.capacity) return false
    this.active++
    return true
  }

  async acquire(): Promise<void> {
    if (this.tryAcquire()) return
    await new Promise<void>((resolve) => this.waiters.push(resolve))
  }

  release(): void {
    const next = this.waiters.shift()
    if (next) next() // hand this slot straight to the next waiter
    else this.active--
  }
}

/**
 * How many browser sessions may run at once on this machine.
 * Leaves ~35% of free RAM for the OS, the app and the fast-HTTP tier.
 *
 * shortcut: sampled once per job; make it live if a long run has to share RAM with other apps.
 */
export function deriveBrowserBudget(
  threads: number,
  freeBytes: number,
  perSessionBytes = 280 * 1024 * 1024,
): number {
  const byRam = Math.floor((Math.max(0, freeBytes) * 0.65) / perSessionBytes)
  return Math.min(threads, Math.max(2, Math.min(12, byRam)))
}
