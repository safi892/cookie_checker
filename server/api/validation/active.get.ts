/**
 * GET /api/validation/active — the currently running validation job, if any. The
 * page calls this on load so a reload can reconnect to an in-progress run.
 */
export default defineEventHandler(() => {
  const job = getActiveJob()
  if (!job) return { active: false as const }
  return {
    active: true as const,
    jobId: job.id,
    total: job.total,
    statuses: job.statuses.size,
    recentEvents: job.recentEvents.length,
  }
})
