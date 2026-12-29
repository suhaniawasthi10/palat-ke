import { afterEach, expect, it, vi } from 'vitest'
import { Capture, captureLimit } from './capture'

function setup() {
  vi.useFakeTimers()
  const track = { stop: vi.fn(), onended: vi.fn(), onmute: vi.fn() }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const open = vi.fn().mockResolvedValue(stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: open } })
  class Recorder {
    static isTypeSupported = (type: string) => type === 'audio/mp4'
    stream = stream
    state = 'inactive'
    ondataavailable = vi.fn()
    onstop = vi.fn()
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      setTimeout(() => {
        this.ondataavailable({ data: new Blob(['audio'], { type: 'audio/mp4' }) })
        this.onstop()
      }, 1)
    }
  }
  vi.stubGlobal('MediaRecorder', Recorder)
  const events = { recording: vi.fn(), ready: vi.fn(), error: vi.fn() }
  return { capture: new Capture(events), events, track, stream, open }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('only requests audio once and releases the device before review', async () => {
  const { capture, open, events, track } = setup()
  expect(open).not.toHaveBeenCalled()
  await Promise.all([capture.start(), capture.start()])
  expect(open).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledWith({ audio: true, video: false })
  capture.stop()
  expect(track.stop).toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(events.ready).toHaveBeenCalledWith(expect.objectContaining({ name: 'Recording.m4a', size: 5 }), false)
})

it('releases late permission grants after cancellation without starting', async () => {
  const { capture, events, track } = setup()
  const waiting = capture.start()
  capture.cancel()
  await waiting
  expect(track.stop).toHaveBeenCalledOnce()
  expect(events.recording).not.toHaveBeenCalled()
})

it('ignores permission granted after a dialog interrupted the request', async () => {
  const { capture, events, track } = setup()
  const waiting = capture.start()
  capture.interrupt()
  await waiting
  expect(track.stop).toHaveBeenCalledOnce()
  expect(events.recording).not.toHaveBeenCalled()
  expect(events.ready).not.toHaveBeenCalled()
  expect(events.error).toHaveBeenCalledOnce()
})

it('never publishes a discarded recording when a stop event arrives late', async () => {
  const { capture, events, track } = setup()
  await capture.start()
  capture.stop()
  capture.cancel()
  await vi.runAllTimersAsync()
  expect(track.stop).toHaveBeenCalled()
  expect(events.ready).not.toHaveBeenCalled()
})

it('ends capture before the two-minute audio limit', async () => {
  const { capture, events, track } = setup()
  await capture.start()
  await vi.advanceTimersByTimeAsync(captureLimit * 1000 + 1)
  expect(track.stop).toHaveBeenCalled()
  expect(events.ready).toHaveBeenCalledOnce()
})

it('flags interrupted takes and ignores additional device events', async () => {
  const { capture, events, track } = setup()
  await capture.start()
  track.onended()
  track.onmute()
  await vi.runAllTimersAsync()
  expect(events.ready).toHaveBeenCalledOnce()
  expect(events.ready).toHaveBeenCalledWith(expect.any(File), true)
})

it('returns a safe message when access is denied', async () => {
  const { capture, events, open } = setup()
  open.mockRejectedValue(new DOMException('device info', 'NotAllowedError'))
  await capture.start()
  expect(events.error).toHaveBeenCalledWith(expect.stringMatching(/denied/))
  expect(events.recording).not.toHaveBeenCalled()
})

it('releases tracks if the browser cannot initialise a recorder', async () => {
  const { capture, events, track } = setup()
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported() { return false }
    constructor() { throw new Error('unsupported') }
  })
  await capture.start()
  expect(track.stop).toHaveBeenCalled()
  expect(events.error).toHaveBeenCalledOnce()
})
