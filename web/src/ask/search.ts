import type { AskFailure, AskRequest } from '../../../shared/ask'
import type { PairResult } from '../../../shared/types'
import { sides, validCut } from '../player/review'
import { parseAskRequest } from './contract'

export type MemorySearch = (request: AskRequest, signal: AbortSignal) => Promise<unknown>

const example = '/api/example/ask'
const options = { cache: 'no-store', redirect: 'error', mode: 'same-origin' } as const
const messages: Record<AskFailure['code'], string> = {
  INVALID_QUESTION: 'Enter a question of up to 300 characters.',
  NOT_FOUND: 'This private session has expired or is no longer available.',
  NOT_READY: 'This story isn’t ready yet. Try again in a moment.',
  RATE_LIMITED: 'Please wait a minute before asking again.',
  ASK_IN_PROGRESS: 'Another search is still running. Please wait a moment.',
  UNVERIFIED_EVIDENCE: 'We couldn’t verify the passages for this answer. Try rephrasing your question.',
  SEARCH_UNAVAILABLE: 'Live search is unavailable right now. Please try again later.',
  SEARCH_TIMEOUT: 'The search took too long. Please try again.',
}

export class SearchError extends Error {
  constructor(code: AskFailure['code']) { super(messages[code]) }
}

// Local edits never leave the browser. If the server would search a different
// portion of either recording, even an "unanswered" result could be misleading.
export function sameSearchCuts(source: PairResult, current: PairResult) {
  return source.takes === current.takes && sides.every(side => {
    const original = validCut(source.takes[side], source.proposal.split[side])
    const reviewed = validCut(current.takes[side], current.proposal.split[side])
    return !!original && !!reviewed && original.lastShared.id === reviewed.lastShared.id &&
      original.firstAfter.id === reviewed.firstAfter.id
  })
}

// Only probe when a listener explicitly moves beyond the offline suggestions.
export async function exampleAvailable(signal: AbortSignal) {
  try {
    const response = await fetch(example, {
      ...options, credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    return response.ok && (await response.json())?.available === true
  } catch {
    return false
  }
}

function searchAt(path: string, lifetime?: AbortSignal): MemorySearch {
  return async (request, signal) => {
    const input = parseAskRequest(request)
    if (!input) throw new SearchError('INVALID_QUESTION')
    const deadline = AbortSignal.timeout(20_000)
    const combined = AbortSignal.any(lifetime ? [lifetime, signal, deadline] : [signal, deadline])
    try {
      combined.throwIfAborted()
      const response = await fetch(path, {
        ...options, method: 'POST', credentials: lifetime ? 'same-origin' : 'omit',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: combined,
      })
      const body: unknown = await response.json()
      combined.throwIfAborted()
      if (response.ok) return body
      // Never surface arbitrary provider, proxy or server strings.
      if (body && typeof body === 'object' && 'state' in body && body.state === 'failed' && 'code' in body &&
          typeof body.code === 'string' && Object.hasOwn(messages, body.code)) {
        throw new SearchError(body.code as AskFailure['code'])
      }
      throw new SearchError('SEARCH_UNAVAILABLE')
    } catch (error) {
      if (lifetime?.aborted) throw new SearchError('NOT_FOUND')
      if (deadline.aborted) throw new SearchError('SEARCH_TIMEOUT')
      if (error instanceof SearchError) throw error
      throw new SearchError('SEARCH_UNAVAILABLE')
    }
  }
}

export const exampleSearch = searchAt(example)

export function privateSearch(jobPath: string, lifetime: AbortSignal) {
  if (!/^\/api\/pairs\/[\w-]{16,64}$/.test(jobPath)) return undefined
  return searchAt(jobPath + '/ask', lifetime)
}
