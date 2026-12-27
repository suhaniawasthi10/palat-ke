import type { Both, Side } from '../../../shared/types'

export type Take = { file: File, duration: number, approved: boolean }
type Screen =
  | { kind: 'pair' }
  | { kind: 'reading', side: Side, file: File }
  | { kind: 'error', side: Side, message: string }
  | { kind: 'review', side: Side }
  | { kind: 'ready' }

type Session = { takes: Both<Take | null>, screen: Screen }
type Action =
  | { type: 'select', side: Side, file: File }
  | { type: 'loaded', file: File, duration: number }
  | { type: 'failed', file: File, message: string }
  | { type: 'review', side: Side }
  | { type: 'consent', approved: boolean }
  | { type: 'discard' }
  | { type: 'pair' }
  | { type: 'continue' }

export const initialSession: Session = {
  takes: { me: null, parent: null },
  screen: { kind: 'pair' },
}

export function bothApproved(takes: Session['takes']): takes is Both<Take> {
  return takes.me?.approved === true && takes.parent?.approved === true
}

export function sessionReducer(state: Session, action: Action): Session {
  const { takes, screen } = state
  switch (action.type) {
    case 'select':
      // Revoke the old approval immediately, even if the replacement fails to decode.
      return {
        takes: { ...takes, [action.side]: null },
        screen: { kind: 'reading', side: action.side, file: action.file },
      }
    case 'loaded':
      if (screen.kind !== 'reading' || screen.file !== action.file) return state
      return {
        takes: { ...takes, [screen.side]: { file: action.file, duration: action.duration, approved: false } },
        screen: { kind: 'review', side: screen.side },
      }
    case 'failed':
      if ((screen.kind !== 'reading' && screen.kind !== 'review') ||
          (screen.kind === 'reading' ? screen.file : takes[screen.side]?.file) !== action.file) return state
      return {
        takes: { ...takes, [screen.side]: null },
        screen: { kind: 'error', side: screen.side, message: action.message },
      }
    case 'review':
      return takes[action.side] ? { takes, screen: { kind: 'review', side: action.side } } : state
    case 'consent': {
      if (screen.kind !== 'review') return state
      const take = takes[screen.side]
      if (!take) return state
      return { screen, takes: { ...takes, [screen.side]: { ...take, approved: action.approved } } }
    }
    case 'discard':
      if (screen.kind !== 'review') return state
      return { takes: { ...takes, [screen.side]: null }, screen: { kind: 'pair' } }
    case 'pair':
      return { takes, screen: { kind: 'pair' } }
    case 'continue':
      return screen.kind === 'pair' && bothApproved(takes) ? { takes, screen: { kind: 'ready' } } : state
  }
}
