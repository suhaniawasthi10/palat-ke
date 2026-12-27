import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const FixturePreview = import.meta.env.DEV ? lazy(() => import('./FixturePreview')) : null

function App() {
  return (
    <main>
      <div className="cover">
        <header>
          <img src="/mark.svg" width="52" height="28" alt="" />
          {FixturePreview && <span>Invented test data · Test tones</span>}
        </header>
        <div className="title">
          <h1>Palat <i>Ke.</i></h1>
          <p>One goodbye. Two ways home.</p>
        </div>
        <svg className="threads" viewBox="0 0 1280 115" preserveAspectRatio="none" aria-hidden="true">
          <path stroke="var(--orange)" d="M-5 54 C125 118 207 4 333 80 S524 39 660 21 C751 9 657 124 649 71 S761 5 902 70 S1146 101 1285 28"/>
          <path stroke="var(--blue)" d="M-5 91 C107 22 262 106 355 77 S496 -2 570 49 S720 122 878 47 S985 69 959 53 S1017 28 1114 61 S1233 80 1285 79"/>
        </svg>
      </div>
      {FixturePreview && (
        <Suspense fallback={<p role="status">Loading preview…</p>}>
          <FixturePreview />
        </Suspense>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
