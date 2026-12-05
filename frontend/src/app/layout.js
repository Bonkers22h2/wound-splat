import { Inter } from 'next/font/google'
import './globals.css'
import { Suspense } from 'react'
import ClinicalSessionBoundary from './components/ClinicalSessionBoundary'

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

export const metadata = {
  title: 'Wound-Splat',
  description: '3D Wound Monitoring System',
  icons: {
    icon: '/wound-splat-logo.png',
  },
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable}>
      <body><Suspense fallback={<div role="status">Loading…</div>}><ClinicalSessionBoundary>{children}</ClinicalSessionBoundary></Suspense></body>
    </html>
  )
}
