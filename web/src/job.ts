import { z } from 'zod'
import type { Job } from '../../shared/types'

const seconds = z.number().nonnegative()
const wordId = z.int().nonnegative()
const word = z.object({
  id: wordId,
  text: z.string(),
  start: seconds.nullable(),
  end: seconds.nullable(),
  usable: z.literal(false).optional(),
})
const take = z.object({
  language: z.string(),
  duration: z.number().positive(),
  words: z.array(word),
})
const span = z.object({
  ids: z.tuple([wordId, wordId]),
  start: seconds,
  end: seconds,
  text: z.string(),
})
const split = z.object({
  lastShared: word,
  firstAfter: word,
  stopSeconds: seconds,
  resumeSeconds: seconds,
}).nullable()
const cues = z.array(z.object({ start: seconds, end: seconds, en: z.string() }))

function both<T extends z.ZodType>(schema: T) {
  return z.object({ me: schema, parent: schema })
}

const result = z.object({
  version: z.literal(1),
  takes: both(take),
  proposal: z.object({
    status: z.literal('proposed'),
    links: z.array(both(span)).max(3),
    split: both(split),
    warnings: z.array(z.string()),
  }),
  captions: both(cues),
}).refine(({ takes, proposal }) =>
  proposal.links.every(link =>
    (['me', 'parent'] as const).every(side => {
      const { start, end } = link[side]
      return start < end && end <= takes[side].duration
    }),
  ),
)

const job = z.discriminatedUnion('state', [
  z.object({ state: z.enum(['queued', 'transcribing', 'aligning', 'translating']) }),
  z.object({ state: z.literal('ready'), result }),
  z.object({
    state: z.literal('failed'),
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
  }),
])

// Treat both imported JSON and future HTTP responses as untrusted at this boundary.
export function parseJob(value: unknown): Job | null {
  const parsed = job.safeParse(value)
  return parsed.success ? parsed.data : null
}
