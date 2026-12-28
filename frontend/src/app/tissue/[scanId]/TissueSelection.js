'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Navbar from '../../components/Navbar'
import WagnerAssessment from '../../components/WagnerAssessment'
import { tissueApi, scanUrls } from '@/lib/api'
import BoxSelector from './BoxSelector'
import TissueBreakdown from './TissueBreakdown'
import { returnDestination } from '@/lib/scanNavigation.mjs'

export default function TissueSelection({ scanId, embedded = false, onResult, returnTo }) {
  const back = returnDestination(returnTo, scanId)
  const [box, setBox] = useState(null)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [interacting, setInteracting] = useState(false)
  const [error, setError] = useState(null)
  const [version, setVersion] = useState(0)
  const [showOriginalOverlay, setShowOriginalOverlay] = useState(false)
  const edited = useRef(false)
  const inFlight = useRef(false)
  const matches = box && result?.box && ['left', 'top', 'right', 'bottom'].every((key) => box[key] === result.box[key])

  useEffect(() => {
    let active = true
    tissueApi.get(scanId).then((saved) => {
      if (!active || !saved) return
      setResult(saved)
      if (!edited.current) setBox(saved.box)
      setVersion((v) => v + 1)
    }).catch(() => {
      if (active) setError('Could not load the saved result. Check your connection and reload the page.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [scanId])

  const changeBox = useCallback((next) => {
    edited.current = true
    setBox(next)
  }, [])

  const analyse = useCallback(async () => {
    if (!box || busy || loading || interacting || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const response = await tissueApi.analyse(scanId, box)
      const body = await response.json()
      if (!response.ok) {
        setError(typeof body.detail === 'string' ? body.detail : 'Tissue analysis failed. Please try again.')
        return
      }
      setResult(body)
      onResult?.(body)
      setVersion((v) => v + 1)
    } catch {
      setError('Could not complete the analysis. Check your connection and try again.')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [box, busy, loading, interacting, scanId, onResult])
  const canAnalyse = box && !busy && !loading && !interacting

  return <>
    {!embedded && <Navbar />}
    <section className={embedded ? 'embedded-tissue' : 'page'}>
      <div className={embedded ? undefined : 'page-container'}>
        {!embedded && (
          <Link
            href={back.href}
            className="btn-link"
            style={{ display: 'inline-flex', alignItems: 'center', minHeight: '44px', paddingLeft: 0, textDecoration: 'none' }}
          >
            ← {back.label}
          </Link>
        )}
        <div className="page-header" style={{ marginTop: '12px', marginBottom: '18px' }}>
          <div><div className="eyebrow">Scan review</div><h1 className="page-title">Wound tissue analysis</h1><p className="page-subtitle">Select the wound area and validate the tissue breakdown.</p></div>
          {result && <span className={`status ${result.no_wound_detected ? 'status-failed' : 'status-calibrated'}`}>{result.no_wound_detected ? 'No wound detected' : 'Analysis complete'}</span>}
        </div>
        <div className="tissue-layout">
          <div className="card" style={{ padding: '12px' }}>
            <BoxSelector
              src={scanUrls.tissueFrame(scanId)}
              box={box}
              onChange={changeBox}
              disabled={busy || loading}
              onInteraction={setInteracting}
            />
            <p className="helper" style={{ padding: '10px 4px 2px' }}>
              The selected frame is the same frame used for tissue analysis.
            </p>
          </div>
          <section className="tissue-panel" aria-busy={busy}>
            <h2 className="card-title" style={{ marginBottom: '8px' }}>Analysis controls</h2>
            <p className="helper">Keep the selection close to the wound to exclude healthy skin and reference objects.</p>
            <button type="button" className="btn btn-primary btn-block" onClick={analyse} disabled={!canAnalyse} style={{ marginTop: '14px' }}>
              {loading ? 'Loading saved result…' : busy ? 'Analysing…' : box ? 'Analyse tissue' : 'Select the wound first'}
            </button>
            <p role="status" className="helper" style={{ color: matches ? '#166534' : '#92400E', margin: '14px 0' }}>
              {busy ? 'Analysing the selected area. Please keep this page open.' : result
                ? matches ? 'Showing the saved result for this selection.' : 'Previous result: the selection has changed. Analyse again to update the results and report.'
                : 'Check the close-up before starting your first analysis.'}
            </p>
            {error && <p role="alert" className="notice notice-error">{error}</p>}
            <TissueBreakdown result={result} />
            {result && !result.no_wound_detected && (
              <div style={{ marginTop: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1rem', margin: 0 }}>{matches ? 'Labelled wound' : 'Previously labelled wound'}</h3>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ minHeight: '44px', padding: '6px 10px', fontSize: '0.875rem' }}
                    onClick={() => setShowOriginalOverlay(prev => !prev)}
                  >
                    {showOriginalOverlay ? 'Show overlay' : 'Compare original'}
                  </button>
                </div>
                <img
                  src={showOriginalOverlay ? scanUrls.tissueFrame(scanId) : scanUrls.tissueOverlay(scanId, version)}
                  alt={showOriginalOverlay ? 'Original wound photo' : 'Tissue overlay from the last completed analysis'}
                  style={{ maxWidth: '100%', borderRadius: '8px' }}
                />
              </div>
            )}
          </section>
        </div>
        {!embedded && <WagnerAssessment key={scanId} scanId={scanId} />}
      </div>
    </section>
  </>
}
