import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fixture from '../../../shared/fixture.json'
import { PairJob, type PairState } from './pairJob'

const request = vi.fn<typeof fetch>()
const accepted = () => Response.json({ id: 'job-1' }, { status: 202 })
const deleted = () => new Response(null, { status: 204 })
const tick = () => vi.advanceTimersByTimeAsync(2000)

function setup() {
  const takes = {
    me: { file: new File(['first'], 'my name.wav'), duration: 6, approved: true },
    parent: { file: new File(['second'], 'private.m4a'), duration: 8, approved: true },
  }
  const states: PairState[] = []
  const cleanupFailed = vi.fn()
  const job = new PairJob(takes, state => states.push(state), cleanupFailed)
  return { job, states, takes, cleanupFailed, latest: () => states.at(-1) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', request.mockReset())
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData(bytes: ArrayBuffer) { return { source: new TextDecoder().decode(bytes) } }
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('private processing', () => {
  it('requires both approvals even when called outside the UI', async () => {
    const { job, takes } = setup()
    takes.parent.approved = false
    await job.start()
    expect(request).not.toHaveBeenCalled()
  })

  it('sends only the four agreed fields once and keeps the local filenames private', async () => {
    const { job } = setup()
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(deleted())
    await Promise.all([job.start(), job.start()])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('/api/pairs', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: expect.any(FormData),
    }))
    const data = request.mock.calls[0]![1]!.body as FormData
    expect([...data.keys()].sort()).toEqual(['me', 'meConsent', 'parent', 'parentConsent'])
    for (const side of ['me', 'parent']) expect(data.get(side + 'Consent')).toBe('true')
    expect((data.get('me') as File).name).toBe('me.wav')
    expect((data.get('parent') as File).name).toBe('parent.m4a')
    expect(await (data.get('me') as File).text()).toBe('first')
    expect(await (data.get('parent') as File).text()).toBe('second')
    await job.cancel()
    await tick()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('polls at two-second intervals until ready and maps original buffers to their own clocks', async () => {
    const { job, latest, states } = setup()
    request.mockResolvedValueOnce(accepted())
    for (const state of ['queued', 'transcribing', 'aligning', 'translating']) {
      request.mockResolvedValueOnce(Response.json({ state }))
    }
    request.mockResolvedValueOnce(Response.json(fixture)).mockResolvedValueOnce(deleted())
    await job.start()
    await vi.advanceTimersByTimeAsync(1999)
    expect(request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(8001)
    await vi.dynamicImportSettled()
    expect(states.map(s => s.kind === 'pending' ? s.stage : s.kind)).toEqual([
      'sending', 'queued', 'queued', 'transcribing', 'aligning', 'translating', 'decoding', 'ready',
    ])
    expect(latest()).toMatchObject({
      kind: 'ready', fixture: true, buffers: { me: { source: 'first' }, parent: { source: 'second' } },
    })
    const ready = latest()
    if (ready?.kind === 'ready') expect(ready.search).toBeUndefined()
    await tick()
    expect(request).toHaveBeenCalledTimes(6)
    await job.cancel()
    expect(request).toHaveBeenLastCalledWith('/api/pairs/job-1', expect.objectContaining({ method: 'DELETE' }))
  })

  it('uses the ready job for search and loses access on cancellation', async () => {
    const { job, latest } = setup()
    const id = 'private-0123456789'
    const result = structuredClone(fixture.result)
    result.takes.me.words[0]!.text = 'Chimes'
    request.mockResolvedValueOnce(Response.json({ id }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ state: 'ready', result }))
      .mockResolvedValueOnce(Response.json({ status: 'unanswered' }))
      .mockResolvedValueOnce(deleted())
    await job.start()
    await tick()
    await vi.dynamicImportSettled()
    const state = latest()
    if (state?.kind !== 'ready' || !state.search) throw new Error('Expected a searchable job')
    const input = { question: 'What rang?', scope: 'parent_ending' } as const
    await state.search(input, new AbortController().signal)
    expect(request.mock.lastCall?.[0]).toBe('/api/pairs/' + id + '/ask')
    await job.cancel()
    await expect(state.search(input, new AbortController().signal)).rejects.toThrow(/expired/)
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('preserves warnings and distinguishes results that differ from the test fixture', async () => {
    const { job, latest } = setup()
    const result = structuredClone(fixture.result)
    const warnings = ['Captions unavailable']
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(Response.json({
      state: 'ready', result: { ...result, proposal: { ...result.proposal, warnings } },
    }))
    await job.start()
    await tick()
    await vi.dynamicImportSettled()
    expect(latest()).toMatchObject({ kind: 'ready', fixture: false, result: { proposal: { warnings } } })
  })

  it('rejects a fixture on the wrong audio clocks', async () => {
    const { job, latest, takes } = setup()
    takes.parent.duration = 4
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(Response.json(fixture))
    await job.start()
    await tick()
    await vi.dynamicImportSettled()
    expect(latest()).toMatchObject({ kind: 'error', message: expect.stringContaining('test fixture') })
  })

  it('never resubmits an ambiguous POST or leaks its exception', async () => {
    const { job, latest } = setup()
    request.mockRejectedValueOnce(new Error('private response'))
    await job.start()
    await tick()
    await job.checkAgain()
    expect(request).toHaveBeenCalledTimes(1)
    expect(latest()).toMatchObject({ kind: 'error', retry: 'submit', message: expect.stringContaining('credits') })
    expect(JSON.stringify(latest())).not.toContain('private response')
  })

  it('explains the server cap without suggesting another paid submission', async () => {
    const { job, latest } = setup()
    request.mockResolvedValueOnce(Response.json({
      state: 'failed', code: 'LIVE_JOB_LIMIT', message: 'Limit reached.', retryable: false,
    }, { status: 429 }))
    await job.start()
    await tick()
    expect(latest()).toMatchObject({ kind: 'error', retry: null, message: expect.stringContaining('still in this tab') })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('treats an invalid job ID as unconfirmed and never fetches an untrusted URL', async () => {
    const { job, latest } = setup()
    request.mockResolvedValueOnce(Response.json({ id: '../other' }, { status: 202 }))
    await job.start()
    await tick()
    expect(request).toHaveBeenCalledTimes(1)
    expect(latest()).toMatchObject({ kind: 'error' })
  })

  it('checks the same job on explicit retry after a malformed or dropped poll', async () => {
    const { job, latest } = setup()
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(Response.json({ invalid: true }))
      .mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json({ state: 'transcribing' }))
    await job.start()
    await tick()
    await tick()
    expect(request).toHaveBeenCalledTimes(2)
    expect(latest()).toMatchObject({ kind: 'error', retry: 'check' })
    await Promise.all([job.checkAgain(), job.checkAgain()])
    expect(request).toHaveBeenCalledTimes(3)
    expect(latest()).toMatchObject({ kind: 'error', retry: 'check' })
    await job.checkAgain()
    expect(latest()).toMatchObject({ stage: 'transcribing' })
    for (const [url, init] of request.mock.calls.slice(1)) {
      expect(url).toBe('/api/pairs/job-1')
      expect(init?.method ?? 'GET').toBe('GET')
    }
  })

  it('stops on expiry without retrying or deleting an inaccessible job', async () => {
    const { job, latest } = setup()
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(new Response(null, { status: 404 }))
    await job.start()
    await tick()
    expect(latest()).toMatchObject({ kind: 'error', message: expect.stringContaining('expired') })
    await tick()
    await job.cancel()
    expect(request).toHaveBeenCalledTimes(2)
  })

  it.each([403, 415, 429, 503, 200])('handles a failed job response with status %s', async status => {
    const { job, latest } = setup()
    if (status === 200) request.mockResolvedValueOnce(accepted())
    request.mockResolvedValueOnce(Response.json({
      state: 'failed', code: 'FAILED', message: 'Try another recording.', retryable: status === 429,
    }, { status }))
    await job.start()
    await tick()
    await tick()
    expect(latest()).toEqual({
      kind: 'error', message: 'Try another recording.', retry: status === 429 ? 'submit' : null,
    })
    expect(request).toHaveBeenCalledTimes(status === 200 ? 2 : 1)
  })

  it('deletes a late POST acknowledgement once even after clearing', async () => {
    const { job, states } = setup()
    request.mockResolvedValueOnce(accepted()).mockResolvedValueOnce(deleted())
    const starting = job.start()
    await job.cancel()
    expect(request.mock.calls[0]![1]!.signal?.aborted).toBe(true)
    await starting
    await job.cancel()
    await tick()
    expect(states).toEqual([{ kind: 'pending', stage: 'sending' }])
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenLastCalledWith('/api/pairs/job-1', expect.objectContaining({ method: 'DELETE', keepalive: true }))
  })

  it('ignores a stale ready result after cancellation and reports unconfirmed deletion', async () => {
    const { job, latest, cleanupFailed } = setup()
    let deliver!: (response: Response) => void
    request.mockResolvedValueOnce(accepted())
      .mockReturnValueOnce(new Promise(resolve => { deliver = resolve }))
      .mockRejectedValueOnce(new Error())
    await job.start()
    await tick()
    await tick()
    expect(request).toHaveBeenCalledTimes(2)
    await job.cancel()
    deliver(Response.json(fixture))
    await tick()
    expect(latest()).toMatchObject({ stage: 'queued' })
    expect(cleanupFailed).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledTimes(3)
  })
})
