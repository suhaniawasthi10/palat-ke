import { useEffect, useRef, useState } from 'react'
import type { Side } from '../../../shared/types'
import { Capture, captureLimit } from './capture'

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function Meter({ stream }: { stream: MediaStream }) {
  const meter = useRef<HTMLMeterElement>(null)
  useEffect(() => {
    // A failed level meter must never interrupt recording or strand a live mic.
    let context: AudioContext | undefined
    let analyser: AnalyserNode
    try {
      context = new AudioContext()
      analyser = context.createAnalyser()
      analyser.fftSize = 1024
      context.createMediaStreamSource(stream).connect(analyser)
    } catch {
      void context?.close()
      if (meter.current) meter.current.hidden = true
      return
    }
    const samples = new Float32Array(analyser.fftSize)
    let frame: number
    function update() {
      analyser.getFloatTimeDomainData(samples)
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
      if (meter.current) meter.current.value = Math.min(1, Math.sqrt(rms * 4))
      frame = requestAnimationFrame(update)
    }
    update()
    return () => {
      cancelAnimationFrame(frame)
      void context?.close()
    }
  }, [stream])
  return <meter ref={meter} min="0" max="1" aria-label="Microphone level" />
}

type Props = {
  side: Side
  name: string
  onReady: (file: File, interrupted: boolean) => void
  onCancel: () => void
}

export function Recorder({ side, name, onReady, onCancel }: Props) {
  const attempt = useRef<Capture | null>(null)
  const [stream, setStream] = useState<MediaStream>()
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    function interrupt() { attempt.current?.interrupt() }
    function checkVisibility() { if (document.hidden) interrupt() }
    window.addEventListener('pagehide', interrupt)
    document.addEventListener('visibilitychange', checkVisibility)
    return () => {
      window.removeEventListener('pagehide', interrupt)
      document.removeEventListener('visibilitychange', checkVisibility)
      attempt.current?.cancel()
    }
  }, [])

  useEffect(() => {
    if (!stream) return
    const start = performance.now()
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 200)
    return () => clearInterval(timer)
  }, [stream])

  function start() {
    if (attempt.current) return
    setWaiting(true)
    setError('')
    setSeconds(0)
    attempt.current = new Capture({
      recording(input) {
        setStream(input)
        setWaiting(false)
      },
      ready: onReady,
      error(message) {
        setStream(undefined)
        setWaiting(false)
        setError(message)
        attempt.current = null
      },
    })
    void attempt.current.start()
  }

  return (
    <div className={'recorder session-center ' + side}>
      <p className="session-label">{name} · Private take</p>
      <h1>Where did you last see each other? <i>What did you do next?</i></h1>
      <p>Speak in any language. Aim for 45–90 seconds. You’ll listen back before approving this take.</p>
      {error && <p role="alert">{error} You can also go back and choose a file.</p>}
      {stream ? (
        <>
          <p role="status">Recording · Stops at {time(captureLimit)}</p>
          <div role="timer">{time(seconds)}</div>
          <Meter stream={stream} />
          <button className="primary" onClick={() => attempt.current?.stop()}>Stop and review</button>
        </>
      ) : waiting ? (
        <p role="status">Waiting for microphone access…</p>
      ) : (
        <button className="primary" autoFocus onClick={start}>Start recording</button>
      )}
      <button className="cancel-take" onClick={() => {
        attempt.current?.cancel()
        onCancel()
      }}>{stream ? 'Discard recording' : 'Cancel'}</button>
    </div>
  )
}
