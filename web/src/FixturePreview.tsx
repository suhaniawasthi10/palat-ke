import fixture from '../../shared/fixture.json'
import { parseJob } from './job'
import { Player } from './player/Player'

// Two non-musical test signals, local to the dev preview. The quiet pulses
// make it easy to hear which source is active and when it changes.
function testTone(duration: number, frequency: number) {
  const sampleRate = 24000
  const length = Math.ceil(duration * sampleRate)
  const buffer = new AudioBuffer({ length, numberOfChannels: 1, sampleRate })
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) {
    const seconds = i / sampleRate
    const pulse = 0.5 - 0.5 * Math.cos(2 * Math.PI * 2 * seconds)
    samples[i] = 0.09 * pulse * Math.sin(2 * Math.PI * frequency * seconds)
  }
  return buffer
}

const job = parseJob(fixture)
// Exercise manual recovery without submitting files or consuming a live job.
if (job?.state === 'ready' && new URLSearchParams(location.search).get('review') === 'missing') {
  job.result.proposal.split.parent = null
  job.result.proposal.links = []
  job.result.captions.parent = []
}
const buffers = job?.state === 'ready' ? {
  me: testTone(job.result.takes.me.duration, 260),
  parent: testTone(job.result.takes.parent.duration, 590),
} : null

export default function FixturePreview() {
  if (job?.state !== 'ready' || !buffers) {
    return <p role="alert">The fixture needs a valid, ready response.</p>
  }
  return <Player result={job.result} buffers={buffers} />
}
