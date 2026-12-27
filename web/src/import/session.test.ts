import { describe, expect, it } from 'vitest'
import type { Side } from '../../../shared/types'
import { bothApproved, initialSession, sessionReducer } from './session'

const first = new File(['one'], 'first.wav')
const second = new File(['two'], 'second.wav')
const retake = new File(['new'], 'first.wav')

function approve(state: typeof initialSession, side: Side, file: File) {
  const selecting = sessionReducer(state, { type: 'select', side, file })
  const loaded = sessionReducer(selecting, { type: 'loaded', file, duration: 6 })
  expect(loaded.takes[side]?.approved).toBe(false)
  const approved = sessionReducer(loaded, { type: 'consent', approved: true })
  return sessionReducer(approved, { type: 'pair' })
}

describe('private recording approvals', () => {
  it('requires two separate approvals, in either order', () => {
    const one = approve(initialSession, 'parent', second)
    expect(sessionReducer(one, { type: 'continue' }).screen.kind).toBe('pair')
    const two = approve(one, 'me', first)
    expect(sessionReducer(two, { type: 'continue' }).screen.kind).toBe('ready')
  })

  it('lets a speaker finish review without approving, or withdraw approval later', () => {
    const pair = approve(approve(initialSession, 'me', first), 'parent', second)
    const review = sessionReducer(pair, { type: 'review', side: 'me' })
    const withdrawn = sessionReducer(review, { type: 'consent', approved: false })
    const saved = sessionReducer(withdrawn, { type: 'pair' })
    expect(saved.takes.me).toMatchObject({ approved: false, file: first })
    expect(saved.takes.parent?.approved).toBe(true)
    expect(sessionReducer(saved, { type: 'continue' }).screen.kind).toBe('pair')
  })

  it('drops only the replaced approval even with an identical filename', () => {
    const pair = approve(approve(initialSession, 'me', first), 'parent', second)
    const pending = sessionReducer(pair, { type: 'select', side: 'me', file: retake })
    expect(bothApproved(pending.takes)).toBe(false)
    expect(pending.takes.me).toBeNull()
    const next = sessionReducer(pending, { type: 'loaded', file: retake, duration: 7 })
    expect(next.takes.me?.approved).toBe(false)
    expect(next.takes.parent).toBe(pair.takes.parent)
    const discarded = sessionReducer(next, { type: 'discard' })
    expect(discarded.takes.me).toBeNull()
    expect(discarded.takes.parent).toBe(pair.takes.parent)
  })

  it('ignores stale results after replacement, cancellation or clearing', () => {
    const earlier = sessionReducer(initialSession, { type: 'select', side: 'me', file: first })
    const later = sessionReducer(earlier, { type: 'select', side: 'me', file: retake })
    const cancelled = sessionReducer(earlier, { type: 'pair' })
    for (const state of [later, cancelled, initialSession]) {
      expect(sessionReducer(state, { type: 'loaded', file: first, duration: 9 })).toBe(state)
      expect(sessionReducer(state, { type: 'failed', file: first, message: 'Error' })).toBe(state)
    }
  })

  it('removes an unplayable take and clears its approval', () => {
    const pair = approve(initialSession, 'me', first)
    const review = sessionReducer(pair, { type: 'review', side: 'me' })
    const failed = sessionReducer(review, { type: 'failed', file: first, message: 'Error' })
    expect(failed.takes.me).toBeNull()
    expect(failed.screen.kind).toBe('error')
  })
})
