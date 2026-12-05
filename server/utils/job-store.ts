import type { PipelineFrame } from '#shared/types/cookies'

/**
 * In-memory registry of validation jobs so a run survives a page reload.
 *
 * A job runs in the background on the server (decoupled from the request that
 * started it). Current statuses and a small recent event window are retained, so a
 * reconnect gets the current table plus nearby activity without unbounded growth.
 * Cached on `globalThis` to survive dev HMR within the same process.
 */

export type JobFrame = PipelineFrame | { __end: true }

export interface ValidationJob {
  id: string
  running: boolean
  cancelled: boolean
  total: number
  doneCount: number
  validCount: number
  /** Database IDs saved by this job, retained so a stopped run can be exported immediately. */
  persistedSessionIds: Set<string>
  /** Latest status per bundle; bounded to a sliding window of recent bundles to prevent unbounded memory growth. */
  statuses: Map<string, Extract<PipelineFrame, { kind: 'status' }>>
  /** Small replay window for recent step activity after a reconnect. */
  recentEvents: PipelineFrame[]
  subscribers: Set<(frame: JobFrame) => void>
  startedAt: number
}

declare global {
  // eslint-disable-next-line no-var
  var __cvJobs: Map<string, ValidationJob> | undefined
  // eslint-disable-next-line no-var
  var __cvActiveJobId: string | undefined
}

const MAX_RECENT_EVENTS = 64
const MAX_CACHED_STATUSES = 250

function jobs(): Map<string, ValidationJob> {
  if (!globalThis.__cvJobs) globalThis.__cvJobs = new Map()
  return globalThis.__cvJobs
}

export function createJob(id: string, total: number): ValidationJob {
  const job: ValidationJob = {
    id,
    running: true,
    cancelled: false,
    total,
    doneCount: 0,
    validCount: 0,
    persistedSessionIds: new Set(),
    statuses: new Map(),
    recentEvents: [],
    subscribers: new Set(),
    startedAt: Date.now(),
  }
  jobs().set(id, job)
  globalThis.__cvActiveJobId = id

  // Keep only a handful of finished jobs around.
  const finished = [...jobs().values()].filter((j) => !j.running).sort((a, b) => a.startedAt - b.startedAt)
  while (finished.length > 4) {
    const old = finished.shift()
    if (old) jobs().delete(old.id)
  }
  return job
}

export function getJob(id: string): ValidationJob | undefined {
  return jobs().get(id)
}

/** The current running job, if any (this is a single-user local tool). */
export function getActiveJob(): ValidationJob | undefined {
  const id = globalThis.__cvActiveJobId
  const job = id ? jobs().get(id) : undefined
  return job && job.running ? job : undefined
}

export function emitFrame(job: ValidationJob, frame: PipelineFrame): void {
  if (frame.kind === 'status') {
    const isTerminal = frame.status !== 'QUEUED' && frame.status !== 'TESTING'
    if (isTerminal) {
      job.doneCount++
    }
    if (frame.status === 'VALID' || frame.verdict === 'authenticated') {
      job.validCount++
    }
    frame.doneCount = job.doneCount
    frame.validCount = job.validCount

    job.statuses.set(frame.id, frame)
    if (job.statuses.size > MAX_CACHED_STATUSES) {
      const firstKey = job.statuses.keys().next().value
      if (firstKey) job.statuses.delete(firstKey)
    }
  } else if (frame.kind === 'step' || frame.kind === 'diagnostic') {
    job.recentEvents.push(frame)
    if (job.recentEvents.length > MAX_RECENT_EVENTS) {
      job.recentEvents.splice(0, job.recentEvents.length - MAX_RECENT_EVENTS)
    }
  }
  for (const cb of job.subscribers) {
    try {
      cb(frame)
    } catch {
      // a dead subscriber must not stop the job
    }
  }
}

export function finishJob(job: ValidationJob): void {
  job.running = false
  if (globalThis.__cvActiveJobId === job.id) globalThis.__cvActiveJobId = undefined
  for (const cb of job.subscribers) {
    try {
      cb({ __end: true })
    } catch {
      // ignore
    }
  }
  job.subscribers.clear()
}

export function subscribe(job: ValidationJob, cb: (frame: JobFrame) => void): () => void {
  job.subscribers.add(cb)
  return () => job.subscribers.delete(cb)
}
