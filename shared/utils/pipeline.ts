import type { PipelineStep } from '#shared/types/cookies'

/** Canonical order of the validation steps shown in the live pipeline card. */
export const STEP_ORDER: PipelineStep[] = [
  'BASIC',
  'EXPIRATION',
  'PROFILE',
  'CONTEXT',
  'COOKIES',
  'NAVIGATE',
  'AUTH',
  'ENRICH',
  'PERSIST',
]

/** Human labels for each step — the server is the single source of truth for these. */
export const STEP_LABELS: Record<PipelineStep, string> = {
  BASIC: 'Basic validation',
  EXPIRATION: 'Expiration check',
  PROFILE: 'Find site profile',
  CONTEXT: 'Open isolated browser',
  COOKIES: 'Load cookie set',
  NAVIGATE: 'Visit site',
  AUTH: 'Check authentication',
  ENRICH: 'Collect account details',
  PERSIST: 'Save session',
}
