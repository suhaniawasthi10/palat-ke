// Match the analysis limits in server/milestone.mjs.
const sizeLimit = 64 * 1024 * 1024
export const playbackError = 'This browser couldn’t play that recording. Try an M4A, MP3 or WAV file.'

export function decodeRecording(bytes: ArrayBuffer) {
  return new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes)
}

export async function inspectRecording(file: File, other?: File) {
  if (!file.size) return { error: 'This file is empty. Choose another recording.' }
  if (file.size >= sizeLimit) return { error: 'Choose a recording smaller than 64 MB.' }
  if (!file.type.startsWith('audio/') && !/\.(m4a|mp3|wav|aac|opus|ogg|webm|flac)$/i.test(file.name)) {
    return { error: 'Choose an audio file, such as M4A, MP3 or WAV.' }
  }

  try {
    const bytes = await file.arrayBuffer()
    if (other && other.size === file.size) {
      const previous = new Uint8Array(await other.arrayBuffer())
      if (new Uint8Array(bytes).every((value, i) => value === previous[i])) {
        return { error: 'That recording is already on the other side. Choose a separate take.' }
      }
    }

    // Check actual audio instead of trusting a name or container duration.
    const { duration } = await decodeRecording(bytes)
    if (!Number.isFinite(duration) || duration < 1 || duration > 120) {
      return { error: 'Choose a recording between 1 second and 2 minutes long.' }
    }
    return { duration }
  } catch {
    return { error: playbackError }
  }
}
