'use client'
import { useParams, useSearchParams } from 'next/navigation'
import TissueSelection from './TissueSelection'

export default function TissuePage() {
  const { scanId } = useParams()
  const params = useSearchParams()
  return <TissueSelection key={scanId} scanId={scanId} returnTo={params.get('returnTo')} />
}
