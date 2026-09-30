import type { LocalStatus, ServerStatus } from '#shared/types/cookies'

export type Tone = 'ok' | 'warn' | 'danger' | 'unknown' | 'neutral'

export interface StatusDisplay {
  tone: Tone
  label: string
}

/**
 * Local-status vocabulary and colours (ARCHITECTURE.md §29). "Not expired" is warn
 * (amber), never green — green is reserved for a verified server session so the two
 * are impossible to confuse.
 */
export function localStatusDisplay(status: LocalStatus): StatusDisplay {
  switch (status) {
    case 'NOT_EXPIRED':
      return { tone: 'ok', label: 'Valid' }
    case 'EXPIRED':
      return { tone: 'danger', label: 'Expired' }
    case 'SESSION':
      return { tone: 'neutral', label: 'Session' }
    default:
      return { tone: 'unknown', label: 'Unknown' }
  }
}

/** Server-status vocabulary. In the static MVP every cookie is NOT_TESTED. */
export function serverStatusDisplay(status: string): StatusDisplay {
  switch (status) {
    case 'authenticated':
    case 'VALID':
      return { tone: 'ok', label: 'Authenticated' }
    case 'unauthenticated':
    case 'INVALID':
    case 'LOGIN_REQUIRED':
      return { tone: 'danger', label: 'Unauthenticated' }
    case 'expired_or_revoked':
    case 'EXPIRED':
      return { tone: 'danger', label: 'Expired / Revoked' }
    case 'rate_limited':
    case 'RATE_LIMITED':
      return { tone: 'unknown', label: 'Rate Limited' }
    case 'blocked_or_challenged':
    case 'BLOCKED':
      return { tone: 'unknown', label: 'Blocked / Challenged' }
    case 'network_error':
    case 'NETWORK_ERROR':
      return { tone: 'unknown', label: 'Network Error' }
    case 'inconclusive':
    case 'UNKNOWN':
      return { tone: 'unknown', label: 'Inconclusive' }
    default:
      return { tone: 'neutral', label: 'Not tested' }
  }
}

/**
 * Live validation-state vocabulary and colours for the realtime table
 * (ARCHITECTURE.md §13/§18). Green is reserved for a browser-verified session.
 */
export function validationStatusDisplay(status: string): StatusDisplay & { spinning?: boolean } {
  switch (status) {
    case 'authenticated':
    case 'VALID':
      return { tone: 'ok', label: 'Authenticated' }
    case 'TESTING':
      return { tone: 'neutral', label: 'Testing', spinning: true }
    case 'QUEUED':
      return { tone: 'neutral', label: 'Queued' }
    case 'unauthenticated':
    case 'INVALID':
    case 'LOGIN_REQUIRED':
      return { tone: 'danger', label: 'Unauthenticated' }
    case 'expired_or_revoked':
    case 'EXPIRED':
      return { tone: 'danger', label: 'Expired / Revoked' }
    case 'NOT_TESTABLE':
      return { tone: 'neutral', label: 'Not testable' }
    case 'NO_LIVE_COOKIES':
      return { tone: 'neutral', label: 'All expired' }
    case 'TIMEOUT':
      return { tone: 'unknown', label: 'Timeout' }
    case 'network_error':
    case 'NETWORK_ERROR':
      return { tone: 'unknown', label: 'Network error' }
    case 'rate_limited':
    case 'RATE_LIMITED':
      return { tone: 'unknown', label: 'Rate limited' }
    case 'blocked_or_challenged':
    case 'BLOCKED':
      return { tone: 'unknown', label: 'Blocked / Challenged' }
    case 'inconclusive':
    case 'UNKNOWN':
      return { tone: 'unknown', label: 'Inconclusive' }
    case 'READY':
      return { tone: 'neutral', label: 'Ready' }
    default:
      return { tone: 'unknown', label: 'Error' }
  }
}
