import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Next.js blocks cross-origin requests to dev-only assets by default. Allow
  // the remote proxy and this computer's LAN address for phone testing.
  allowedDevOrigins: ['*.proxy.runpod.net', '192.168.1.130', '127.0.0.1', 'localhost'],
  experimental: {
    // Proxied requests (the /api rewrite below) buffer the body with a 10MB
    // default cap, which truncated wound-video uploads and reset the socket.
    // Raise it to cover the 100MB client-side upload limit, with headroom.
    proxyClientMaxBodySize: '150mb',
    serverActions: {
      bodySizeLimit: '100mb',
    },
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ],
    }];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.BACKEND_ORIGIN || "http://localhost:8000"}/:path*`,
      },
    ];
  },
};

export default nextConfig;
