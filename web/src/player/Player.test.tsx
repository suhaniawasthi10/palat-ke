import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import fixture from '../../../shared/fixture.json'
import { parseJob } from '../job'
import { Player } from './Player'

function story() {
  const job = parseJob(fixture)
  if (job?.state !== 'ready') throw new Error('Fixture should be ready')
  return job.result
}

function render(result = story(), isExample = false) {
  vi.stubGlobal('innerWidth', 390)
  const audio: AudioBuffer = {
    length: 8, duration: 8, sampleRate: 1, numberOfChannels: 1,
    getChannelData: () => new Float32Array(8),
    copyFromChannel: vi.fn(), copyToChannel: vi.fn(),
  }
  return renderToStaticMarkup(<Player result={result} buffers={{ me: audio, parent: audio }} isExample={isExample} />)
}

afterEach(() => vi.unstubAllGlobals())

it('keeps the example review shortcut labeled and shows one clock per speaker', () => {
  const html = render(story(), true)
  expect(html).toContain('aria-label="Review moments"')
  expect(html).not.toContain('review-bar')
  expect(html.match(/<time>/g)).toHaveLength(2)
})

it('keeps a visible review action for private stories and examples without switches', () => {
  expect(render()).toContain('>Review moments</button>')
  const result = story()
  result.proposal.links = []
  const html = render(result, true)
  expect(html).toContain('>Review moments</button>')
  expect(html).toContain('No shared moments')
  expect(html).not.toContain('review-shortcut')
})

it('identifies the recording that needs a goodbye before showing playback controls', () => {
  const result = story()
  result.proposal.split.parent = null
  const html = render(result)
  expect(html).toContain('Their side')
  expect(html).toContain('Set goodbye points')
  expect(html).not.toContain('type="range"')
})
