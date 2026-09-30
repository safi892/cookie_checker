import type { JobFrame } from '~~/server/utils/job-store'

/**
 * GET /api/validation/stream?jobId=… — live NDJSON stream of a job's progress.
 *
 * Replays current bundle statuses plus a bounded recent event window, then streams
 * new frames until the job ends. Disconnecting does NOT stop the job.
 */
export default defineEventHandler((event) => {
  const jobId = String(getQuery(event).jobId ?? '')
  const job = getJob(jobId)
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Job not found' })

  setHeader(event, 'content-type', 'application/x-ndjson; charset=utf-8')
  setHeader(event, 'cache-control', 'no-cache, no-transform')
  setHeader(event, 'x-accel-buffering', 'no')
  setHeader(event, 'access-control-allow-origin', '*')
  setHeader(event, 'access-control-allow-methods', 'GET, OPTIONS')
  setHeader(event, 'access-control-allow-headers', '*')

  const encoder = new TextEncoder()

  return new ReadableStream({
    start(controller) {
      let unsub: (() => void) | null = null
      let heartbeat: NodeJS.Timeout | null = null

      const write = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
        } catch {
          // consumer gone
        }
      }
      const close = () => {
        if (heartbeat) {
          clearInterval(heartbeat)
          heartbeat = null
        }
        if (unsub) unsub()
        unsub = null
        try {
          controller.close()
        } catch {
          // already closed
        }
      }

      // Subscribe before replay so a frame emitted during reconnect cannot be lost.
      unsub = subscribe(job, (frame: JobFrame) => {
        if ('__end' in frame) close()
        else write(frame)
      })

      // Rebuild the current table from one status per bundle, then replay recent
      // step activity so a reconnect still shows where the active work is.
      for (const frame of job.statuses.values()) write(frame)
      for (const frame of job.recentEvents) {
        if (frame.kind === 'step' || frame.kind === 'diagnostic') write(frame)
      }
      if (!job.running) {
        close()
        return
      }

      // Heartbeat ping every 5 seconds to keep the socket alive and prevent proxy/webview idle timeouts
      heartbeat = setInterval(() => {
        if (!job.running) {
          close()
          return
        }
        write({ kind: 'ping', timestamp: Date.now() })
      }, 5000)

      // Client disconnected — stop streaming to it, but leave the job running.
      event.node?.req?.on?.('close', () => {
        if (heartbeat) {
          clearInterval(heartbeat)
          heartbeat = null
        }
        if (unsub) unsub()
        unsub = null
      })
    },
  })
})
