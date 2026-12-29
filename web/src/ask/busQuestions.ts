import type { AskResult, AskScope, EvidencePassage, EvidenceRole } from '../../../shared/ask'
import type { PairResult, Side } from '../../../shared/types'
import { parseAskResult } from './contract.ts'

type Reference = [Side, number, number, EvidenceRole]
type ReviewedQuestion = Pick<AskResult, 'status' | 'followUpTarget'> & {
  id: string
  question: string
  evidence: Reference[]
  needsBothEndings?: boolean
}

// Reviewed against the two recordings in the bus-v1 release. Word IDs are
// inclusive and local to each role. No copied transcripts or playback clocks.
const questions: ReviewedQuestion[] = [
  {
    id: 'jacket', question: 'What happened with the jacket?',
    status: 'answered', followUpTarget: null,
    evidence: [['me', 45, 62, 'answer'], ['parent', 0, 12, 'answer']],
  },
  {
    id: 'after', question: 'What did Papa do after the bus left?',
    status: 'answered', followUpTarget: null,
    evidence: [['parent', 46, 60, 'answer']],
  },
  {
    id: 'waving', question: 'Why did Papa keep waving?',
    status: 'unanswered', followUpTarget: 'parent',
    evidence: [['parent', 61, 88, 'context']],
  },
  {
    id: 'food', question: 'बस स्टैंड पर दोनों ने क्या खाया?',
    status: 'answered', followUpTarget: null,
    evidence: [['me', 28, 44, 'answer'], ['parent', 13, 23, 'answer']],
  },
  {
    id: 'petrol', question: 'Petrol ke liye kab ruke the?',
    status: 'answered', followUpTarget: null,
    evidence: [['me', 7, 19, 'answer'], ['parent', 24, 35, 'answer']],
  },
  {
    id: 'flyover', question: 'How far did Papa follow the bus, and why?',
    status: 'partial', followUpTarget: 'parent',
    evidence: [['parent', 46, 60, 'answer']],
  },
  {
    id: 'colour', question: 'What colour was the jacket?',
    status: 'unanswered', followUpTarget: 'both', evidence: [],
  },
  {
    id: 'outside', question: 'Did she look outside after boarding?',
    status: 'answered', followUpTarget: null, needsBothEndings: true,
    evidence: [['me', 73, 92, 'answer']],
  },
]

function resolve(source: PairResult, [speaker, first, last, role]: Reference): EvidencePassage | null {
  const { words } = source.takes[speaker]
  const startSeconds = words[first]?.start
  const endSeconds = words[last]?.end
  if (startSeconds == null || endSeconds == null) return null
  const transcript = words.slice(first, last + 1).map(word => word.text).join(' ').trim()
  const captions = source.captions[speaker].filter(cue => cue.start >= startSeconds && cue.end <= endSeconds)
  return { speaker, role, wordIds: [first, last], startSeconds, endSeconds, transcript, captions }
}

type Suggestion = { id: string, question: string, result: AskResult }
export type ExampleQuestions = (current: PairResult, scope: AskScope | null) =>
  { label: string, pages: Suggestion[][] } | null

// Only reuse a complete, already released suggestion. Paraphrases and private
// questions have no match here and must go through live retrieval.
export function reviewedQuestion(saved: ReturnType<ExampleQuestions> | undefined, draft: string) {
  const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*\?$/, '')
  const question = normalize(draft)
  return saved?.pages.flat().find(item => normalize(item.question) === question)
}

// Bind only to the public release loaded by loadRelease. The caller selects
// from a page of suggestions. There is no free-text fallback or model request.
export function prepareBusQuestions(source: PairResult): ExampleQuestions {
  return (current, scope) => {
    if (!scope || current.takes !== source.takes) return null
    const available: Suggestion[] = []
    for (const { id, question, status, followUpTarget, needsBothEndings, evidence } of questions) {
      if (needsBothEndings && scope !== 'both_endings') continue
      const passages = evidence.map(ref => resolve(source, ref))
      const answers = new Set(evidence.filter(ref => ref[3] === 'answer').map(ref => ref[0]))
      const coverage = answers.size === 2 ? 'both' : answers.values().next().value ?? 'none'
      // Recheck the entire answer against the listener's current goodbye cuts.
      // A missing passage must never turn a two-sided answer into a one-sided one.
      const result = parseAskResult({ status, followUpTarget, passages, coverage }, current, scope)
      if (result) available.push({ id, question, result })
    }
    const pages: Suggestion[][] = []
    for (let i = 0; i < available.length; i += 3) pages.push(available.slice(i, i + 3))
    return pages.length ? { label: 'Preprocessed example · Try a question', pages } : null
  }
}
