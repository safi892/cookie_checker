/**
 * GET /api/health/ping — lightweight liveness probe for desktop IPC and frontend readiness checks.
 */
export default defineEventHandler(() => {
  return {
    ok: true,
    app: 'cookie-session-validator',
    uptime: process.uptime(),
    timestamp: Date.now(),
  }
})
