import { useEffect, useMemo, useRef, useState } from 'react'
import type { Both, PairResult, Side } from '../../../shared/types'
import { crossing, peaks } from './wave'
import { sides } from './review'
import type { Playback } from './playback'

type Props = {
  buffers: Both<AudioBuffer>
  result: PairResult
  links: Playback['links']
  times: Both<number>
  divider: number
  side: Side
  linked: boolean
}

function Trace({ buffer, end, side, time, divider, links, columns, active }: {
  buffer: AudioBuffer, end: number, side: Side, time: number, divider: number,
  links: Props['links'], columns: number, active: boolean,
}) {
  const samples = useMemo(() => peaks(buffer, end, columns), [buffer, end, columns])
  const curve = useMemo(() => {
    let line = ''
    let bars = ''
    samples.forEach((peak, i) => {
      const y = crossing(side, i / (columns - 1), divider)
      const height = peak * (active ? 26 : 13)
      line += (i ? 'L' : 'M') + i + ' ' + y
      bars += 'M' + i + ' ' + (y - height) + 'v' + 2 * height
    })
    return { line, bars }
  }, [samples, divider, side, active, columns])
  const position = Math.min(1, time / end)
  return (
    <div className={'trace ' + side}>
      <svg viewBox={'0 0 ' + (columns - 1) + ' 100'} preserveAspectRatio="none" fill="none">
        <path d={curve.line} stroke="currentColor" vectorEffect="non-scaling-stroke" />
        <path d={curve.bars} stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
      </svg>
      {links.map(link => {
        const fraction = link[side].start / end
        return <i key={fraction} style={{ left: fraction * 100 + '%', top: crossing(side, fraction, divider) + '%' }} />
      })}
      <i className="playhead" style={{
        left: position * 100 + '%', top: crossing(side, position, divider) + '%',
      }} />
    </div>
  )
}

export function Waveforms({ buffers, result, links, times, divider, side, linked }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(() => Math.max(2, Math.round(innerWidth / 5)))
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setColumns(Math.max(2, Math.round(entry.contentRect.width / 5)))
    })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} className="waves" aria-hidden="true">
      {sides.map(key => (
        <Trace key={key} buffer={buffers[key]} end={result.proposal.split[key]!.stopSeconds}
          time={times[key]} side={key} divider={divider} links={links} columns={columns} active={key === side} />
      ))}
      {linked && <span className="intersection" style={{ left: divider * 100 + '%' }} />}
    </div>
  )
}
