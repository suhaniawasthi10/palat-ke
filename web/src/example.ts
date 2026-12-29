import { z } from 'zod'
import type { Both, PairResult } from '../../shared/types'
import { parseJob } from './job.ts'
import { decodeRecording } from './import/recording.ts'
import { applyReview, initialReview, sides } from './player/review.ts'
import { heardPhrase, type Question } from './player/question.ts'
import { prepareTrainQuestions, type ExampleQuestions } from './ask/exampleQuestions.ts'

const label = z.string().trim().min(1).max(48)
const metadata = z.strictObject({
  approvedForPublication: z.literal(true),
  setting: label,
  people: label,
  otherSide: label,
  goodbye: label,
  narration: label.optional(),
  momentLabels: z.array(label).max(3).optional(),
  question: z.string().trim().min(1).max(200),
  questionSet: label.optional(),
  audio: z.strictObject({
    me: z.string().regex(/^me\.(wav|mp3|m4a|ogg|webm|flac)$/),
    parent: z.string().regex(/^parent\.(wav|mp3|m4a|ogg|webm|flac)$/),
  }),
  result: z.unknown(),
})

export type Example = {
  result: PairResult
  buffers: Both<AudioBuffer>
  setting: string
  people: string
  description: string
  names?: Both<string>
  momentNames?: ReadonlyMap<number, string>
  goodbye?: string
  question?: Question
  exampleQuestions?: ExampleQuestions
}

// Validate the static package at build time and again at the browser boundary.
export function parseRelease(input: unknown) {
  const data = metadata.safeParse(input)
  if (!data.success) return null
  const job = parseJob({ state: 'ready', result: data.data.result })
  if (job?.state !== 'ready') return null
  const result = applyReview(job.result, initialReview(job.result))
  const { split, links } = result.proposal
  if (!split.me || !split.parent || !links.length || links.length !== job.result.proposal.links.length) return null
  for (const side of sides) {
    const cues = result.captions[side]
    const cut = split[side]!
    if (!cues.length || cues.length !== job.result.captions[side].length ||
        !cues.some(cue => cue.end <= cut.stopSeconds) ||
        !cues.some(cue => cue.start >= cut.resumeSeconds)) return null
  }
  const cue = heardPhrase(result.captions.parent, split.parent.resumeSeconds, result.takes.parent.duration)
  if (!cue) return null
  // Key by the original word so rejecting a match can't shift another label onto it.
  const labels = data.data.momentLabels
  if (labels && labels.length !== links.length) return null
  const momentNames = new Map(job.result.proposal.links.map((link, i) =>
    [link.me.ids[0], labels?.[i] ?? link.me.text]))
  return { ...data.data, result, momentNames, question: { text: data.data.question, cue } }
}

export async function loadRelease(): Promise<Example | null> {
  const signal = AbortSignal.timeout(20_000)
  async function asset(name: string) {
    const response = await fetch('./example/' + name, { signal, credentials: 'omit', redirect: 'error' })
    if (!response.ok) throw new Error('Example unavailable')
    return response
  }
  try {
    const release = parseRelease(await (await asset('story.json')).json())
    if (!release) return null
    const { result, audio, setting, people, otherSide, goodbye, question } = release
    const [meBytes, parentBytes] = await Promise.all(sides.map(async side => (await asset(audio[side])).arrayBuffer()))
    if (!meBytes || !parentBytes || !meBytes.byteLength || !parentBytes.byteLength) return null
    if (meBytes.byteLength === parentBytes.byteLength) {
      const other = new Uint8Array(parentBytes)
      if (new Uint8Array(meBytes).every((byte, i) => byte === other[i])) return null
    }
    const [me, parent] = await Promise.all([decodeRecording(meBytes), decodeRecording(parentBytes)])
    const buffers = { me, parent }
    if (sides.some(side => Math.abs(buffers[side].duration - result.takes[side].duration) > .05)) return null
    const exampleQuestions = release.questionSet === 'train-v1' ? prepareTrainQuestions(result) : undefined
    return { result, buffers, setting, people, exampleQuestions, names: { me: 'Your side', parent: otherSide },
      goodbye, question, momentNames: release.momentNames, description: release.narration ?? 'Recorded example' }
  } catch {
    return null
  }
}
