import { useLayoutEffect, useRef, useState } from 'react'
import type { AskRequest, AskResult, AskScope } from '../../../shared/ask'
import type { Both, PairResult } from '../../../shared/types'
import type { ExampleQuestions } from './busQuestions'
import { parseAskRequest, parseAskResult } from './contract'
import { Evidence } from './Evidence'
import { ShareQuestion } from './ShareQuestion'
import './memory.css'

type Props = {
  saved?: ReturnType<ExampleQuestions>
  search?: (request: AskRequest, signal: AbortSignal) => Promise<unknown>
  scope: AskScope
  source: PairResult
  buffers: Both<AudioBuffer>
  names: Both<string>
  paused: boolean
  onBack: () => void
}

function Threads() {
  return (
    <svg className="memory-knot" aria-hidden="true" viewBox="0 0 360 52" fill="none">
      <path stroke="var(--orange)" d="M0 34C78 34 91 2 146 20S211 57 223 33C236 4 181 9 181 26S260 36 360 16" />
      <path stroke="var(--blue)" d="M0 18C98 7 135 58 168 34C203 8 132 0 137 26S185 42 222 24S294 36 360 34" />
      <circle cx="181" cy="26" r="3.5" fill="var(--paper)" />
    </svg>
  )
}

function outcome(result: AskResult, names: Both<string>) {
  switch (result.status) {
    case 'answered': return result.coverage === 'both' ? 'Both sides remember'
      : result.coverage === 'me' ? names.me : names.parent
    case 'partial': return 'Part of the answer'
    case 'unanswered': return 'Some things are still yours to ask.'
    case 'needs_clarification': return 'Could you ask that a little differently?'
    case 'out_of_scope': return 'Try a question about this goodbye.'
  }
}

function focusHeading(node: HTMLHeadingElement | null) {
  node?.focus()
}

export function AskMemory({ saved, search, scope, source, buffers, names, paused, onBack }: Props) {
  const [page, setPage] = useState(0)
  const [draft, setDraft] = useState('')
  const [answer, setAnswer] = useState<{ question: string, result: AskResult }>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [])

  async function submit() {
    if (!search || request.current) return
    const input = parseAskRequest({ question: draft, scope })
    if (!input) return setError(draft.trim() ? 'Keep your question to 300 characters.' : 'Enter a question first.')
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const response = await search(input, controller.signal)
      if (controller.signal.aborted) return
      const result = parseAskResult(response, source, scope)
      if (result) setAnswer({ question: input.question, result })
      else setError('We couldn’t verify those passages. Please try again.')
    } catch {
      if (!controller.signal.aborted) setError('We couldn’t search this memory. Please try again.')
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }

  function again() {
    request.current?.abort()
    request.current = null
    setLoading(false)
    setAnswer(undefined)
    setError('')
    if (answer) setDraft('')
  }

  const result = answer?.result
  const shareable = result?.status === 'unanswered' || result?.status === 'partial'
  return (
    <section className="after memory" aria-labelledby="memory-title"
      onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) onBack() }}>
      {answer && result ? (
        <div className="memory-result">
          <p className="memory-label">{outcome(result, names)}</p>
          <h2 id="memory-title" ref={focusHeading} tabIndex={-1} dir="auto">{answer.question}</h2>
          {shareable && <p className="memory-note">{result.status === 'partial'
            ? 'The recordings answer part of this. Ask the rest on your next call.'
            : result.passages.length ? 'This moment comes close, but neither side answers that question here.'
              : 'Neither side mentions this in the parts you’ve heard.'}</p>}
          {result.passages.length > 0
            ? <Evidence passages={result.passages} buffers={buffers} names={names} paused={paused} />
            : <Threads />}
          {shareable && <ShareQuestion question={answer.question} />}
          <button className="quiet ask-again" onClick={again}>Ask another question ↗</button>
        </div>
      ) : loading ? (
        <div className="memory-loading">
          <Threads />
          <h2 id="memory-title" ref={focusHeading} tabIndex={-1} role="status">Looking through both memories…</h2>
          <button className="quiet" onClick={again}>Cancel</button>
        </div>
      ) : (
        <div className="memory-start">
          <h2 ref={search ? undefined : focusHeading} id="memory-title" tabIndex={-1}>Ask the <i>memory.</i></h2>
          <Threads />
          {search && (
            <form onSubmit={event => { event.preventDefault(); void submit() }}>
              <label htmlFor="memory-input">What have you always wondered?</label>
              <div>
                <input id="memory-input" dir="auto" autoFocus enterKeyHint="send"
                  value={draft} placeholder="Ask about this memory…" autoComplete="off"
                  onChange={event => { setDraft(event.target.value); setError('') }} />
                <button aria-label="Ask question" type="submit">→</button>
              </div>
              {error && <p role="alert">{error}</p>}
            </form>
          )}
          {saved && <>
            <p className="memory-label">{saved.label}</p>
            <div className="memory-suggestions" aria-live="polite">
              {saved.pages[page]?.map(item => (
                <button key={item.id} onClick={() => setAnswer(item)}>
                  <span dir="auto">{item.question}</span><span aria-hidden="true">↗</span>
                </button>
              ))}
            </div>
            {saved.pages.length > 1 && <button className="quiet more-questions"
              onClick={() => setPage((page + 1) % saved.pages.length)}>
              More questions <span aria-hidden="true">→</span>
            </button>}
          </>}
        </div>
      )}
      <button className="quiet memory-back" onClick={onBack}>← Back to story</button>
    </section>
  )
}
