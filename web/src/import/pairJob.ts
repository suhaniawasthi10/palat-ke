import type { Both, Job, PairResult } from '../../../shared/types'
import { parseJob } from '../job'
import { privateSearch, type MemorySearch } from '../ask/search'
import { decodeRecording, playbackError } from './recording'
import { bothApproved, type Take } from './session'

type Stage = Exclude<Job['state'], 'failed' | 'ready'> | 'sending' | 'checking' | 'decoding'
export type PairState =
  | { kind: 'idle' }
  | { kind: 'pending', stage: Stage }
  | { kind: 'error', message: string, retry: 'check' | 'submit' | null }
  | { kind: 'ready', result: PairResult, buffers: Both<AudioBuffer>, fixture: boolean, search?: MemorySearch }

const endpoint = '/api/pairs'
const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' } as const
const unknownSubmission = 'We couldn’t confirm the upload. Processing may already have started. Sending again could use more credits.'

function uploadBody(takes: Both<Take>) {
  const body = new FormData()
  for (const side of ['me', 'parent'] as const) {
    const { file } = takes[side]
    const extension = file.name.match(/\.(wav|mp3|m4a|mp4|webm|ogg|opus|aac|flac)$/i)?.[0] ?? ''
    body.append(side, file, side + extension)
    body.append(side + 'Consent', 'true')
  }
  return body
}

async function isFixture(result: PairResult) {
  // v1 has no mode field. Compare normalized data only in development.
  if (!import.meta.env.DEV) return false
  const example = parseJob((await import('../../../shared/fixture.json')).default)
  return example?.state === 'ready' && JSON.stringify(example.result) === JSON.stringify(result)
}

async function decode(file: File) {
  return decodeRecording(await file.arrayBuffer())
}

// One instance per deliberate submission. Only a status check may be resumed.
export class PairJob {
  private path?: string
  private started = false
  private canCheck = false
  private timer?: ReturnType<typeof setTimeout>
  private lifetime = new AbortController()

  constructor(
    private takes: Both<Take>,
    private publish: (state: PairState) => void,
    private cleanupFailed: () => void,
  ) {}

  private error(message: string, retry: 'check' | 'submit' | null = null) {
    if (this.lifetime.signal.aborted) return
    this.canCheck = retry === 'check'
    this.publish({ kind: 'error', message, retry })
  }

  async start() {
    if (this.started || this.lifetime.signal.aborted || !bothApproved(this.takes)) return
    this.started = true
    this.publish({ kind: 'pending', stage: 'sending' })
    try {
      const response = await fetch(endpoint, {
        ...options, method: 'POST', body: uploadBody(this.takes),
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(120_000)]),
      })
      const body: unknown = await response.json()
      if (response.status !== 202) {
        const failure = parseJob(body)
        if (failure?.state !== 'failed') return this.error(unknownSubmission, 'submit')
        if (failure.code === 'LIVE_JOB_LIMIT') {
          return this.error('This server has reached its processing limit. Your takes are still in this tab. You can go back and listen to them.')
        }
        return this.error(failure.message, failure.retryable ? 'submit' : null)
      }
      if (!body || typeof body !== 'object' || !('id' in body) ||
          typeof body.id !== 'string' || !/^[\w-]{1,128}$/.test(body.id)) {
        return this.error(unknownSubmission, 'submit')
      }
      this.path = endpoint + '/' + body.id
      // A response may already be in flight when the user cancels.
      if (this.lifetime.signal.aborted) return this.remove(this.path)
      this.schedule('queued')
    } catch {
      if (this.lifetime.signal.aborted) this.cleanupFailed()
      else this.error(unknownSubmission, 'submit')
    }
  }

  private schedule(stage: Stage) {
    this.publish({ kind: 'pending', stage })
    this.timer = setTimeout(() => void this.poll(), 2000)
  }

  checkAgain() {
    if (!this.canCheck || this.lifetime.signal.aborted) return
    this.canCheck = false
    this.publish({ kind: 'pending', stage: 'checking' })
    return this.poll()
  }

  private async poll() {
    if (!this.path || this.lifetime.signal.aborted) return
    const { signal } = this.lifetime
    try {
      const response = await fetch(this.path, {
        ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      })
      if (signal.aborted) return
      if (response.status === 404) {
        this.path = undefined
        return this.error('This session has expired or is unavailable. Your recordings are still here.', 'submit')
      }
      if (!response.ok) return this.error('We couldn’t check progress. Check again to resume this job.', 'check')
      const job = parseJob(await response.json())
      if (signal.aborted) return
      if (!job) return this.error('We couldn’t read the result. Check again without sending your files.', 'check')
      if (job.state === 'failed') return this.error(job.message, job.retryable ? 'submit' : null)
      if (job.state === 'ready') return await this.prepare(job.result)
      this.schedule(job.state)
    } catch {
      this.error('We lost the connection. Check progress again without sending your files.', 'check')
    }
  }

  private async prepare(result: PairResult) {
    this.publish({ kind: 'pending', stage: 'decoding' })
    const fixture = await isFixture(result)
    if (this.lifetime.signal.aborted) return
    // Allow small differences in codec padding between FFmpeg and Web Audio.
    if (Math.abs(this.takes.me.duration - result.takes.me.duration) > 0.05 ||
        Math.abs(this.takes.parent.duration - result.takes.parent.duration) > 0.05) {
      return this.error(fixture
        ? 'The test fixture needs 6 seconds on your side and 8 seconds on their side. Choose the matching test files.'
        : 'The returned timings don’t match these recordings. Check both files before continuing.')
    }
    try {
      const [me, parent] = await Promise.all([decode(this.takes.me.file), decode(this.takes.parent.file)])
      if (!this.lifetime.signal.aborted) {
        const search = !fixture && this.path ? privateSearch(this.path, this.lifetime.signal) : undefined
        this.publish({ kind: 'ready', result, buffers: { me, parent }, fixture, search })
      }
    } catch {
      this.error(playbackError, 'check')
    }
  }

  cancel() {
    if (this.lifetime.signal.aborted) return
    this.lifetime.abort()
    clearTimeout(this.timer)
    if (this.path) return this.remove(this.path)
  }

  private async remove(path: string) {
    try {
      const response = await fetch(path, {
        ...options, method: 'DELETE', keepalive: true, signal: AbortSignal.timeout(10_000),
      })
      if (response.status !== 204 && response.status !== 404) this.cleanupFailed()
    } catch {
      this.cleanupFailed()
    }
  }
}
