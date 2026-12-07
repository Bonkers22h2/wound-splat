'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import { standaloneHref } from '@/lib/scanNavigation.mjs'
import { dashboardApi } from '@/lib/api'
import { CLINIC_NAME } from '@/lib/clinic'
import {
  clearSession,
  getServerSessionSnapshot,
  getSessionSnapshot,
  subscribeAuth,
} from '@/lib/auth'

export default function DashboardPage() {
  const router = useRouter()
  const session = useSyncExternalStore(
    subscribeAuth,
    getSessionSnapshot,
    getServerSessionSnapshot
  )

  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  useEffect(() => {
    let active = true
    dashboardApi.getSummary()
      .then((data) => {
        if (!active) return
        setSummary(data)
        setError('')
      })
      .catch((err) => {
        if (!active) return
        if (err?.status === 401) {
          clearSession()
          router.replace('/login?reason=expired&next=/dashboard')
          return
        }
        setError(err?.message || 'Could not load dashboard metrics from the backend.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [router, refreshTick])

  const handleRefresh = () => {
    setLoading(true)
    setRefreshTick(t => t + 1)
  }

  const patients = summary?.patients || []
  const assessments = summary?.assessments || []
  const stats = summary?.stats || {
    totalPatients: 0,
    totalAssessments: 0,
    completedAssessments: 0,
    withMeasurements: 0,
    queuedAssessments: 0,
    processingAssessments: 0,
    activeProcessing: 0,
    failedAssessments: 0,
  }

  const latestRendered = assessments.find(item => item.status === 'rendered')
  const totalForBar = Math.max(stats.totalAssessments, 1)
  const pct = (count) => Math.round((count / totalForBar) * 100)
  const completionRate = stats.totalAssessments > 0
    ? Math.round((stats.completedAssessments / stats.totalAssessments) * 100)
    : 0
  const measurementCoverage = stats.completedAssessments > 0
    ? Math.round((stats.withMeasurements / stats.completedAssessments) * 100)
    : 0

  const assessmentCountByPatient = assessments.reduce((acc, scan) => {
    acc[scan.patient_id] = (acc[scan.patient_id] || 0) + 1
    return acc
  }, {})

  return (
    <>
      <Navbar />
      <main className="page">
        <div className="page-container">
          <div className="page-header">
            <div>
              <div className="eyebrow">Clinical dashboard</div>
              <h1 className="page-title">
                {session ? `Welcome, ${session.fullName}` : 'Clinical overview'}
              </h1>
              <p className="page-subtitle">
                {session
                  ? `${CLINIC_NAME} · Patient summary and wound reconstruction activity.`
                  : 'Real-time summary of registered patients, wound scans, and reconstruction status.'}
              </p>
            </div>
            <div className="dashboard-header-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleRefresh}
                disabled={loading}
              >
                <Icon name="refresh" size={15} />
                {loading ? 'Refreshing…' : 'Refresh'}
              </button>
              <Link href="/longitudinal" className="btn btn-primary">
                Longitudinal review
              </Link>
            </div>
          </div>

          {error && (
            <div className="dashboard-banner notice notice-error" role="alert" style={{ marginBottom: '20px' }}>
              <div>
                <strong>Could not load dashboard data</strong>
                <span> · {error}</span>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleRefresh}>
                Retry
              </button>
            </div>
          )}

          <section aria-label="Key clinical metrics" className="grid-4" style={{ marginBottom: '22px' }}>
            <div className="metric-card">
              <div className="metric-head">
                <span>Registered patients</span>
                <span className="metric-icon"><Icon name="patient" size={16} /></span>
              </div>
              <div className="metric-value">{loading && !summary ? '—' : stats.totalPatients}</div>
              <div className="metric-meta">Active clinic records</div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Total assessments</span>
                <span className="metric-icon"><Icon name="file" size={16} /></span>
              </div>
              <div className="metric-value">{loading && !summary ? '—' : stats.totalAssessments}</div>
              <div className="metric-meta">
                {loading && !summary ? 'Loading…' : `${stats.withMeasurements} with measurements`}
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Active queue</span>
                <span className="metric-icon metric-icon-blue"><Icon name="clock" size={16} /></span>
              </div>
              <div className="metric-value" style={{ color: 'var(--blue)' }}>
                {loading && !summary ? '—' : stats.activeProcessing}
              </div>
              <div className="metric-meta">
                {loading && !summary
                  ? 'Checking pipeline…'
                  : `${stats.processingAssessments} processing · ${stats.queuedAssessments} queued`}
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Ready for review</span>
                <span className="metric-icon"><Icon name="check" size={16} /></span>
              </div>
              <div className="metric-value" style={{ color: 'var(--teal)' }}>
                {loading && !summary ? '—' : stats.completedAssessments}
              </div>
              <div className="metric-meta">
                {loading && !summary
                  ? 'Calculating…'
                  : `${completionRate}% completion rate`}
              </div>
            </div>
          </section>

          <div className="dashboard-main-grid">
            <div className="dashboard-primary-col">
              <section className="card" aria-label="Recent wound assessments">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Recent assessments</h2>
                    <span className="card-subtitle">Latest wound video submissions and processing status</span>
                  </div>
                  {/* <Link href="/admin" className="dashboard-card-link">View full queue</Link> */}
                </div>
                {assessments.length === 0 ? (
                  <div className="empty">
                    <div className="empty-icon"><Icon name="activity" size={20} /></div>
                    <strong>{loading ? 'Loading assessments…' : 'No assessments yet'}</strong>
                    <span className="helper">Submitted wound videos will appear here with status and 3D review links.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Assessment</th>
                          <th>Patient</th>
                          <th>Status</th>
                          <th>Review</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assessments.slice(0, 6).map(scan => (
                          <tr key={scan.id}>
                            <td>
                              <strong style={{ display: 'block' }}>{scan.video_filename}</strong>
                              <span className="muted" style={{ fontSize: '12px' }}>
                                {scan.created_at ? new Date(scan.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                              </span>
                            </td>
                            <td>
                              <span style={{ display: 'block', fontWeight: 600 }}>{scan.patient_name || 'Patient'}</span>
                              <span className="mono-code" style={{ fontSize: '12px' }}>{scan.patient_code || '—'}</span>
                            </td>
                            <td>
                              <span className={`status status-${scan.status}`}>{scan.status}</span>
                              {scan.status === 'processing' && (
                                <div className="progress-bar" style={{ marginTop: '6px', minWidth: '96px' }}>
                                  <div style={{ width: `${scan.progress_percent || 0}%` }} />
                                </div>
                              )}
                            </td>
                            <td>
                              {scan.status === 'rendered' ? (
                                <div className="assessment-actions">
                                  <Link href={standaloneHref('viewer', scan.id, '/dashboard')} className="dashboard-card-link">3D View</Link>
                                  <Link href={standaloneHref('tissue', scan.id, '/dashboard')} className="dashboard-card-link">Tissue</Link>
                                </div>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card" aria-label="Registered patients">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Patient summary</h2>
                    <span className="card-subtitle">Recently active patient records</span>
                  </div>
                  {/* <Link href="/admin" className="dashboard-card-link">Manage patients</Link> */}
                </div>
                {patients.length === 0 ? (
                  <div className="empty">
                    <div className="empty-icon"><Icon name="patient" size={20} /></div>
                    <strong>{loading ? 'Loading patients…' : 'No patients registered'}</strong>
                    <span className="helper">Register a patient in the Clinical Workspace to begin tracking scans.</span>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Patient</th>
                          <th>Code</th>
                          <th>Assessments</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {patients.slice(0, 5).map(patient => (
                          <tr key={patient.id}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <span className="record-avatar">
                                  {patient.name?.slice(0, 2).toUpperCase() || 'PT'}
                                </span>
                                <strong>{patient.name}</strong>
                              </div>
                            </td>
                            <td className="mono-code">{patient.patient_code}</td>
                            <td className="tabular">{assessmentCountByPatient[patient.id] || 0}</td>
                            <td><span className="status status-rendered">Active</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <aside className="dashboard-side-col" aria-label="Pipeline health and shortcuts">
              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">Pipeline breakdown</h2>
                  <span className="muted" style={{ fontSize: '12px' }}>{stats.totalAssessments} total</span>
                </div>
                <div className="card-body">
                  <div className="pipeline-bar" aria-label="Assessment status distribution">
                    {stats.completedAssessments > 0 && (
                      <span
                        className="pipeline-seg seg-rendered"
                        style={{ width: `${pct(stats.completedAssessments)}%` }}
                        title={`Completed: ${stats.completedAssessments}`}
                      />
                    )}
                    {stats.processingAssessments > 0 && (
                      <span
                        className="pipeline-seg seg-processing"
                        style={{ width: `${pct(stats.processingAssessments)}%` }}
                        title={`Processing: ${stats.processingAssessments}`}
                      />
                    )}
                    {stats.queuedAssessments > 0 && (
                      <span
                        className="pipeline-seg seg-queued"
                        style={{ width: `${pct(stats.queuedAssessments)}%` }}
                        title={`Queued: ${stats.queuedAssessments}`}
                      />
                    )}
                    {stats.failedAssessments > 0 && (
                      <span
                        className="pipeline-seg seg-failed"
                        style={{ width: `${pct(stats.failedAssessments)}%` }}
                        title={`Failed: ${stats.failedAssessments}`}
                      />
                    )}
                  </div>

                  <div className="pipeline-legend">
                    <div className="pipeline-row">
                      <span><i className="legend-dot seg-rendered" />Completed</span>
                      <strong className="tabular">{stats.completedAssessments}</strong>
                    </div>
                    <div className="pipeline-row">
                      <span><i className="legend-dot seg-processing" />Processing</span>
                      <strong className="tabular">{stats.processingAssessments}</strong>
                    </div>
                    <div className="pipeline-row">
                      <span><i className="legend-dot seg-queued" />Queued</span>
                      <strong className="tabular">{stats.queuedAssessments}</strong>
                    </div>
                    <div className="pipeline-row">
                      <span><i className="legend-dot seg-failed" />Failed</span>
                      <strong className="tabular">{stats.failedAssessments}</strong>
                    </div>
                  </div>

                  <div className="coverage-box">
                    <div className="coverage-head">
                      <span>Measurement coverage</span>
                      <strong className="tabular">{measurementCoverage}%</strong>
                    </div>
                    <div className="progress-bar">
                      <div style={{ width: `${measurementCoverage}%`, background: 'var(--teal)' }} />
                    </div>
                    <p className="helper" style={{ marginTop: '6px' }}>
                      {stats.withMeasurements} of {stats.completedAssessments} rendered scans include geometry measurements.
                    </p>
                  </div>
                </div>
              </section>
{/* 
              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">Latest ready scan</h2>
                  {latestRendered && <span className="status status-rendered">Rendered</span>}
                </div>
                <div className="card-body">
                  {latestRendered ? (
                    <>
                      <div className="spotlight-title">{latestRendered.video_filename}</div>
                      <p className="helper" style={{ marginTop: '4px' }}>
                        {latestRendered.patient_name} · <span className="mono-code">{latestRendered.patient_code}</span>
                      </p>
                      {latestRendered.registration_rate != null && (
                        <p className="helper" style={{ marginTop: '4px' }}>
                          Registration rate: <strong>{latestRendered.registration_rate}%</strong>
                        </p>
                      )}
                      <div className="spotlight-actions">
                        <Link href={standaloneHref('viewer', latestRendered.id, '/dashboard')} className="btn btn-primary">
                          <Icon name="eye" size={15} />
                          Open 3D viewer
                        </Link>
                        <Link href={standaloneHref('tissue', latestRendered.id, '/dashboard')} className="btn btn-secondary">
                          <Icon name="layers" size={15} />
                          Tissue analysis
                        </Link>
                      </div>
                    </>
                  ) : (
                    <p className="helper">
                      No completed 3D scans yet. Once a video finishes processing, direct 3D and tissue links will appear here.
                    </p>
                  )}
                </div>
              </section> */}

              <section className="card">
                <div className="card-header">
                  <h2 className="card-title">Workspace links</h2>
                </div>
                <div className="quick-list">
                  <Link href="/longitudinal" className="quick-list-item">
                    <span className="quick-list-icon"><Icon name="clock" size={16} /></span>
                    <div>
                      <strong>Longitudinal monitoring</strong>
                      <span>Compare healing progress across visits</span>
                    </div>
                    <Icon name="chevron" size={15} />
                  </Link>
                  <Link href="/admin" className="quick-list-item">
                    <span className="quick-list-icon"><Icon name="activity" size={16} /></span>
                    <div>
                      <strong>Clinical workspace</strong>
                      <span>Processing queue &amp; patient registration</span>
                    </div>
                    <Icon name="chevron" size={15} />
                  </Link>
                  <Link href="/patient" className="quick-list-item">
                    <span className="quick-list-icon"><Icon name="upload" size={16} /></span>
                    <div>
                      <strong>Patient upload portal</strong>
                      <span>Submit new wound video recordings</span>
                    </div>
                    <Icon name="chevron" size={15} />
                  </Link>
                </div>
              </section>
            </aside>
          </div>
        </div>
      </main>
    </>
  )
}
