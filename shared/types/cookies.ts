/**
 * Data shapes for the Cookie Session Validator.
 *
 * The guiding rule of this project (ARCHITECTURE.md §2) is baked into these types:
 * a cookie's *local* status (has it expired?) and a *session's* server status (does
 * the site still accept it?) are separate, and only a browser-verified session is
 * ever persisted.
 */

/** Local expiration verdict — answered from the timestamp alone, no network. */
export type LocalStatus = 'NOT_EXPIRED' | 'EXPIRED' | 'SESSION' | 'UNKNOWN'

/** Server session verdict for a validated bundle. */
export type ServerStatus =
  | 'VALID'
  | 'INVALID'
  | 'LOGIN_REQUIRED'
  | 'EXPIRED'
  | 'RATE_LIMITED'
  | 'BLOCKED'
  | 'NETWORK_ERROR'
  | 'NOT_TESTED'
  | 'UNKNOWN'

/** How a raw timestamp field was interpreted. */
export type ExpirationStatus = 'expires' | 'expired' | 'session' | 'unknown'

/**
 * A normalized expiration. `raw` is always preserved so a suspicious timestamp is
 * never silently rewritten (ARCHITECTURE.md §8).
 */
export interface NormalizedExpiration {
  raw: string
  /** Interpreted unit for `raw` — surfaced in the UI so the guess is visible. */
  unit: 'seconds' | 'milliseconds' | 'webkit' | 'none' | null
  timestampMs: number | null
  expiresAt: string | null
  status: ExpirationStatus
}

/** One cookie as parsed from a Netscape-format line, before analysis. */
export interface ParsedCookie {
  domain: string
  includeSubdomains: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  expiresRaw: string
  name: string
  value: string
}

/** A parsed cookie tagged with where it came from. */
export interface SourcedCookie extends ParsedCookie {
  sourceFile: string
  lineNumber: number
}

/** A line that could not be parsed. Never carries a full cookie value. */
export interface ParseIssue {
  file: string
  lineNumber: number
  /** Always redacted; raw cookie values never enter diagnostics. */
  snippet: string
  code: string
  reason: string
  recoverable: boolean
}

/**
 * The analyzed, de-duplicated result for one cookie identity (domain|path|name).
 * `value` is held in memory only for display masking and for loading into a browser
 * context during validation; it is excluded from exports and never persisted.
 */
export interface CookieRecord {
  id: string
  domain: string
  path: string
  name: string
  value: string
  includeSubdomains: boolean
  secure: boolean
  httpOnly: boolean
  localStatus: LocalStatus
  serverStatus: ServerStatus
  expiration: NormalizedExpiration
  expiresAt: string | null
  daysRemaining: number | null
  checkedAt: string
  /** File names this identity appeared in (duplicates merged). */
  sources: string[]
}

export interface AnalysisSummary {
  files: number
  cookies: number
  notExpired: number
  expired: number
  session: number
  unknown: number
  invalidLines: number
  secure: number
  httpOnly: number
  domains: number
}

/** Cookies grouped by their registrable-ish target domain (ARCHITECTURE.md §9). */
export interface DomainGroup {
  domain: string
  cookies: CookieRecord[]
  notExpired: number
  expired: number
  session: number
  unknown: number
}

export interface LoadedFile {
  name: string
  size: number
  cookies: number
  issues: number
}

/**
 * A session bundle's validation state (ARCHITECTURE.md §13). Only `VALID` is ever
 * persisted; every other terminal state is shown once in the UI, then discarded.
 */
export type ValidationStatus =
  | 'QUEUED'
  | 'TESTING'
  | 'VALID'
  | 'INVALID'
  | 'LOGIN_REQUIRED'
  | 'EXPIRED'
  | 'NOT_TESTABLE'
  | 'NO_LIVE_COOKIES'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'RATE_LIMITED'
  | 'BLOCKED'
  | 'UNKNOWN'
  | 'ERROR'

/**
 * Rigorous session verdicts required by security audit.
 * A session is NEVER labeled authenticated without positive proof.
 */
export type SessionVerdict =
  | 'authenticated'
  | 'unauthenticated'
  | 'expired_or_revoked'
  | 'blocked_or_challenged'
  | 'rate_limited'
  | 'network_error'
  | 'inconclusive'

/** One streamed update for a bundle as it moves through the validation queue. */
export interface BundleUpdate {
  id: string
  site: string
  /** Original cookie export file for checker-style one-account-per-file imports. */
  sourceFile?: string
  /** Name of the imported folder or batch run. */
  folderName?: string
  status: ValidationStatus
  /** Explicit classification mandated by audit. */
  verdict?: SessionVerdict
  /** Short human result, e.g. "Session accepted", "Discarded", "No site profile". */
  result: string
  cookieCount: number
  earliestExpiry: string | null
  finalUrl?: string
  httpStatus?: number
  /** Duration of the validation attempt in milliseconds. */
  durationMs?: number | null
  /** Detected platform for a VALID session (e.g. "reddit", "linkedin", "generic"). */
  platform?: string
  /** Platform-specific, non-sensitive account/profile metadata for a VALID session. */
  metadata?: Record<string, unknown>
  /** True only when this update was persisted to the database. */
  persisted?: boolean
  /** Bundles discovered so far; useful while a streaming folder import is running. */
  total?: number
  /** Cumulative completed items tracked on server across large stream runs. */
  doneCount?: number
  /** Cumulative valid items tracked on server across large stream runs. */
  validCount?: number
  diagnostics?: ValidationDiagnostic[]
}

/** Non-sensitive server-owned bundle summary used by the live preview. */
export interface BundlePreview {
  id: string
  site: string
  sourceFile?: string
  folderName?: string
  cookieCount: number
  hasLiveCookie: boolean
  earliestExpiry: string | null
}

export interface ValidationRunResponse {
  jobId: string
  total: number
  bundles: BundlePreview[]
}

export type DiagnosticStage = 'file-read' | 'parse' | 'cookie-injection' | 'stream-parse' | 'validation'

/** Structured, non-sensitive diagnostic. Never contains a cookie value. */
export interface ValidationDiagnostic {
  stage: DiagnosticStage
  code: string
  message: string
  file?: string
  lineNumber?: number
  recoverable: boolean
}

/** A persisted, browser-verified session (metadata only — never a raw value). */
export interface ValidatedSession {
  id: string
  site: string
  platform: string | null
  validationUrl: string
  finalUrl: string | null
  httpStatus: number | null
  cookieCount: number
  earliestExpiry: string | null
  /** Duration taken to test and validate this session in milliseconds. */
  durationMs?: number | null
  /** Platform-specific, non-sensitive account/profile metadata. */
  metadata: Record<string, unknown> | null
  checkedAt: string
  createdAt: string
  /** Original cookie source file path (if the import was file-based). */
  sourceFile: string | null
  /** Name of the folder/batch this session was validated from. */
  folderName?: string | null
  /** Raw Netscape format cookie string if stored with the session. */
  rawCookiesNetscape?: string | null
}

/**
 * One stage in the per-bundle validation pipeline, streamed live so the operator
 * can watch exactly what the validator is doing (ARCHITECTURE.md §3/§13).
 */
export type PipelineStep =
  | 'BASIC'
  | 'EXPIRATION'
  | 'PROFILE'
  | 'CONTEXT'
  | 'COOKIES'
  | 'NAVIGATE'
  | 'AUTH'
  | 'ENRICH'
  | 'PERSIST'

export type StepState = 'active' | 'done' | 'fail' | 'skip'

/** A realtime step frame from POST /api/validation/run (NDJSON, `kind: "step"`). */
export interface StepFrame {
  kind: 'step'
  id: string
  site: string
  step: PipelineStep
  state: StepState
  label: string
  detail?: string
}

/** A non-sensitive import/validation diagnostic streamed without cookie data. */
export interface DiagnosticFrame {
  kind: 'diagnostic'
  diagnostic: ValidationDiagnostic
}

export interface PingFrame {
  kind: 'ping'
  timestamp?: number
}

/** A realtime terminal-status frame (NDJSON, `kind: "status"`). */
export type StatusFrame = BundleUpdate & { kind: 'status' }

export type PipelineFrame = StepFrame | StatusFrame | DiagnosticFrame | PingFrame
