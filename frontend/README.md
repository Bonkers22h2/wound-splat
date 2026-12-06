# Wound-Splat Frontend

Next.js UI for Wound-Splat. See the [root README](../README.md) for setup, architecture, and usage.

```bash
npm install
npm run dev   # http://localhost:3000 (expects the backend on :8000)
```

## Clinic display name

Set `NEXT_PUBLIC_CLINIC_NAME="Your Clinic Name"` in `frontend/.env.local` before
starting development or building for deployment. The default is `Wound-Splat Clinic`.
This is a public display label shared by the navbar, dashboard and patient screen;
it does not change accounts, registration, permissions or patient ownership.
Next.js embeds it at build time, so rebuild a production deployment after changing it.

## Review behavior

Longitudinal comparisons and summaries share one owner-scoped snapshot, refreshed
every 15 seconds while the page is visible, and after tissue saves. An ETag avoids
resending unchanged history. Refresh also reloads patient/wound selector metadata.
Volume and depth have separate unit axes with elapsed-time date spacing (UTC).
The exact-values table includes missing values explicitly; unknown scales are not
plotted. Retry reloads failed data requests; it does not restart reconstruction jobs.
