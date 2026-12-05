import { getQuery, createError } from 'h3'
import { getJob } from '~~/server/utils/job-store'

/** Return the sessions already persisted by a completed or stopped validation job. */
export default defineEventHandler((event) => {
  const jobId = String(getQuery(event).jobId ?? '').trim()
  if (!jobId) throw createError({ statusCode: 400, statusMessage: 'A job ID is required.' })

  const job = getJob(jobId)
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Validation job not found.' })

  return {
    jobId,
    running: job.running,
    cancelled: job.cancelled,
    ids: [...job.persistedSessionIds],
    count: job.persistedSessionIds.size,
  }
})
