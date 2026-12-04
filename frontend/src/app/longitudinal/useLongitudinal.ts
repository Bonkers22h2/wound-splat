// Data-loading hook for longitudinal wound monitoring. Keeps API state,
// auth redirects, and mutations out of page.tsx — the same split used by
// viewer/[scanId]/useWoundViewer.js.
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { longitudinalApi, patientApi } from '@/lib/api'
import { clearSession } from '@/lib/auth'
import type { AlignmentStatus, CalibrationStatus, WoundMeasurements, WoundScan } from '@/lib/longitudinalFixtures'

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
  alignment_status: AlignmentStatus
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

export function toDisplayScan(a: ApiAssessment): WoundScan {
  return {
    id: a.scan_id,
    scanNumber: a.visit_number,
    label: a.offset_label,
    visitOffset: a.visit_label,
    date: formatShortDate(a.assessment_date),
    time: new Date(a.assessment_date).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    frameCount: a.frames_extracted ?? 0,
    registrationRate: a.registration_rate ?? 0,
    calibrationStatus: a.calibration_status,
    alignmentStatus: a.alignment_status,
    measurements: {
      surface_area_cm2: a.measurements?.surface_area_cm2 ?? 0,
      volume_cm3: a.measurements?.volume_cm3 ?? 0,
      max_depth_mm: a.measurements?.max_depth_mm ?? 0,
      width_cm: a.measurements?.width_cm ?? 0,
      height_cm: a.measurements?.height_cm ?? 0,
    },
    tissue: a.tissue && a.tissue.usable
      ? {
          granulation_percent: a.tissue.granulation_percent ?? 0,
          fibrin_percent: a.tissue.fibrin_percent ?? 0,
          callus_percent: a.tissue.callus_percent ?? 0,
          wound_fraction_of_box: a.tissue.wound_fraction_percent ?? 0,
        }
      : null,
  }
}

export default function useLongitudinal(samplePreview: boolean, includeUncalibrated: boolean) {
  const router = useRouter()

  const [patients, setPatients] = useState<PatientRecord[]>([])
  const [selectedPatientId, setSelectedPatientId] = useState('')
  const [wounds, setWounds] = useState<WoundItem[]>([])
  const [unassignedScans, setUnassignedScans] = useState<UnassignedScan[]>([])
  const [selectedWoundId, setSelectedWoundId] = useState('')
  const [assessments, setAssessments] = useState<ApiAssessment[]>([])
  const [summary, setSummary] = useState<WoundSummaryResponse | null>(null)
  const [comparison, setComparison] = useState<CompareResponse | null>(null)
  const [observations, setObservations] = useState<ObservationRecord[]>([])

  const [scanAId, setScanAId] = useState('')
  const [scanBId, setScanBId] = useState('')
  const [loading, setLoading] = useState(!samplePreview)
  const [loadError, setLoadError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const handleAuthError = useCallback((err: unknown, fallback: string) => {
    const e = err as { status?: number; message?: string }
    if (e?.status === 401) {
      clearSession()
      router.replace('/login?reason=expired&next=/longitudinal')
      return true
    }
    setLoadError(e?.message || fallback)
    return false
  }, [router])

  // Load patients. No synchronous setState inside effects so React 19 lint passes cleanly.
  useEffect(() => {
    if (samplePreview) return
    let active = true
    patientApi.list()
      .then((list: PatientRecord[]) => {
        if (!active) return
        const items = Array.isArray(list) ? list : []
        setPatients(items)
        setLoadError('')
        setSelectedPatientId(prev => (prev && items.some(p => p.id === prev) ? prev : (items[0]?.id || '')))
      })
      .catch(err => {
        if (active) handleAuthError(err, 'Could not load patient records from the backend.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [samplePreview, refreshTick, handleAuthError])

  // Load tracked wounds + unassigned scans for the active patient.
  useEffect(() => {
    if (samplePreview || !selectedPatientId) return
    let active = true
    longitudinalApi.listPatientWounds(selectedPatientId)
      .then((res: { wounds: WoundItem[]; unassigned_scans: UnassignedScan[] }) => {
        if (!active) return
        const nextWounds = Array.isArray(res?.wounds) ? res.wounds : []
        setWounds(nextWounds)
        setUnassignedScans(Array.isArray(res?.unassigned_scans) ? res.unassigned_scans : [])
        setSelectedWoundId(prev => (prev && nextWounds.some(w => w.id === prev) ? prev : (nextWounds[0]?.id || '')))
      })
      .catch(err => {
        if (active) handleAuthError(err, 'Could not load wounds for this patient.')
      })
    return () => { active = false }
  }, [samplePreview, selectedPatientId, refreshTick, handleAuthError])

  // Load assessments, statistical summary, and clinician observations for the active wound.
  useEffect(() => {
    if (samplePreview || !selectedWoundId) return
    let active = true
    Promise.all([
      longitudinalApi.getAssessments(selectedWoundId),
      longitudinalApi.getSummary(selectedWoundId, { includeUncalibrated }),
      longitudinalApi.listObservations(selectedWoundId),
    ])
      .then(([assessRes, summaryRes, obsRes]) => {
        if (!active) return
        const items: ApiAssessment[] = Array.isArray(assessRes?.assessments) ? assessRes.assessments : []
        setAssessments(items)
        setSummary(summaryRes || null)
        setObservations(Array.isArray(obsRes?.observations) ? obsRes.observations : [])
        setLoadError('')

        const complete = items.filter(a => a.is_complete)
        setScanAId(prev => (prev && complete.some(i => i.scan_id === prev) ? prev : (complete[0]?.scan_id || '')))
        setScanBId(prev => (prev && complete.some(i => i.scan_id === prev) ? prev : (complete[complete.length - 1]?.scan_id || '')))
      })
      .catch(err => {
        if (active) handleAuthError(err, 'Could not load longitudinal data for this wound.')
      })
    return () => { active = false }
  }, [samplePreview, selectedWoundId, includeUncalibrated, refreshTick, handleAuthError])

  // Load authoritative pairwise comparison from the backend whenever A or B changes.
  useEffect(() => {
    if (samplePreview || !selectedWoundId || !scanAId || !scanBId) return
    if (!assessments.some(a => a.scan_id === scanAId) || !assessments.some(a => a.scan_id === scanBId)) return
    let active = true
    longitudinalApi.compare(selectedWoundId, scanAId, scanBId)
      .then((res: CompareResponse) => { if (active) setComparison(res) })
      .catch(err => { if (active) handleAuthError(err, 'Could not compare the selected visits.') })
    return () => { active = false }
  }, [samplePreview, selectedWoundId, scanAId, scanBId, assessments, handleAuthError])

  const selectPatient = useCallback((patientId: string) => {
    setSelectedPatientId(patientId)
    setWounds([])
    setUnassignedScans([])
    setSelectedWoundId('')
    setAssessments([])
    setSummary(null)
    setComparison(null)
    setObservations([])
    setScanAId('')
    setScanBId('')
  }, [])

  const selectWound = useCallback((woundId: string) => {
    setSelectedWoundId(woundId)
    setAssessments([])
    setSummary(null)
    setComparison(null)
    setObservations([])
    setScanAId('')
    setScanBId('')
  }, [])

  const refresh = useCallback(() => setRefreshTick(t => t + 1), [])

  const createWound = useCallback(async (label: string, anatomicalLocation: string) => {
    const created = await longitudinalApi.createWound(selectedPatientId, {
      label: label.trim(),
      anatomicalLocation: anatomicalLocation.trim() || null,
    })
    selectWound(created.id)
    refresh()
    return created as WoundItem
  }, [selectedPatientId, selectWound, refresh])

  const linkScan = useCallback(async (scanId: string) => {
    await longitudinalApi.linkScan(selectedWoundId, scanId)
    refresh()
  }, [selectedWoundId, refresh])

  const addObservation = useCallback(async (observationText: string, scanId: string | null) => {
    await longitudinalApi.createObservation(selectedWoundId, {
      observationText: observationText.trim(),
      scanId,
    })
    refresh()
  }, [selectedWoundId, refresh])

  const hasWound = !samplePreview && Boolean(selectedWoundId)
  return {
    patients,
    selectedPatientId,
    selectPatient,
    wounds: samplePreview || !selectedPatientId ? [] : wounds,
    unassignedScans: samplePreview || !selectedPatientId ? [] : unassignedScans,
    selectedWoundId: samplePreview ? '' : selectedWoundId,
    selectWound,
    assessments: hasWound ? assessments : [],
    summary: hasWound ? summary : null,
    comparison: hasWound && scanAId && scanBId ? comparison : null,
    observations: hasWound ? observations : [],
    scanAId,
    scanBId,
    setScanAId,
    setScanBId,
    loading: !samplePreview && loading,
    loadError: samplePreview ? '' : loadError,
    refresh,
    createWound,
    linkScan,
    addObservation,
    handleAuthError,
  }
}
