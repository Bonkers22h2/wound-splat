// Central client for the FastAPI backend. All calls go through the Next.js
// /api rewrite (see next.config.ts), which proxies to the backend. Using the
// relative /api path keeps every request same-origin, so the app works both
// locally and behind a remote proxy (e.g. a cloud GPU pod) where an absolute
// localhost URL would resolve to the viewer's own machine, not the server.
import { clinicianData, patientData, RECENT } from './sessionData.mjs'

const API_BASE = '/api'

export function extractErrorMessage(payload, fallback = 'Request failed. Please try again.') {
  if (!payload) return fallback
  if (typeof payload.detail === 'string' && payload.detail.trim()) return payload.detail
  if (Array.isArray(payload.detail)) {
    const messages = payload.detail
      .map(item => (typeof item?.msg === 'string' ? item.msg.replace(/^Value error,\s*/i, '') : null))
      .filter(Boolean)
    if (messages.length > 0) return messages.join(' ')
  }
  return fallback
}

function apiError(message, status = 0) {
  const err = new Error(message)
  err.status = status
  return err
}

async function requestJson(path, options = {}, { fallback, allow404 = false } = {}) {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, { credentials: 'include', cache: 'no-store', ...options })
  } catch {
    throw apiError('Could not connect to the backend server. Check that the API is running and try again.')
  }

  if (res.ok && options.method && options.method !== 'GET' &&
      /^\/(?:patients|longitudinal|scans|patient-portal\/scans)(?:\/|$)/.test(path)) {
    clinicianData.invalidate()
    if (path.startsWith('/patient-portal/') || path.startsWith('/patients/')) patientData.invalidate()
  }
  if (res.status === 204 || (allow404 && res.status === 404)) return null

  const payload = await res.json().catch(() => null)
  if (!res.ok) {
    const defaultMsg = res.status === 401
      ? 'Your session has expired. Please sign in again.'
      : (fallback || `Request failed with status ${res.status}.`)
    throw apiError(extractErrorMessage(payload, defaultMsg), res.status)
  }
  return payload
}

const jsonPost = (path, body) =>
  requestJson(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const jsonPatch = (path, body) =>
  requestJson(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const readClinical = (path, maxAge = RECENT) => clinicianData.read(path, () => requestJson(path), maxAge)

export const authApi = {
  signupCode: (email) => jsonPost('/auth/signup/code', { email }),
  signup: ({ fullName, email, password, code }) =>
    jsonPost('/auth/signup', { full_name: fullName, email, password, code }),
  recoveryCode: (email) => jsonPost('/auth/recovery/code', { email }),
  recover: ({ email, code, password }) => jsonPost('/auth/recovery', { email, code, password }),
  verifyEmailCode: () => jsonPost('/auth/email-verification/code', {}),
  verifyEmail: (code) => jsonPost('/auth/email-verification', { code }),
  login: ({ email, password }) => jsonPost('/auth/login', { email, password }),
  me: () => requestJson('/auth/me'),
  logout: () => requestJson('/auth/logout', { method: 'POST' }),
}

export const patientApi = {
  list: (maxAge = RECENT) => readClinical('/patients', maxAge),
  generatePortalCode: (patientId) =>
    requestJson(`/patients/${encodeURIComponent(patientId)}/portal-code`, { method: 'POST' }),
  revokePortalCode: (patientId) =>
    requestJson(`/patients/${encodeURIComponent(patientId)}/portal-code/revoke`, { method: 'POST' }),

  // Returns the raw Response so callers can inspect res.ok and error details.
  create: (patient) =>
    fetch(`${API_BASE}/patients`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patient),
    }).then(response => {
      if (response.ok) clinicianData.invalidate()
      return response
    }),
}

export const patientPortalApi = {
  redeem: async (code) => {
    const result = await jsonPost('/patient-portal/redeem', { code })
    patientData.setIdentity(null)
    patientData.setIdentity(result.patient.id)
    return result
  },
  me: async () => {
    try {
      const result = await requestJson('/patient-portal/me')
      patientData.setIdentity(result.patient.id)
      return result
    } catch (error) {
      patientData.setIdentity(null)
      throw error
    }
  },
  logout: async () => {
    const result = await requestJson('/patient-portal/logout', { method: 'POST' })
    patientData.setIdentity(null)
    return result
  },
  cachedScans: () => patientData.peek('/patient-portal/scans'),
  invalidateScans: () => patientData.invalidate('/patient-portal/scans'),
  listScans: (maxAge = RECENT) => patientData.read('/patient-portal/scans', () => requestJson('/patient-portal/scans'), maxAge),
  scan: (scanId) => requestJson(`/patient-portal/scans/${encodeURIComponent(scanId)}`),
  measurements: (scanId) => requestJson(`/patient-portal/scans/${encodeURIComponent(scanId)}/measurements`),
  upload: (file, referenceObject, onProgress = null) => {
    const formData = new FormData()
    formData.append('file', file)
    if (referenceObject) formData.append('reference_object', referenceObject)
    if (typeof onProgress !== 'function' || typeof XMLHttpRequest === 'undefined') {
      return requestJson(
        '/patient-portal/scans/upload',
        { method: 'POST', body: formData },
        { fallback: 'Upload failed. Please try again.' }
      )
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${API_BASE}/patient-portal/scans/upload`)
      xhr.withCredentials = true
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)))
        }
      }
      xhr.onload = () => {
        let payload = null
        try {
          payload = JSON.parse(xhr.responseText || 'null')
        } catch {
          payload = null
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          patientData.invalidate()
          clinicianData.invalidate()
          resolve(payload)
          return
        }
        const defaultMsg = xhr.status === 401
          ? 'Your session has expired. Please sign in again.'
          : 'Upload failed. Please try again.'
        reject(apiError(extractErrorMessage(payload, defaultMsg), xhr.status))
      }
      xhr.onerror = () => {
        reject(apiError('Could not connect to the backend server. Check that the API is running and try again.'))
      }
      xhr.send(formData)
    })
  },
}

export const scanApi = {
  get: (scanId, patientPortal = false) =>
    patientPortal ? requestJson(`/patient-portal/scans/${scanId}`) : readClinical(`/scans/${scanId}`, 5000),
  listForPatient: (patientId) => requestJson(`/scans/patient/${patientId}`),
  adminQueue: (maxAge = 2500) => readClinical('/scans/admin/queue', maxAge),
  adminSummary: (maxAge = 2500) => readClinical('/scans/admin/summary', maxAge),
  measurements: (scanId, patientPortal = false, maxAge = RECENT) => patientPortal
    ? requestJson(`/patient-portal/scans/${scanId}/measurements`)
    : readClinical(`/scans/${scanId}/measurements`, maxAge),

  // referenceObject: known-size object in the video used for absolute-scale
  // calibration (e.g. 'card', 'coin:us_quarter'); omit/null when none.
  /**
   * @param {string} patientId
   * @param {File} file
   * @param {string | null} [referenceObject]
   * @param {string | null} [woundId]
   */
  upload: (patientId, file, referenceObject, woundId = null) => {
    const formData = new FormData()
    formData.append('file', file)
    if (referenceObject) formData.append('reference_object', referenceObject)
    if (woundId) formData.append('wound_id', woundId)
    return requestJson(
      `/scans/upload/${patientId}`,
      { method: 'POST', body: formData },
      { fallback: 'Upload failed. Please try again.' }
    )
  },
}

export const tissueApi = {
  // The saved result for a scan, or null when it has not been analysed yet.
  get: (scanId) => clinicianData.read(`/scans/${scanId}/tissue`, () =>
    requestJson(`/scans/${scanId}/tissue`, {}, { allow404: true })),

  // box is { left, top, right, bottom } in pixels of the *original* frame,
  // not of the scaled <img> shown on screen. Returns the raw Response so
  // callers can surface the backend's message on 400/409/500.
  analyse: (scanId, box) =>
    fetch(`${API_BASE}/scans/${scanId}/tissue`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(box),
    }).then(response => {
      if (response.ok) clinicianData.invalidate()
      return response
    }),
}

export const wagnerApi = {
  get: (scanId) => readClinical(`/scans/${encodeURIComponent(scanId)}/wagner`),
  estimate: (scanId) => jsonPost(`/scans/${encodeURIComponent(scanId)}/wagner`, {}),
  review: (scanId, grade) => jsonPatch(`/scans/${encodeURIComponent(scanId)}/wagner`, { grade }),
}

// URL builders for assets referenced outside fetch (three.js loaders,
// <img> tags, and download links).
export const scanUrls = {
  // full=true fetches the complete unfiltered scene instead of the wound crop.
  ply: (scanId, full = false, patientPortal = false) =>
    `${API_BASE}${patientPortal ? '/patient-portal' : ''}/scans/${scanId}/ply${full ? '?full=true' : ''}`,
  splat: (scanId, patientPortal = false) =>
    `${API_BASE}${patientPortal ? '/patient-portal' : ''}/scans/${scanId}/splat`,
  mesh: (scanId, patientPortal = false) =>
    `${API_BASE}${patientPortal ? '/patient-portal' : ''}/scans/${scanId}/mesh`,
  reportPdf: (scanId, patientPortal = false) =>
    `${API_BASE}${patientPortal ? '/patient-portal' : ''}/reports/${scanId}/pdf`,

  // The frame the box is drawn on. This is the same frame the model
  // analyses - the backend picks it once, so the two cannot disagree.
  tissueFrame: (scanId) => `${API_BASE}/scans/${scanId}/tissue/frame`,
  // Cache-busted so a re-analysis shows the new overlay, not the old one.
  tissueOverlay: (scanId, version = '') =>
    `${API_BASE}/scans/${scanId}/tissue/overlay${version ? `?v=${version}` : ''}`,
}

export const dashboardApi = {
  cachedSummary: () => clinicianData.peek('dashboard'),
  getSummary: (maxAge = RECENT) => clinicianData.read('dashboard', async () => {
    const [summary, patients, queue] = await Promise.all([
      scanApi.adminSummary(maxAge === 0 ? 0 : undefined),
      patientApi.list(maxAge),
      scanApi.adminQueue(maxAge === 0 ? 0 : undefined),
    ])
    if (!summary || !Array.isArray(patients) || !Array.isArray(queue)) {
      throw apiError('Unexpected dashboard response format.')
    }
    const patientMap = new Map(patients.map(p => [p.id, p]))
    const assessments = queue.map(scan => {
      const patient = patientMap.get(scan.patient_id)
      return {
        ...scan,
        patient_name: patient?.name || 'Patient record',
        patient_code: patient?.patient_code || scan.patient_id?.slice(0, 8) || '—',
      }
    })
    const assessmentSummary = summary.assessment_summary || {}
    const processingStatus = summary.processing_status || {}
    const queued = processingStatus.queued ?? 0
    const processing = processingStatus.processing ?? 0
    return {
      patients,
      assessments,
      stats: {
        totalPatients: summary.patient_count ?? patients.length,
        totalAssessments: assessmentSummary.total ?? assessments.length,
        completedAssessments: assessmentSummary.completed ?? 0,
        withMeasurements: assessmentSummary.with_measurements ?? 0,
        queuedAssessments: queued,
        processingAssessments: processing,
        activeProcessing: queued + processing,
        failedAssessments: processingStatus.failed ?? 0,
      },
    }
  }, maxAge),
}

export const longitudinalApi = {
  /** @param {string} patientId @param {string} [woundId] @param {string | null} [etag] */
  review: async (patientId, woundId = '', etag = null) => {
    let res
    try {
      res = await fetch(`${API_BASE}/longitudinal/patients/${encodeURIComponent(patientId)}/review?${new URLSearchParams({ wound_id: woundId })}`, {
        credentials: 'include', cache: 'no-store',
        headers: etag ? { 'If-None-Match': etag } : {},
      })
    } catch {
      throw apiError('Could not refresh scan history. Check your connection and retry.')
    }
    if (res.status === 304) return { notModified: true }
    const data = await res.json().catch(() => null)
    if (!res.ok) throw apiError(extractErrorMessage(data, 'Could not load scan history.'), res.status)
    if (!Array.isArray(data?.scans) || !Array.isArray(data?.assessments) || !Array.isArray(data?.observations)) throw apiError('Unexpected scan history response. Please retry.')
    return { data, etag: res.headers.get('ETag') }
  },
  /** @param {string} patientId */
  listPatientWounds: (patientId, maxAge = RECENT) =>
    readClinical(`/longitudinal/patients/${patientId}/wounds`, maxAge),

  /**
   * @param {string} patientId
   * @param {{ label: string, anatomicalLocation?: string | null, notes?: string | null }} payload
   */
  createWound: (patientId, { label, anatomicalLocation = null, notes = null }) =>
    jsonPost(`/longitudinal/patients/${patientId}/wounds`, {
      label,
      anatomical_location: anatomicalLocation || null,
      notes: notes || null,
    }),

  /** @param {string} woundId */
  getWound: (woundId) =>
    requestJson(`/longitudinal/wounds/${woundId}`),

  /**
   * @param {string} woundId
   * @param {Record<string, unknown>} payload
   */
  updateWound: (woundId, payload) =>
    jsonPatch(`/longitudinal/wounds/${woundId}`, payload),

  /** @param {string} woundId */
  deleteWound: (woundId) =>
    requestJson(`/longitudinal/wounds/${woundId}`, { method: 'DELETE' }),

  /** @param {string} woundId @param {string} scanId */
  unassignScan: (woundId, scanId) =>
    requestJson(`/longitudinal/wounds/${woundId}/scans/${scanId}`, { method: 'DELETE' }),

  /**
   * @param {string} woundId
   * @param {string} scanId
   * @param {string | null} [assessedAt]
   */
  linkScan: (woundId, scanId, assessedAt = null) =>
    jsonPost(
      `/longitudinal/wounds/${woundId}/scans/${scanId}`,
      assessedAt ? { assessed_at: assessedAt } : {}
    ),

  /**
   * @param {string} woundId
   * @param {{ includeIncomplete?: boolean }} [options]
   */
  getAssessments: (woundId, { includeIncomplete = true } = {}) =>
    requestJson(
      `/longitudinal/wounds/${woundId}/assessments?include_incomplete=${includeIncomplete ? 'true' : 'false'}`
    ),

  /**
   * @param {string} woundId
   * @param {{ includeUncalibrated?: boolean }} [options]
   */
  getSummary: (woundId, { includeUncalibrated = false } = {}) =>
    requestJson(
      `/longitudinal/wounds/${woundId}/summary?include_uncalibrated=${includeUncalibrated ? 'true' : 'false'}`
    ),

  /**
   * @param {string} woundId
   * @param {string | null} [baselineScanId]
   * @param {string | null} [comparisonScanId]
   */
  compare: (woundId, baselineScanId = null, comparisonScanId = null) => {
    const params = new URLSearchParams()
    if (baselineScanId) params.set('baseline_scan_id', baselineScanId)
    if (comparisonScanId) params.set('comparison_scan_id', comparisonScanId)
    const qs = params.toString()
    return requestJson(`/longitudinal/wounds/${woundId}/compare${qs ? `?${qs}` : ''}`)
  },

  /** @param {string} woundId */
  getTissueHistory: (woundId) =>
    requestJson(`/longitudinal/wounds/${woundId}/tissue`),

  /** @param {string} woundId */
  getCharts: (woundId) =>
    requestJson(`/longitudinal/wounds/${woundId}/charts`),

  /**
   * @param {string} woundId
   * @param {string | null} [scanId]
   */
  listObservations: (woundId, scanId = null) =>
    requestJson(
      `/longitudinal/wounds/${woundId}/observations${scanId ? `?scan_id=${encodeURIComponent(scanId)}` : ''}`
    ),

  /**
   * @param {string} woundId
   * @param {{ observationText: string, scanId?: string | null, observedAt?: string | null, observationType?: string, startDate?: string | null, endDate?: string | null }} payload
   */
  createObservation: (woundId, { observationText, scanId = null, observedAt = null, observationType, startDate = null, endDate = null }) =>
    jsonPost(`/longitudinal/wounds/${woundId}/observations`, {
      observation_text: observationText,
      scan_id: scanId || null,
      observed_at: observedAt || null,
      observation_type: observationType,
      start_date: startDate || null,
      end_date: endDate || null,
    }),

  /** @param {string} woundId @param {string} observationId @param {string} observationText */
  updateObservation: (woundId, observationId, observationText) =>
    jsonPatch(`/longitudinal/wounds/${woundId}/observations/${observationId}`, {
      observation_text: observationText,
    }),
}
