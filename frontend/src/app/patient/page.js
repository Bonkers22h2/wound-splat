'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import { patientApi, scanApi } from '@/lib/api'
import { CLINIC_NAME } from '@/lib/clinic'
import { createSnapshotLoader } from '@/lib/reviewSnapshot.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
import { LoadError, ScanFailure } from '../components/LoadError'
import { loadPortalPatient, patientHrefForCode } from '@/lib/patientNavigation.mjs'
import { useRouter, useSearchParams } from 'next/navigation'
import { standaloneHref } from '@/lib/scanNavigation.mjs'

const NO_REFERENCE = 'none'
const REFERENCE_OPTIONS = [
  { value: NO_REFERENCE, label: 'No reference — sizes unavailable' },
  { value: 'card', label: 'Bank / ID card' },
  { value: 'coin:us_quarter', label: 'US quarter' },
  { value: 'coin:us_nickel', label: 'US nickel' },
  { value: 'coin:us_penny', label: 'US penny' },
  { value: 'coin:us_dime', label: 'US dime' },
  { value: 'coin:eur_1', label: '1 euro coin' },
  { value: 'coin:eur_2', label: '2 euro coin' },
  { value: 'coin:gbp_1', label: 'UK £1 coin' },
  { value: 'coin:php_1', label: '₱1 peso' },
  { value: 'coin:php_5', label: '₱5 silver-colored coin' },
  { value: 'coin:php_5_bsp', label: 'Older ₱5 gold-colored coin' },
  { value: 'coin:php_10', label: '₱10 peso' },
]

export default function PatientPage() {
  const params = useSearchParams()
  const requestedPatient = params.get('patient') || ''
  return <PatientPortal key={requestedPatient} requestedPatient={requestedPatient} />
}

function PatientPortal({ requestedPatient }) {
  const params = useSearchParams()
  const router = useRouter()
  const [patientId, setPatientId] = useState('')
  const [patientCode, setPatientCode] = useState('')
  const [patientName, setPatientName] = useState('')
  const [scans, setScans] = useState([])
  const [historyError, setHistoryError] = useState('')
  const [openRetry, setOpenRetry] = useState(0)
  const historyLoader = useRef(null)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState('')
  const [messageIsError, setMessageIsError] = useState(false)
  const [step, setStep] = useState(requestedPatient ? 'loading' : 'login')
  const [referenceObject, setReferenceObject] = useState('')
  const [selectedFile, setSelectedFile] = useState(null)
  const tab = ['overview', 'history', 'upload', 'profile'].includes(params.get('tab')) ? params.get('tab') : 'overview'
  const setTab = value => router.push(`/patient?${new URLSearchParams({ patient: patientId, tab: value })}`, { scroll: false })
  const fileRef = useRef()

  useEffect(() => {
    if (!requestedPatient) return
    let active = true
    const load = async () => {
      try {
        const { patient: found, scans: history } = await loadPortalPatient(requestedPatient, patientApi, scanApi)
        if (!active) return
        setPatientId(found.id)
        setPatientCode(found.patient_code)
        setPatientName(found.name)
        setScans(history)
        setStep('portal')
      } catch (err) {
        if (!active) return
        setMessage(err.message || 'Could not open patient record.')
        setStep('error')
      }
    }
    load()
    return () => { active = false }
  }, [requestedPatient, openRetry])

  const handleLogin = async (event) => {
    if (event) event.preventDefault()
    if (!patientCode.trim()) return
    try {
      router.push(await patientHrefForCode(patientCode, patientApi))
    } catch (err) {
      setMessage(err.message || 'Could not connect to the server.')
    }
  }

  const loadScans = () => historyLoader.current?.refresh()

  const handleFileChange = (event) => {
    setSelectedFile(event.target.files[0] || null)
    setMessage('')
  }

  const canSubmit = selectedFile && referenceObject && !uploading

  const handleSubmit = async () => {
    if (!canSubmit) return
    setUploading(true)
    setMessage('')
    try {
      const reference = referenceObject === NO_REFERENCE ? null : referenceObject
      const data = await scanApi.upload(patientId, selectedFile, reference)
      if (data.scan_id) {
        setMessageIsError(false)
        setMessage('Video uploaded successfully. Processing has started.')
        setSelectedFile(null)
        setReferenceObject('')
        if (fileRef.current) fileRef.current.value = ''
        loadScans()
      } else {
        setMessageIsError(true)
        setMessage(data.detail || 'Upload failed. Please try again.')
      }
    } catch (err) {
      setMessageIsError(true)
      setMessage(err.message || 'Upload failed. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  useEffect(() => {
    if (step !== 'portal' || !patientId) return
    const loader = createSnapshotLoader(
      async () => ({ data: await scanApi.listForPatient(patientId), etag: null }),
      setScans,
      err => {
        setHistoryError(err?.message || '')
        if (err) setScans(current => retainClinicalData(current, err) || [])
      },
    )
    historyLoader.current = loader
    const interval = setInterval(() => { if (!document.hidden) void loader.check() }, 10000)
    return () => { clearInterval(interval); loader.dispose(); historyLoader.current = null }
  }, [step, patientId])

  if (step === 'loading' || step === 'error') return <><Navbar /><main className="page"><div className="page-container">
    <p role={step === 'error' ? 'alert' : 'status'}>{step === 'loading' ? 'Loading patient…' : message}</p>
    {step === 'error' && <button className="btn btn-secondary" onClick={() => { setStep('loading'); setOpenRetry(value => value + 1) }}>Retry</button>}
    <Link className="btn btn-secondary" href="/patient">Choose another patient</Link>
    <Link className="btn btn-secondary" href="/admin?tab=patients">Back to patient records</Link>
  </div></main></>

  if (step === 'login') return (
    <main className="auth-shell">
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-topbar">
            <Link href="/dashboard" className="auth-back-link">
              <Icon name="arrowLeft" size={15} />
              <span>Back to home</span>
            </Link>
            <Link href="/" className="auth-mobile-brand">
              <span className="brand-mark brand-mark-sm" aria-hidden="true">
                <Image src="/wound-splat-logo.png" alt="" fill sizes="32px" />
              </span>
              <span>Wound-Splat</span>
            </Link>
          </div>

          <div className="eyebrow">Patient access</div>
          <h1 className="auth-title">Access your scans</h1>
          <p className="helper" style={{ marginBottom: '24px' }}>
            Enter the patient code provided by your clinic to view scan status or upload a wound recording.
          </p>

          <form onSubmit={handleLogin}>
            <div className="field" style={{ marginBottom: '16px' }}>
              <label className="label" htmlFor="patient-code">Patient code</label>
              <input
                id="patient-code"
                className="input"
                value={patientCode}
                onChange={e => { setPatientCode(e.target.value); setMessage('') }}
                placeholder="e.g. PT-001"
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={!patientCode.trim()}>
              <Icon name="patient" size={16} />
              Access my scans
            </button>
          </form>

          {message && <div className="notice notice-error" role="alert" style={{ marginTop: '14px' }}>{message}</div>}

          <div className="auth-footer-links">
            <p className="helper">
              Need your code? Ask your care team at {CLINIC_NAME}.
            </p>
            <p className="helper">
              Clinician?{' '}
              <Link href="/login" className="auth-inline-link">Sign in to clinical workspace</Link>
            </p>
          </div>
        </div>
      </section>
      <aside className="auth-aside">
        <Link href="/" className="auth-aside-brand">
          <span className="brand-mark">
            <Image src="/wound-splat-logo.png" alt="" fill sizes="38px" />
          </span>
          <span>Wound-Splat</span>
        </Link>
        <div>
          <div className="auth-aside-kicker">Your care timeline</div>
          <h2>Monitor healing with a clearer view.</h2>
          <p className="auth-aside-copy">
            Record steady smartphone videos with a reference coin or card so your clinician can track healing accurately.
          </p>
        </div>
        <div className="auth-steps">
          {[
            ['01', 'Upload', 'Submit a short wound recording'],
            ['02', 'Process', '3D reconstruction runs automatically'],
            ['03', 'Review', 'View status, 3D model & PDF report'],
          ].map(([num, title, desc]) => (
            <div key={num} className="auth-step-item">
              <span>{num}</span>
              <strong>{title}</strong>
              <p>{desc}</p>
            </div>
          ))}
        </div>
      </aside>
    </main>
  )

  const latest = scans[0]
  return (
    <>
      <Navbar />
      <main className="page">
        <div className="page-container">
          <div className="page-header">
            <div>
              <div className="eyebrow">Patient portal</div>
              <h1 className="page-title">Welcome, {patientName}</h1>
              <p className="page-subtitle">Patient code · <strong className="mono-code">{patientCode}</strong></p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}><Link className="btn btn-secondary" href={`/longitudinal?patient=${encodeURIComponent(patientId)}`}>Longitudinal review</Link><Link className="btn btn-secondary" href="/patient">Change patient</Link><button className="btn btn-primary" onClick={() => setTab('upload')}>Upload new scan</button></div>
          </div>

          <LoadError error={historyError} stale={scans.length > 0} onRetry={loadScans} />
          <div className="tabs" role="tablist" aria-label="Patient portal sections" style={{ marginBottom: '18px' }}>
            {[
              ['overview', 'grid', 'Overview'],
              ['history', 'clock', 'History'],
              ['upload', 'upload', 'Upload scan'],
              ['profile', 'patient', 'Profile'],
            ].map(([key, icon, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`tab ${tab === key ? 'active' : ''}`}
                onClick={() => setTab(key)}
              >
                <Icon name={icon} size={15} />
                {label}
              </button>
            ))}
          </div>

          {tab === 'overview' && (
            <>
              <div className="grid-3" style={{ marginBottom: '16px' }}>
                <div className="metric-card">
                  <div className="metric-head"><span>Latest scan</span><span className="metric-icon"><Icon name="clock" size={16} /></span></div>
                  <div className="metric-value">{latest ? new Date(latest.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</div>
                  <div className="metric-meta">{latest?.status || 'No scans yet'}</div>
                </div>
                <div className="metric-card">
                  <div className="metric-head"><span>Total scans</span><span className="metric-icon"><Icon name="activity" size={16} /></span></div>
                  <div className="metric-value">{scans.length}</div>
                  <div className="metric-meta">Longitudinal history</div>
                </div>
                <div className="metric-card">
                  <div className="metric-head"><span>Latest status</span><span className="metric-icon"><Icon name="eye" size={16} /></span></div>
                  <div style={{ marginTop: '11px' }}><span className={`status status-${latest?.status || 'queued'}`}>{latest?.status || 'Ready to begin'}</span></div>
                  <div className="metric-meta">Updated automatically</div>
                </div>
              </div>
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Recent scans</h2>
                  <button type="button" className="btn-link" onClick={() => setTab('history')}>View all history</button>
                </div>
                <ScanTable scans={scans} returnTo={`/patient?${new URLSearchParams({ patient: patientId, tab })}`} />
              </div>
            </>
          )}

          {tab === 'history' && (
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Scan history</h2>
                <span className="muted" style={{ fontSize: '12px' }}>{scans.length} scans</span>
              </div>
              <ScanTable scans={scans} returnTo={`/patient?${new URLSearchParams({ patient: patientId, tab })}`} />
            </div>
          )}

          {tab === 'upload' && (
            <div className="grid-2" style={{ alignItems: 'start' }}>
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Upload a wound video</h2>
                  <span className="status status-warning">Size reference required</span>
                </div>
                <div className="card-body">
                  <div className="field" style={{ marginBottom: '16px' }}>
                    <label className="label" htmlFor="reference">Size reference in the recording</label>
                    <select id="reference" className="select" value={referenceObject} onChange={e => setReferenceObject(e.target.value)}>
                      <option value="" disabled>Select the reference object</option>
                      {REFERENCE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                  </div>
                  <div
                    className="upload-panel"
                    role="button"
                    tabIndex={0}
                    onClick={() => fileRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        fileRef.current?.click()
                      }
                    }}
                  >
                    <div className="upload-icon">
                      <Icon name={selectedFile ? 'check' : 'upload'} size={20} />
                    </div>
                    <strong style={{ fontSize: '14px', marginBottom: '5px' }}>{selectedFile ? selectedFile.name : 'Choose a wound video'}</strong>
                    <span className="helper">{selectedFile ? `${(selectedFile.size / 1024 / 1024).toFixed(1)} MB · Click to change` : 'MP4 or MOV · up to 100 MB'}</span>
                    <input ref={fileRef} type="file" accept="video/*" onChange={handleFileChange} style={{ display: 'none' }} />
                  </div>
                  <button type="button" className="btn btn-primary btn-block" style={{ marginTop: '16px' }} onClick={handleSubmit} disabled={!canSubmit}>
                    {uploading ? 'Uploading…' : 'Submit scan'}
                  </button>
                  {message && <div className={`notice ${messageIsError ? 'notice-error' : 'notice-success'}`} role={messageIsError ? 'alert' : 'status'} style={{ marginTop: '12px' }}>{message}</div>}
                </div>
              </div>
              <div className="card">
                <div className="card-header"><h2 className="card-title">Before you record</h2></div>
                <div className="card-body">
                  {[
                    ['1', 'Set the reference', 'Place a matching coin or bank card flat next to the wound.'],
                    ['2', 'Improve visibility', 'Use bright, even lighting. Avoid glare and shadows.'],
                    ['3', 'Capture steadily', 'Move slowly around the wound, keeping it fully in frame.'],
                    ['4', 'Keep privacy in mind', 'Use the agreed recording location and approved device.'],
                  ].map(([n, title, text]) => (
                    <div key={n} className="guide-step">
                      <span className="guide-step-num">{n}</span>
                      <div><strong style={{ display: 'block', fontSize: '13px', marginBottom: '3px' }}>{title}</strong><p className="helper">{text}</p></div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="card" style={{ maxWidth: '720px' }}>
              <div className="card-header"><h2 className="card-title">Patient profile</h2></div>
              <div className="card-body grid-2">
                <div className="field"><label className="label" htmlFor="profile-name">Name</label><input id="profile-name" className="input" value={patientName} readOnly /></div>
                <div className="field"><label className="label" htmlFor="profile-code">Patient code</label><input id="profile-code" className="input" value={patientCode} readOnly /></div>
              </div>
            </div>
          )}
        </div>
      </main>
    </>
  )
}

function ScanTable({ scans, returnTo }) {
  if (!scans.length) {
    return (
      <div className="empty">
        <div className="empty-icon"><Icon name="camera" size={20} /></div>
        <strong style={{ color: 'var(--heading)', marginBottom: '5px' }}>No wound scans yet</strong>
        <span className="helper">Upload a video to begin your first scan.</span>
      </div>
    )
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr><th>Video</th><th>Status</th><th>Date</th><th>Action</th></tr>
        </thead>
        <tbody>
          {scans.map(scan => (
            <tr key={scan.id}>
              <td><strong>{scan.video_filename}</strong></td>
              <td><span className={`status status-${scan.status}`}>{scan.status}</span><ScanFailure scan={scan} /></td>
              <td className="muted">{new Date(scan.created_at).toLocaleString()}</td>
              <td>
                {scan.status === 'rendered' ? (
                  <div className="assessment-actions">
                    <Link href={standaloneHref('viewer', scan.id, returnTo)} className="dashboard-card-link">View 3D</Link>
                    <Link href={`/longitudinal?scan=${encodeURIComponent(scan.id)}`} className="dashboard-card-link">Review</Link>
                    <a href={`/api/reports/${scan.id}/pdf`} className="muted-link">PDF</a>
                  </div>
                ) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
