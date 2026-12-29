import type { Cue, Side } from './types'

// Independent of PairResult. Existing ready jobs need no new fields.
export type AskScope = 'parent_ending' | 'both_endings'
export type AskRequest = { question: string, scope: AskScope }
export type AskStatus = 'answered' | 'partial' | 'unanswered' | 'needs_clarification' | 'out_of_scope'
export type AnswerCoverage = Side | 'both' | 'none'
export type EvidenceRole = 'answer' | 'context'
export type FollowUpTarget = Side | 'both' | null

// Untrusted model output. Only segment references can identify a passage.
export type EvidenceReference = {
  speaker: Side
  startSegmentId: string
  endSegmentId: string
  role: EvidenceRole
}

export type AskSelection = {
  status: AskStatus
  evidence: EvidenceReference[]
  followUpTarget: FollowUpTarget
}

// Resolved against the source recording by the server or offline example.
export type EvidencePassage = {
  speaker: Side
  role: EvidenceRole
  wordIds: [number, number]
  startSeconds: number
  endSeconds: number
  transcript: string
  captions: Cue[]
}

export type AskResult = {
  status: AskStatus
  coverage: AnswerCoverage
  passages: EvidencePassage[]
  followUpTarget: FollowUpTarget
}

export type AskFailure = {
  state: 'failed'
  code: 'INVALID_QUESTION' | 'NOT_FOUND' | 'NOT_READY' | 'RATE_LIMITED' | 'ASK_IN_PROGRESS'
    | 'SEARCH_UNAVAILABLE' | 'SEARCH_TIMEOUT' | 'UNVERIFIED_EVIDENCE'
  message: string
  retryable: boolean
}
