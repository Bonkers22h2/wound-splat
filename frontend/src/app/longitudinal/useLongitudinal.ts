// Data-loading hook for longitudinal wound monitoring. Keeps API state,
// auth redirects, and mutations out of page.tsx — the same split used by
// viewer/[scanId]/useWoundViewer.js.
import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { longitudinalApi, patientApi, scanApi } from '@/lib/api'
import { loadWoundContext } from '@/lib/woundContext.mjs'
import { clearSession } from '@/lib/auth'
import type { CalibrationStatus, WoundMeasurements } from '@/lib/longitudinalFixtures'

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
  calibration_status: CalibrationStatus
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

export interface CompareResponse {
  days_between: number
  comparable_scale: boolean
  scale_caveat: boolean
  trend: { code: string; label: string; tone: 'positive' | 'negative' | 'neutral' }
  geometric_changes: Record<
    string,
    {
      label: string
      unit: string
      primary: boolean
      baseline: number | null
      comparison: number | null
      absolute_change: number | null
      percent_change: number | null
      change_per_week: number | null
      direction: string
    }
  >
  tissue_comparison: {
    available: boolean
    status: string
    shifts: Record<
      string,
      {
        label: string
        baseline_percent: number
        comparison_percent: number
        percentage_point_change: number
      }
    > | null
  }
  caveats: string[]
}

export interface ObservationRecord {
  id: string
  wound_id: string
  scan_id: string | null
  doctor_id: string
  doctor_name: string | null
  observation_text: string
  observed_at: string
  created_at: string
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
}
const EMPTY: ContextData = { patients: [], selectedPatientId: '', selectedWoundId: '', wounds: [], unassignedScans: [], assessments: [], summary: null, observations: [] }

export default function useLongitudinal(samplePreview: boolean) {
  const router = useRouter()
  const params = useSearchParams()
  const query = params.toString()
  const [refreshTick, setRefreshTick] = useState(0)
  const key = query + ':' + refreshTick + ':' + samplePreview
  const [snapshot, setSnapshot] = useState<{key: string; data: ContextData; error: string} | null>(null)
  // The key prevents a previous patient's data being rendered even before the
  // effect cleanup runs; late completions are also ignored by the active flag.
  const current = snapshot?.key === key ? snapshot : null
  const data = current?.data || EMPTY
  const [scanAId, setScanAId] = useState('')
  const [scanBId, setScanBId] = useState('')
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
    if (samplePreview) return
    let active = true
    const load = async () => {
      try {
        const context = await loadWoundContext(new URLSearchParams(query), {
          patients: patientApi.list, scan: scanApi.get, wounds: longitudinalApi.listPatientWounds,
        })
        let assessments: ApiAssessment[] = []
        let summary: WoundSummaryResponse | null = null
        let observations: ObservationRecord[] = []
        if (context.selectedWoundId) {
          const [history, stats, notes] = await Promise.all([
            longitudinalApi.getAssessments(context.selectedWoundId),
            longitudinalApi.getSummary(context.selectedWoundId),
            longitudinalApi.listObservations(context.selectedWoundId),
          ])
          assessments = history.assessments
          summary = stats
          observations = notes.observations
        }
        if (active) setSnapshot({ key, data: { ...context, assessments, summary, observations }, error: '' })
      } catch (err) {
        if (!active) return
        handleAuthError(err, 'Could not load wound records.')
        setSnapshot({ key, data: EMPTY, error: (err as Error).message || 'Could not load wound records.' })
      }
    }
    load()
    return () => { active = false }
  }, [key, query, samplePreview, handleAuthError])

  const refresh = useCallback(() => setRefreshTick(t => t + 1), [])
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
  const addObservation = async (observationText: string, scanId: string | null) => {
    await longitudinalApi.createObservation(data.selectedWoundId, { observationText, scanId })
    refresh()
  }
  return { ...data, scanAId, scanBId, setScanAId, setScanBId, selectPatient, selectWound,
    loading: !samplePreview && !current, loadError: current?.error || '',
    comparison: null as CompareResponse | null, refresh, refreshTick,
    createWound, linkScan, addObservation, handleAuthError,
    preferredScanId: params.get('scan') || '',
  }
}
