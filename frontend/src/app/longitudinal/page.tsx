import { Suspense } from 'react'
import LongitudinalReview from './LongitudinalReview'

export default function LongitudinalPage() {
  return <Suspense fallback={<main className="page">Loading scan review…</main>}>
    <LongitudinalReview />
  </Suspense>
}
