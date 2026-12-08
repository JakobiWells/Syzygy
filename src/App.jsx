import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import ErrorBoundary from './components/ErrorBoundary'
import { TimeProvider } from './time/TimeContext'
import { OverlaysProvider } from './eclipse/OverlaysContext'

// Lazy-loaded: pulls in mapbox-gl, turf, astronomy-engine and satellite.js.
const EclipsePage = lazy(() => import('./eclipse/EclipsePage'))

function EclipseFallback() {
  return (
    <div style={{ display: 'grid', placeItems: 'center', height: '100vh', color: '#5c5c5c', fontSize: '0.9rem' }}>
      Loading eclipse planner…
    </div>
  )
}

// Old /eclipse links (and shared ?pins= URLs) land on the planner at /.
function ToRoot() {
  const { search } = useLocation()
  return <Navigate to={{ pathname: '/', search }} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary name="App">
        <TimeProvider>
        <OverlaysProvider>
          <Routes>
            <Route path="/" element={
              <Suspense fallback={<EclipseFallback />}>
                <EclipsePage />
              </Suspense>
            } />
            <Route path="*" element={<ToRoot />} />
          </Routes>
        </OverlaysProvider>
        </TimeProvider>
      </ErrorBoundary>
    </BrowserRouter>
  )
}
