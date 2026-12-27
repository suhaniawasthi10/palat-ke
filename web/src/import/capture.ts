const formats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
export const captureLimit = 119 // Leave room for encoder padding under the 120-second limit.

type Events = {
  recording: (stream: MediaStream) => void
  ready: (file: File, interrupted: boolean) => void
  error: (message: string) => void
}

function release(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop())
}

// One attempt owns one stream, including any permission prompt still pending.
export class Capture {
  private recorder?: MediaRecorder
  private state: 'idle' | 'waiting' | 'recording' | 'stopping' | 'closed' = 'idle'
  private timer?: ReturnType<typeof setTimeout>
  private interrupted = false

  constructor(private events: Events) {}

  async start() {
    if (this.state !== 'idle') return
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return this.fail('Recording is unavailable here. Use a secure browser window or choose an audio file.')
    }
    this.state = 'waiting'
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      if (this.closed()) return release(stream)
      const mimeType = formats.find(type => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      this.recorder = recorder
      const chunks: Blob[] = []
      recorder.ondataavailable = event => {
        if (!this.closed() && event.data.size) chunks.push(event.data)
      }
      recorder.onerror = () => this.fail('Recording failed. Check the microphone and try again.')
      recorder.onstop = () => {
        if (this.closed()) return
        const interrupted = this.interrupted || this.state !== 'stopping'
        this.cancel()
        if (!chunks.length) return this.events.error('No sound was captured. Please try again.')
        const type = chunks[0]!.type || recorder.mimeType
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
        this.events.ready(new File(chunks, 'Recording.' + ext, { type }), interrupted)
      }
      stream.getAudioTracks().forEach(track => {
        track.onended = () => this.interrupt()
        track.onmute = () => this.interrupt()
      })
      recorder.start()
      this.state = 'recording'
      this.timer = setTimeout(() => this.stop(), captureLimit * 1000)
      this.events.recording(stream)
    } catch (error) {
      if (!this.recorder) release(stream)
      this.fail(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Microphone access was denied. Allow it in browser settings or go back and choose a file.'
        : 'Couldn’t use the microphone. Check your input device or choose a file.')
    }
  }

  private closed() {
    return this.state === 'closed'
  }

  private fail(message: string) {
    if (this.closed()) return
    this.cancel()
    this.events.error(message)
  }

  interrupt() {
    if (this.state === 'waiting') return this.fail('Recording was cancelled. Start again when you’re ready.')
    if (this.state !== 'recording') return
    this.interrupted = true
    this.stop()
  }

  stop() {
    if (!this.recorder || this.state !== 'recording') return
    this.state = 'stopping'
    clearTimeout(this.timer)
    if (this.recorder.state !== 'inactive') this.recorder.stop()
    release(this.recorder.stream)
  }

  cancel() {
    this.state = 'closed'
    clearTimeout(this.timer)
    if (this.recorder) {
      if (this.recorder.state !== 'inactive') this.recorder.stop()
      release(this.recorder.stream)
      this.recorder = undefined
    }
  }
}
