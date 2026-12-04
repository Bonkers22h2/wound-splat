import './globals.css'
import { Suspense } from 'react'
import ClinicalSessionBoundary from './components/ClinicalSessionBoundary'

export const metadata = {
  title: 'Wound-Splat',
  description: '3D Wound Monitoring System',
  icons: {
    icon: '/wound-splat-logo.png',
  },
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body><Suspense fallback={<div role="status">Loading…</div>}><ClinicalSessionBoundary>{children}</ClinicalSessionBoundary></Suspense></body>
    </html>
  )
}
