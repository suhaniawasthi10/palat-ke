import { useState } from 'react'

export function ShareQuestion({ question }: { question: string }) {
  const [text, setText] = useState(question)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const canShare = typeof navigator.share === 'function'

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.trim())
      setNotice('Question copied.')
    } catch {
      setEditing(true)
      setNotice('Select the text above and copy it manually.')
    }
  }

  async function share() {
    setNotice('')
    if (!navigator.share) return copy()
    try {
      await navigator.share({ text: text.trim() })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setNotice('Couldn’t open sharing. Try copying the question.')
    }
  }

  return (
    <div className="memory-share">
      {editing && <textarea value={text} dir="auto" rows={2} autoFocus maxLength={300}
        aria-label="Question to share" onChange={event => { setText(event.target.value); setNotice('') }} />}
      <div>
        {canShare && (
          <button className="copy" disabled={!text.trim()} onClick={share}>Share question ↗</button>
        )}
        <button className={canShare ? 'quiet' : 'copy'} aria-label="Copy question"
          disabled={!text.trim()} onClick={copy}>{canShare ? 'Copy' : 'Copy question'}</button>
        {!editing && <button className="quiet" aria-label="Edit before sharing"
          onClick={() => { setEditing(true); setNotice('') }}>Edit</button>}
      </div>
      <p role="status">{notice}</p>
    </div>
  )
}
