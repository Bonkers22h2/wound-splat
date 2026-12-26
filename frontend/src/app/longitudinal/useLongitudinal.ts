// Data-loading hook for longitudinal wound monitoring. Keeps API state,
// auth redirects, and mutations out of page.tsx — the same split used by
// viewer/[scanId]/useWoundViewer.js.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { longitudinalApi, patientApi, scanApi } from '@/lib/api'
import { loadWoundContext } from '@/lib/woundContext.mjs'
import { clearSession } from '@/lib/auth'
import { createSnapshotLoader } from '@/lib/reviewSnapshot.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
export interface WoundMeasurements {
  surface_area_cm2: number
  volume_cm3: number
  max_depth_mm: number
  width_cm: number
  height_cm: number
}

export interface PatientRecord {
  id: string
  name: string
  patient_code: string
}

export interface WoundItem {
  id: string
  patient_id: string
  label: string
  anatomical_location: string | null
  notes: string | null
  is_active: boolean
  assessment_count: number
  calibrated_assessment_count: number
  latest_assessment_date: string | null
}

export interface UnassignedScan {
  scan_id: string
  video_filename: string
  status: string
  assessment_date: string
  scale_calibrated: boolean
  has_measurements: boolean
}

export interface ApiAssessment {
  scan_id: string
  visit_number: number
  visit_label: string
  offset_label: string
  assessment_date: string
  status: string
  frames_extracted: number | null
  registration_rate: number | null
  scale_calibrated: boolean
  calibration_status: 'calibrated' | 'uncalibrated'
  alignment_status: 'unregistered'
  frame_registration_quality: 'good' | 'moderate' | 'poor'
  is_complete: boolean
  has_measurements: boolean
  has_tissue: boolean
  caveats: string[]
  measurements: Partial<WoundMeasurements> | null
  tissue: {
    granulation_percent: number | null
    fibrin_percent: number | null
    callus_percent: number | null
    necrosis_eschar_percent: number | null
    wound_fraction_percent: number | null
    no_wound_detected: boolean
    usable: boolean
  } | null
}

export interface MetricStatPoint {
  value: number
  scan_id: string
  visit_label: string
  assessment_date: string
}

export interface MetricStatSummary {
  label: string
  unit: string
  primary: boolean
  sample_count: number
  initial: MetricStatPoint | null
  latest: MetricStatPoint | null
  average: number | null
  largest: MetricStatPoint | null
  smallest: MetricStatPoint | null
}

export interface WoundSummaryResponse {
  metric_basis: string
  includes_uncalibrated: boolean
  counts: {
    total_assessments: number
    complete_assessments: number
    calibrated_assessments: number
    uncalibrated_complete_assessments: number
    incomplete_assessments: number
    with_tissue: number
    eligible_for_summary: number
  }
  metrics: Record<string, MetricStatSummary>
  overall_trend: { code: string; label: string; tone: 'positive' | 'negative' | 'neutral' }
  caveats: string[]
}

export interface ObservationRecord {
  id: string
  wound_id: string
  scan_id: string | null
  scan_ids: string[]
  observation_type: 'individual_scan' | 'assessment_period' | 'general'
  start_date: string | null
  end_date: string | null
  doctor_id: string
  doctor_name: string | null
  can_edit?: boolean
  observation_text: string
  observed_at: string
  created_at: string
  revisions: { id: string; observation_text: string; revised_at: string; doctor_name: string | null }[]
}

export function formatShortDate(iso: string | null | undefined) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

interface ContextData {
  patients: PatientRecord[]
  selectedPatientId: string
  selectedWoundId: string
  wounds: WoundItem[]
  unassignedScans: UnassignedScan[]
  assessments: ApiAssessment[]
  summary: WoundSummaryResponse | null
  observations: ObservationRecord[]
  reviewHistory: { scans: Record<string, unknown>[]; pending: number; failed: number } | null
}
const EMPTY: ContextData = { patients: [], selectedPatientId: '', selectedWoundId: '', wounds: [], unassignedScans: [], assessments: [], summary: null, observations: [], reviewHistory: null }

export default function useLongitudinal() {
  const router = useRouter()
  const params = useSearchParams()
  const query = params.toString()
  const [refreshTick, setRefreshTick] = useState(0)
  const key = query
  const reviewLoader = useRef<ReturnType<typeof createSnapshotLoader> | null>(null)
  const [snapshot, setSnapshot] = useState<{key: string; data: ContextData; error: string} | null>(null)
  // The key prevents a previous patient's data being rendered even before the
  // effect cleanup runs; late completions are also ignored by the active flag.
  const current = snapshot?.key === key ? snapshot : null
  const data = current?.data || EMPTY
  const handleAuthError = useCallback((err: unknown, fallback: string) => {
    void fallback
    const error = err as { status?: number; message?: string }
    if (error.status === 401) {
      clearSession()
      router.replace('/login?reason=expired&next=' + encodeURIComponent('/longitudinal?' + query))
      return true
    }
    return false
  }, [router, query])

  useEffect(() => {
    let active = true
    let interval: ReturnType<typeof setInterval> | undefined
    let loader: ReturnType<typeof createSnapshotLoader> | null = null
    const load = async () => {
      try {
        const context = await loadWoundContext(new URLSearchParams(query), {
          patients: patientApi.list, scan: scanApi.get, wounds: longitudinalApi.listPatientWounds,
        })
        if (!active) return
        if (!context.selectedPatientId) {
          setSnapshot({ key, data: { ...EMPTY, ...context }, error: '' })
          return
        }
        loader = createSnapshotLoader(
          (etag: string | null) => longitudinalApi.review(context.selectedPatientId, context.selectedWoundId, etag),
          (review: { scans: Record<string, unknown>[]; pending: number; failed: number; assessments: ApiAssessment[]; summary: WoundSummaryResponse | null; observations: ObservationRecord[] }) => {
            if (active) setSnapshot({ key, data: { ...context, assessments: review.assessments, summary: review.summary, observations: review.observations, reviewHistory: review }, error: '' })
          },
          (err: Error | null) => {
            if (!active) return
            if (err) handleAuthError(err, 'Could not refresh wound records.')
            setSnapshot(previous => ({ key, data: previous?.key === key ? (err ? retainClinicalData(previous.data, err) || EMPTY : previous.data) : EMPTY,
              error: err ? `${err.message} Last loaded data may be out of date; use Retry.` : '' }))
          },
        )
        reviewLoader.current = loader
        await loader.check()
        if (active) interval = setInterval(() => { if (!document.hidden) void loader?.check() }, 15000)
      } catch (err) {
        if (!active) return
        handleAuthError(err, 'Could not load wound records.')
        setSnapshot(previous => ({ key, data: previous?.key === key ? retainClinicalData(previous.data, err) || EMPTY : EMPTY, error: (err as Error).message || 'Could not load wound records.' }))
      }
    }
    load()
    return () => { active = false; clearInterval(interval); loader?.dispose(); reviewLoader.current = null }
  }, [key, query, handleAuthError, refreshTick])

  const refresh = useCallback(() => setRefreshTick(t => t + 1), [])
  const refreshResults = useCallback(() => { void reviewLoader.current?.refresh() }, [])
  const selectPatient = (patient: string) => router.replace('/longitudinal?' + new URLSearchParams({ patient }))
  const selectWound = (wound: string) => router.replace('/longitudinal?' + new URLSearchParams({ patient: data.selectedPatientId, wound: wound || 'unassigned' }))
  const createWound = async (label: string, anatomicalLocation: string) => {
    const created = await longitudinalApi.createWound(data.selectedPatientId, { label, anatomicalLocation })
    // Navigate only if the originating selection is still the current URL.
    if (window.location.search.slice(1) === query) selectWound(created.id)
    return created
  }
  const linkScan = async (scanId: string) => {
    await longitudinalApi.linkScan(data.selectedWoundId, scanId)
    refresh()
  }
  const updateWound = async (label: string) => {
    await longitudinalApi.updateWound(data.selectedWoundId, { label })
    refresh()
  }
  const deleteWound = async () => {
    await longitudinalApi.deleteWound(data.selectedWoundId)
    selectWound('')
  }
  const unassignScan = async (scanId: string) => {
    await longitudinalApi.unassignScan(data.selectedWoundId, scanId)
    refresh()
  }
  const addObservation = async (payload: Parameters<typeof longitudinalApi.createObservation>[1]) => {
    await longitudinalApi.createObservation(data.selectedWoundId, payload)
    refresh()
  }
  const updateObservation = async (observationId: string, observationText: string) => {
    await longitudinalApi.updateObservation(data.selectedWoundId, observationId, observationText)
    refresh()
  }
  return { ...data, selectPatient, selectWound,
    loading: !current, loadError: current?.error || '',
    refresh, refreshResults, refreshTick,
    createWound, linkScan, updateWound, deleteWound, unassignScan,
    addObservation, updateObservation, handleAuthError,
    preferredScanId: params.get('scan') || '',
  }
}
