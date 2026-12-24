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

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#176B61',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <Suspense
          fallback={
            <div role="status" className="empty" style={{ minHeight: '50dvh', padding: '32px 16px' }}>
              Loading…
            </div>
          }
        >
          <ClinicalSessionBoundary>{children}</ClinicalSessionBoundary>
        </Suspense>
      </body>
    </html>
  )
}
