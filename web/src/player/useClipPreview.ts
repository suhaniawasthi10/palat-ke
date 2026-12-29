import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Both, Side } from '../../../shared/types'
import { browserAudio, type Running } from './audio'

// A preview has its own clock so it never moves the story or marks an ending heard.
export function useClipPreview(buffers: Both<AudioBuffer>) {
  const audio = useMemo(() => browserAudio(buffers), [buffers])
  const current = useRef<Running | null>(null)
  const [playing, setPlaying] = useState<string>()
  const [failed, setFailed] = useState(false)

  useEffect(() => () => {
    current.current?.stop()
    current.current = null
    audio.close()
  }, [audio])

  const stop = useCallback(() => {
    current.current?.stop()
    current.current = null
    setPlaying(undefined)
    setFailed(false)
  }, [])

  function toggle(key: string, side: Side, from: number, to: number) {
    stop()
    if (playing === key) return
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

  return { playing, toggle, stop, failed }
}
