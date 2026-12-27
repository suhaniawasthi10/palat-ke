import { describe, expect, it } from 'vitest'
import fixture from '../../shared/fixture.json'
import { parseJob } from './job'

describe('parseJob', () => {
  it('preserves the shared fixture, including a zero start on only one clock', () => {
    const job = parseJob(fixture)
    expect(job).toEqual(fixture)
    if (job?.state !== 'ready') throw new Error('Expected ready job')
    expect(job.result.takes.me.duration).toBe(6)
    expect(job.result.takes.parent.duration).toBe(8)
    expect(job.result.proposal.links).toHaveLength(1)
    expect(job.result.proposal.links[0]?.me.start).toBe(0)
    expect(job.result.proposal.links[0]?.parent.start).toBe(2)
  })

  it.each(['queued', 'transcribing', 'aligning', 'translating'])(
    'does not expose a result while %s', state => {
      expect(parseJob({ state, result: fixture.result })).toEqual({ state })
    },
  )

  it('keeps failure details separate from ready results', () => {
    const failure = { state: 'failed', code: 'invalid', message: 'Invalid input', retryable: false }
    expect(parseJob(failure)).toEqual(failure)
  })

  it('accepts unresolved splits, untimed tokens and zero links', () => {
    const { takes, proposal } = fixture.result
    const words = [{ id: 0, text: 'Hello', start: null, end: null }]
    const result = {
      ...fixture.result,
      takes: { ...takes, me: { ...takes.me, words } },
      proposal: { ...proposal, links: [], split: { me: null, parent: null } },
    }
    const data = { state: 'ready', result }
    expect(parseJob(data)).toEqual(data)
  })

  it('rejects invalid or unsupported responses and out-of-range spans', () => {
    expect(parseJob(null)).toBeNull()
    expect(parseJob({ state: 'ready' })).toBeNull()
    expect(parseJob({ ...fixture, result: { ...fixture.result, version: 2 } })).toBeNull()
    const input = structuredClone(fixture)
    input.result.takes.parent.duration = 3
    expect(parseJob(input)).toBeNull()
  })
})
