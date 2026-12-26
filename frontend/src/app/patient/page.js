'use client'
import ScanStatus from '../components/ScanStatus'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { Icon } from '../components/Icons'
import { patientPortalApi } from '@/lib/api'
import { CLINIC_NAME } from '@/lib/clinic'
import { createSnapshotLoader } from '@/lib/reviewSnapshot.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
import { LoadError, ScanFailure } from '../components/LoadError'
import { useRouter, useSearchParams } from 'next/navigation'
import { standaloneHref } from '@/lib/scanNavigation.mjs'

const NO_REFERENCE = 'none'
const SCANS_PER_PAGE = 3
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
  return <PatientPortal />
}

function PatientPortal() {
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
  const [uploadProgress, setUploadProgress] = useState(null)
  const [message, setMessage] = useState('')
  const [messageIsError, setMessageIsError] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [step, setStep] = useState('loading')
  const [redeeming, setRedeeming] = useState(false)
  const [accessCode, setAccessCode] = useState('')
  const [referenceObject, setReferenceObject] = useState('')
  const [selectedFile, setSelectedFile] = useState(null)
  const tab = ['overview', 'history', 'upload', 'profile'].includes(params.get('tab')) ? params.get('tab') : 'overview'
  const setTab = value => router.push(`/patient?${new URLSearchParams({ tab: value })}`, { scroll: false })
  const fileRef = useRef()
  const captureRef = useRef()

  useEffect(() => {
    let active = true
    const loadSession = async () => {
      try {
        const { patient: found } = await patientPortalApi.me()
        const history = await patientPortalApi.listScans()
        if (!active) return
        setPatientId(found.id)
        setPatientCode(found.patient_code)
        setPatientName(found.name)
        setScans(history)
        setStep('portal')
      } catch (err) {
        if (!active) return
        if (err?.status === 401) {
          setStep('login')
          return
        }
        setMessage(err.message || 'Could not open the patient portal.')
        setStep('error')
      }
    }
    loadSession()
    return () => { active = false }
  }, [openRetry])

  const handleLogin = async (event) => {
    if (event) event.preventDefault()
    if (!accessCode.trim() || redeeming) return
    setRedeeming(true)
    try {
      const { patient: found } = await patientPortalApi.redeem(accessCode)
      setPatientId(found.id)
      setPatientCode(found.patient_code)
      setPatientName(found.name)
      setScans([])
      setMessage('')
      setMessageIsError(false)
      setLogoutError('')
      setAccessCode('')
      setHistoryError('')
      setStep('portal')
      router.replace('/patient?tab=overview')
      try {
        setScans(await patientPortalApi.listScans())
      } catch (err) {
        setHistoryError(err?.message || 'Could not load your scan history.')
      }
    } catch (err) {
      setMessageIsError(true)
      setMessage(err.message || 'Could not connect to the server.')
    } finally {
      setRedeeming(false)
    }
  }

  const handleLogout = async () => {
    setLogoutError('')
    try {
      await patientPortalApi.logout()
      setPatientId('')
      setPatientCode('')
      setPatientName('')
      setScans([])
      setAccessCode('')
      setStep('login')
      router.replace('/patient')
    } catch (err) {
      setLogoutError(err?.message || 'Could not log out. Please try again.')
    }
  }

  const loadScans = () => historyLoader.current?.refresh()

  const handleFileChange = (event) => {
    setSelectedFile(event.target.files[0] || null)
    setUploadProgress(null)
    setMessage('')
    setMessageIsError(false)
  }

  const canSubmit = selectedFile && referenceObject && !uploading

  const handleSubmit = async () => {
    if (!canSubmit) return
    setUploading(true)
    setUploadProgress(0)
    setMessage('')
    try {
      const reference = referenceObject === NO_REFERENCE ? null : referenceObject
      const data = await patientPortalApi.upload(selectedFile, reference, setUploadProgress)
      if (data.scan_id) {
        setMessageIsError(false)
        setMessage('Video uploaded successfully. Processing has started.')
        setSelectedFile(null)
        setReferenceObject('')
        if (fileRef.current) fileRef.current.value = ''
        if (captureRef.current) captureRef.current.value = ''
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
      setUploadProgress(null)
    }
  }

  useEffect(() => {
    if (step !== 'portal' || !patientId) return
    const loader = createSnapshotLoader(
      async () => ({ data: await patientPortalApi.listScans(), etag: null }),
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

  if (step === 'loading' || step === 'error') return <main className="page"><div className="page-container">
    <div className="empty session-status-fallback">
      <p role={step === 'error' ? 'alert' : 'status'}>{step === 'loading' ? 'Loading patient…' : message}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '10px' }}>
        {step === 'error' && <button type="button" className="btn btn-secondary" onClick={() => { setStep('loading'); setOpenRetry(value => value + 1) }}>Retry</button>}
        <Link className="btn btn-secondary" href="/patient">Enter a new access code</Link>
      </div>
    </div>
  </div></main>

  if (step === 'login') return (
    <main className="auth-shell auth-entry">
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-topbar">
            <Link href="/login" className="auth-back-link">
              <Icon name="arrowLeft" size={15} />
              <span>Clinician sign in</span>
            </Link>
            <Link href="/patient" className="auth-mobile-brand">
              <span className="brand-mark brand-mark-sm" aria-hidden="true">
                <Image src="/wound-splat-logo.png" alt="" fill sizes="32px" />
              </span>
              <span>Wound-Splat</span>
            </Link>
          </div>

          <div className="eyebrow">Patient access</div>
          <h1 className="auth-title">Access your scans</h1>
          <p className="helper" style={{ marginBottom: '24px' }}>
            Enter the one-time access code provided by your clinic to view scan status, upload a wound video, and see your results.
          </p>

          <form onSubmit={handleLogin}>
            <div className="field" style={{ marginBottom: '16px' }}>
              <label className="label" htmlFor="patient-code">One-time access code</label>
              <input
                id="patient-code"
                className="input"
                value={accessCode}
                onChange={e => { setAccessCode(e.target.value); setMessage(''); setMessageIsError(false) }}
                placeholder="e.g. ABCD-EFGH-JKLM-NPQR"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={!accessCode.trim() || redeeming}>
              <Icon name="patient" size={16} />
              {redeeming ? 'Checking code…' : 'Open my patient portal'}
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
      <header className="patient-portal-header">
        <div className="patient-portal-brand">
          <span className="brand-mark brand-mark-sm" aria-hidden="true">
            <Image src="/wound-splat-logo.png" alt="" fill sizes="30px" />
          </span>
          <div className="patient-portal-brand-text">
            <strong>Wound-Splat</strong>
            <span>Patient Portal</span>
          </div>
        </div>
        <button type="button" className="btn btn-secondary" onClick={handleLogout}>
          <Icon name="logout" size={15} />
          Log out
        </button>
      </header>
      <main className="page">
        <div className="page-container">
          <div className="page-header">
            <div>
              <div className="eyebrow">Patient portal</div>
              <h1 className="page-title">Welcome, {patientName}</h1>
              <p className="page-subtitle">View your scan history, upload a recording, and check processing status.</p>
            </div>
          </div>

          <LoadError error={historyError} stale={scans.length > 0} onRetry={loadScans} />
          {logoutError && <div className="notice notice-error" role="alert" style={{ marginBottom: '16px' }}>{logoutError}</div>}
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
                <ScanTable key={scans.length} scans={scans} returnTo={`/patient?${new URLSearchParams({ tab })}`} label="Recent scans" />
              </div>
            </>
          )}

          {tab === 'history' && (
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Scan history</h2>
                <span className="muted" style={{ fontSize: '12px' }}>{scans.length} scans</span>
              </div>
              <ScanTable key={scans.length} scans={scans} returnTo={`/patient?${new URLSearchParams({ tab })}`} label="Scan history" />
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
                    <strong style={{ fontSize: '14px', marginBottom: '5px', overflowWrap: 'anywhere' }}>
                      {selectedFile ? selectedFile.name : 'Choose a wound video'}
                    </strong>
                    <span className="helper">
                      {selectedFile ? `${(selectedFile.size / 1024 / 1024).toFixed(1)} MB · Tap to change` : 'MP4 or MOV · up to 100 MB'}
                    </span>
                    <input ref={fileRef} type="file" accept="video/*,.mp4,.mov,.m4v" onChange={handleFileChange} style={{ display: 'none' }} />
                    <input ref={captureRef} type="file" accept="video/*" capture="environment" onChange={handleFileChange} style={{ display: 'none' }} />
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                    <button type="button" className="btn btn-secondary" style={{ flex: '1 1 140px' }} onClick={() => captureRef.current?.click()} disabled={uploading}>
                      <Icon name="camera" size={16} />
                      Record video
                    </button>
                    <button type="button" className="btn btn-secondary" style={{ flex: '1 1 140px' }} onClick={() => fileRef.current?.click()} disabled={uploading}>
                      <Icon name="upload" size={16} />
                      Choose from library
                    </button>
                  </div>
                  {uploading && uploadProgress !== null && (
                    <div style={{ marginTop: '12px' }} aria-live="polite">
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
                        <span>Uploading video…</span>
                        <span className="tabular">{uploadProgress}%</span>
                      </div>
                      <div className="progress-bar"><div style={{ width: `${uploadProgress}%` }} /></div>
                    </div>
                  )}
                  <button type="button" className="btn btn-primary btn-block" style={{ marginTop: '14px' }} onClick={handleSubmit} disabled={!canSubmit}>
                    {uploading ? (uploadProgress !== null ? `Uploading (${uploadProgress}%)…` : 'Uploading…') : 'Submit scan'}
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
                <div className="field"><label className="label" htmlFor="profile-code">Clinic reference</label><input id="profile-code" className="input" value={patientCode} readOnly /></div>
              </div>
            </div>
          )}
        </div>
      </main>
      </>
  )
}

function ScanTable({ scans, returnTo, label }) {
  const [page, setPage] = useState(1)
  const pageCount = Math.max(1, Math.ceil(scans.length / SCANS_PER_PAGE))
  const currentPage = Math.min(page, pageCount)

  if (!scans.length) {
    return (
      <div className="empty">
        <div className="empty-icon"><Icon name="camera" size={20} /></div>
        <strong style={{ color: 'var(--heading)', marginBottom: '5px' }}>No wound scans yet</strong>
        <span className="helper">Upload a video to begin your first scan.</span>
      </div>
    )
  }
  const pageScans = scans.slice((currentPage - 1) * SCANS_PER_PAGE, currentPage * SCANS_PER_PAGE)

  return (
    <>
      <p className="result-guide scan-history-guide">Completed scans include a 3D view and a downloadable report.</p>
      <div className="table-wrap desktop-table-only">
        <table className="table">
          <caption>{label}</caption>
          <thead>
            <tr><th scope="col">Video</th><th scope="col">Status</th><th scope="col">Date</th><th scope="col">Action</th></tr>
          </thead>
          <tbody>
            {pageScans.map(scan => (
              <tr key={scan.id}>
                <td><strong>{scan.video_filename}</strong></td>
                <td><ScanStatus status={scan.status} /><ScanFailure scan={scan} /></td>
                <td className="muted">{new Date(scan.created_at).toLocaleString()}</td>
                <td>
                  {scan.status === 'rendered' ? (
                    <div className="assessment-actions">
                      <Link href={standaloneHref('viewer', scan.id, returnTo)} className="dashboard-card-link">View 3D</Link>
                      <a href={`/api/patient-portal/reports/${encodeURIComponent(scan.id)}/pdf`} className="muted-link">Download PDF report</a>
                    </div>
                  ) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-cards-only" style={{ padding: '12px' }}>
        {pageScans.map(scan => (
          <article key={scan.id} className="mobile-record-card">
            <div className="mobile-record-head">
              <strong className="mobile-record-title">{scan.video_filename}</strong>
              <ScanStatus status={scan.status} />
            </div>
            <div className="mobile-record-meta">{new Date(scan.created_at).toLocaleString()}</div>
            <ScanFailure scan={scan} />
            {scan.status === 'rendered' && (
              <div className="mobile-record-actions">
                <Link href={standaloneHref('viewer', scan.id, returnTo)} className="btn btn-primary">View 3D</Link>
                <a href={`/api/patient-portal/reports/${encodeURIComponent(scan.id)}/pdf`} className="btn btn-secondary">Download PDF</a>
              </div>
            )}
          </article>
        ))}
      </div>
      {pageCount > 1 && (
        <div style={{ display: 'flex', borderTop: '1px solid var(--border)', padding: '12px 16px' }}>
          <nav className="dashboard-pagination" aria-label={`${label} pagination`}>
            <button
              type="button"
              className="dashboard-pagination-button"
              onClick={() => setPage(currentPage - 1)}
              disabled={currentPage <= 1}
            >
              Previous
            </button>
            <span aria-live="polite">Page {currentPage} of {pageCount}</span>
            <button
              type="button"
              className="dashboard-pagination-button"
              onClick={() => setPage(currentPage + 1)}
              disabled={currentPage >= pageCount}
            >
              Next
            </button>
          </nav>
        </div>
      )}
    </>
  )
}
