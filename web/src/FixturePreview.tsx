import fixture from '../../shared/fixture.json'
import type { PairResult, Side, Span } from '../../shared/types'
import { parseJob } from './job'

const job = parseJob(fixture)
const sideNames = { me: 'Your side', parent: 'Their side' }

function clock(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0')
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0')
  return minutes + ':' + remainder
}

function Track({ side, duration, span }: { side: Side, duration: number, span?: Span }) {
  return (
    <div className={'track ' + side}>
      <span className="side">{sideNames[side]}</span>
      <div className="rail">
        {span && (
          <div className="interval" style={{
            left: (span.start / duration) * 100 + '%',
            width: ((span.end - span.start) / duration) * 100 + '%',
          }}>
            <span className="range">{span.start}–{span.end} s</span>
          </div>
        )}
      </div>
      <time dateTime={'PT' + duration + 'S'}>{clock(duration)}</time>
    </div>
  )
}

function Moments({ result }: { result: PairResult }) {
  const { takes, proposal: { links } } = result
  const rows = links.length ? links : [null]
  return (
    <section className="moments" aria-label="Fixture preview">
      <h2>{links.length} shared {links.length === 1 ? 'moment' : 'moments'}</h2>
      {rows.map((link, index) => (
        <div className="moment" key={index}>
          <p>{link ? '“' + link.me.text + '”' : 'No matching events'}</p>
          <div className="tracks">
            <Track side="me" duration={takes.me.duration} span={link?.me} />
            <Track side="parent" duration={takes.parent.duration} span={link?.parent} />
          </div>
        </div>
      ))}
    </section>
  )
}

export default function FixturePreview() {
  if (job?.state !== 'ready') {
    return <p role="alert">The fixture needs a valid, ready response.</p>
  }
  return <Moments result={job.result} />
}
