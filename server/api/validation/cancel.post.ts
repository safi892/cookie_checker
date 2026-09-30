/**
 * POST /api/validation/cancel — stop a running job. The runner checks the flag
 * between records, emits its end frame, and the stream closes on its own.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ jobId?: string }>(event).catch(() => ({}) as { jobId?: string })
  const job = body?.jobId ? getJob(body.jobId) : getActiveJob()
  if (job) job.cancelled = true
  return { cancelled: !!job }
})
