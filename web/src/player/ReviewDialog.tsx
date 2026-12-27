import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Both, Cut, PairResult, Side, TimedTake } from '../../../shared/types'
import { browserAudio, type Running } from './audio'
import { applyReview, choices, sides, validLinks, type Review } from './review'

type Props = {
  source: PairResult
  buffers: Both<AudioBuffer>
  names: Both<string>
  saved: Review
  onCancel: () => void
  onApply: (draft: Review) => void
}

function seconds(time: number) {
  return Number(time.toFixed(3)) + 's'
}

function cutId(cut: Cut | null) {
  return cut ? cut.lastShared.id + '-' + cut.firstAfter.id : ''
}

function context(take: TimedTake, cut: Cut) {
  const end = cut.lastShared.id
  const start = cut.firstAfter.id
  const phrase = (from: number, to: number) => take.words.slice(from, to).map(w => w.text).join(' ')
  return seconds(cut.stopSeconds) + ' · ' + phrase(Math.max(0, end - 2), end + 1) + '  /  ' + phrase(start, start + 2)
}

function usePreview(buffers: Both<AudioBuffer>) {
  const audio = useMemo(() => browserAudio(buffers), [buffers])
  const current = useRef<Running | null>(null)
  const [playing, setPlaying] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => () => {
    current.current?.stop()
    current.current = null
    audio.close()
  }, [audio])

  function stop() {
    current.current?.stop()
    current.current = null
    setPlaying(undefined)
    setFailed(false)
  }

  function preview(key: string, side: Side, from: number, to: number, label: string) {
    const active = key === playing
    function toggle() {
      stop()
      if (active) return
      try {
        const finish = (error: boolean) => {
          if (current.current !== running) return
          stop()
          setFailed(error)
        }
        const running = audio.start(side, from, to, () => finish(false), () => finish(true))
        current.current = running
        setPlaying(key)
      } catch {
        setFailed(true)
      }
    }
    return (
      <button className="listen-clip" aria-pressed={active} onClick={toggle}>
        <span aria-hidden="true">{active ? '■' : '▶'}</span> {label}
      </button>
    )
  }
  return { preview, stop, failed }
}

export function ReviewDialog({ source, buffers, names, saved, onCancel, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(saved)
  const { preview, stop, failed } = usePreview(buffers)
  const links = validLinks(source)
  const story = applyReview(source, draft)
  const { split } = story.proposal
  const complete = !!split.me && !!split.parent
  const changed = sides.some(side => cutId(saved.split[side]) !== cutId(split[side])) ||
    links.some((_, i) => saved.rejected.includes(i) !== draft.rejected.includes(i))

  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  function toggleLink(index: number) {
    stop()
    const rejected = draft.rejected.includes(index)
      ? draft.rejected.filter(i => i !== index) : [...draft.rejected, index]
    setDraft({ ...draft, rejected })
  }

  function boundary(side: Side) {
    const take = source.takes[side]
    const options = choices(take, source.proposal.split[side])
    const cut = split[side]
    const dropped = source.captions[side].length - story.captions[side].length
    return (
      <section key={side} className={'boundary ' + side} aria-label={names[side]}>
        <h4>{names[side]}</h4>
        {options.length === 0 ? (
          <p role="status">Too few reliable word times. Go back to recordings and replace this take.</p>
        ) : (
          <>
            <label>Goodbye after
              <select aria-label={names[side] + ' — goodbye after'} value={cutId(cut)} onChange={event => {
                stop()
                const selected = options.find(option => cutId(option) === event.target.value)
                if (selected) setDraft({ ...draft, split: { ...draft.split, [side]: selected } })
              }}>
                {!cut && <option value="" disabled>Choose a word boundary</option>}
                {options.map(option => (
                  <option key={cutId(option)} value={cutId(option)}>{context(take, option)}</option>
                ))}
              </select>
            </label>
            {cut ? (
              <>
                <p className="boundary-times">
                  Stop at {seconds(cut.stopSeconds)} after <bdi>“{cut.lastShared.text}”</bdi><br />
                  Resume at {seconds(cut.resumeSeconds)} with <bdi>“{cut.firstAfter.text}”</bdi>
                </p>
                <div className="clips">
                  {preview(side + '-before', side, Math.max(0, cut.stopSeconds - 3), cut.stopSeconds, 'Before')}
                  {preview(side + '-after', side, cut.resumeSeconds, Math.min(take.duration, cut.resumeSeconds + 3), 'After')}
                </div>
                {!story.captions[side].length ? <p>English captions unavailable.</p>
                  : dropped > 0 && <p>Some captions no longer fit this split and will be hidden.</p>}
              </>
            ) : <p role="status">Set this goodbye before listening.</p>}
          </>
        )}
      </section>
    )
  }

  return createPortal(
    <dialog className="moment-review" ref={dialog} aria-labelledby="review-title" onCancel={onCancel}>
      <div className="review-content">
        <h2 id="review-title">Review <i>moments.</i></h2>
        <p>Edits stay in this tab. Applying changes restarts the story.</p>
        <h3>Shared moments</h3>
        {!links.length && <p>No shared moments to review. Both endings work once both goodbyes are set.</p>}
        {links.map((link, index) => {
          const rejected = draft.rejected.includes(index)
          const included = story.proposal.links.includes(link)
          return (
            <div key={index} className="linked-clips">
              {sides.map(side => (
                <div key={side} className={side}>
                  <h4>{names[side]} · {seconds(link[side].start)}</h4>
                  {included
                    ? preview('link-' + index + side, side, link[side].start, link[side].end, link[side].text)
                    : <p>{rejected ? <s>{link[side].text}</s> : 'Outside the shared part'}</p>}
                </div>
              ))}
              {(included || rejected) && (
                <button className="reject" onClick={() => toggleLink(index)}>
                  {rejected ? 'Undo rejection' : 'Reject link'}
                </button>
              )}
            </div>
          )
        })}
        {links.length > 0 && !story.proposal.links.length && (
          <p role="status">No switches remain. You can still hear both endings.</p>
        )}
        <h3>Where did you part?</h3>
        <p>The slash marks the split. Preview up to three seconds before or after it.</p>
        <div className="boundaries">{sides.map(boundary)}</div>
      </div>
      <div className="review-actions">
        {failed && <p role="alert">Couldn’t play that clip.</p>}
        <button onClick={onCancel}>Cancel</button>
        <button className="apply-review" disabled={!complete || !changed} onClick={() => onApply(draft)}>Apply changes</button>
      </div>
    </dialog>,
    document.body,
  )
}
