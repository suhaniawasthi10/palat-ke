import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AskRequest } from '../../../shared/ask'
import fixture from '../../../shared/fixture.json'
import { parseJob } from '../job'
import { applyReview, choices, initialReview } from '../player/review'
import { exampleAvailable, exampleSearch, privateSearch, sameSearchCuts } from './search'

const request = vi.fn<typeof fetch>()
const input: AskRequest = { question: '  पापा ने क्या किया? ', scope: 'parent_ending' }
const path = '/api/pairs/1234567890abcdef'
const absent = { status: 'unanswered', coverage: 'none', passages: [], followUpTarget: 'both' }
const signal = () => new AbortController().signal
beforeEach(() => { vi.stubGlobal('fetch', request.mockReset()) })
afterEach(() => vi.unstubAllGlobals())

describe('live memory search', () => {
  it('checks availability without sending a question, cookies or audio', async () => {
    request.mockResolvedValueOnce(Response.json({ available: true }))
      .mockResolvedValueOnce(Response.json({ available: false }))
      .mockResolvedValueOnce(new Response('<html>static site</html>'))
      .mockRejectedValueOnce(new Error('offline'))
    expect(await exampleAvailable(signal())).toBe(true)
    for (let i = 0; i < 3; i++) expect(await exampleAvailable(signal())).toBe(false)
    for (const [url, options] of request.mock.calls) {
      expect(url).toBe('/api/example/ask')
      expect(options?.credentials).toBe('omit')
      expect(options?.body).toBeUndefined()
    }
  })

  it('isolates the public example from owned searches, preserving language and scope', async () => {
    request.mockResolvedValueOnce(Response.json(absent)).mockResolvedValueOnce(Response.json(absent))
    const owned = privateSearch(path, signal())!
    expect(await exampleSearch(input, signal())).toEqual(absent)
    const second = { question: 'Papa ne kya kiya?', scope: 'both_endings' } as const
    expect(await owned(second, signal())).toEqual(absent)
    const [firstCall, secondCall] = request.mock.calls
    expect(firstCall).toEqual(['/api/example/ask', expect.objectContaining({
      method: 'POST', credentials: 'omit', body: JSON.stringify({ ...input, question: input.question.trim() }),
    })])
    expect(secondCall).toEqual([path + '/ask', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      body: JSON.stringify(second),
    })])
  })

  it('blocks untrusted paths, extra fields, invalid scopes and oversized questions', async () => {
    for (const url of ['https://example.com', '/api/example', path + '/..', path + '?id=2', path + '/ask']) {
      expect(privateSearch(url, signal())).toBeUndefined()
    }
    for (const fields of [{ guess: 'secret' }, { scope: 'all' }, { question: 'x'.repeat(301) }]) {
      await expect(exampleSearch({ ...input, ...fields } as AskRequest, signal())).rejects.toThrow(/300/)
    }
    expect(request).not.toHaveBeenCalled()
  })

  it.each(['session', 'screen'])('aborts in-flight work on %s exit and ignores late success', async exit => {
    const session = new AbortController()
    const screen = new AbortController()
    const owned = privateSearch(path, session.signal)!
    request.mockResolvedValueOnce(Response.json(absent))
    const promise = owned(input, screen.signal)
    if (exit === 'session') session.abort()
    else screen.abort()
    expect(request.mock.calls[0]![1]!.signal?.aborted).toBe(true)
    await expect(promise).rejects.toThrow()
    if (exit === 'session') {
      await expect(owned(input, signal())).rejects.toThrow(/expired/)
      expect(request).toHaveBeenCalledOnce()
    }
  })

  it.each([
    [404, 'NOT_FOUND', /expired/], [429, 'RATE_LIMITED', /minute/],
    [504, 'SEARCH_TIMEOUT', /too long/], [502, 'UNVERIFIED_EVIDENCE', /verify/],
    [409, 'ASK_IN_PROGRESS', /running/], [503, 'unknown', /unavailable/],
  ] as const)('maps %s to safe feedback without retrying', async (status, code, message) => {
    request.mockResolvedValueOnce(Response.json({ state: 'failed', code, message: 'private text' }, { status }))
    await expect(privateSearch(path, signal())!(input, signal())).rejects.toThrow(message)
    expect(request).toHaveBeenCalledOnce()
  })

  it('requires verified matching goodbye points for live search, even after local edits', () => {
    const job = parseJob(fixture)
    if (job?.state !== 'ready') throw new Error('Missing fixture')
    const { result } = job
    const review = initialReview(result)
    review.rejected.push(0)
    expect(sameSearchCuts(result, applyReview(result, review))).toBe(true)
    review.split.me = choices(result.takes.me, review.split.me)[0]!
    expect(sameSearchCuts(result, applyReview(result, review))).toBe(false)
    review.split.me = null
    expect(sameSearchCuts(result, applyReview(result, review))).toBe(false)
    expect(sameSearchCuts(result, structuredClone(result))).toBe(false)
  })
})
