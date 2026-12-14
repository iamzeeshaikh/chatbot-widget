import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // lib/gmailintake.ts runs the Apps Script's own parser; ship the file with it.
  outputFileTracingIncludes: {
    '/api/intake/pull': ['./scripts/quote-intake-apps-script.gs'],
    '/api/intake/script': ['./scripts/quote-intake-apps-script.gs', './scripts/sports-quote-intake-apps-script.gs'],
    '/w.js': ['./public/widget.js'],
  },
  // Paths that exist for the ZeeOps dashboards only. On a ZeeDesk host they do
  // not resolve: the original widget file names chat.zeeops.dev, and the
  // install page is written for the ZeeOps app. Done here, by host, rather
  // than in middleware, so the widget every site loads never passes through
  // code that could fail.
  async rewrites() {
    const zeedesk = [{ type: 'host' as const, value: '(app|chat)\\.zeedesk\\.dev' }]
    return {
      beforeFiles: [
        { source: '/widget.js', has: zeedesk, destination: '/_not-found' },
        // ZeeDesk has its own install page; the ZeeOps one never shows there.
        { source: '/install', has: zeedesk, destination: '/zd-install' },
        // Browsers ask for /favicon.ico whatever the page links to. On a
        // ZeeDesk host that answers with ZeeDesk's mark, not app/favicon.ico.
        { source: '/favicon.ico', has: zeedesk, destination: '/zd-icons/favicon.ico' },
      ],
    }
  },
  async headers() {
    return [
      {
        // Every page and route (14 Dec 2026): no other site may frame the
        // dashboard (clickjacking a Send, a Delete or the Members page), the
        // browser must not second-guess a content type, and a link out of the
        // dashboard does not carry its full address in the Referer. Nothing of
        // ours is framed by another origin: the widget is a script, not an iframe.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // These two pass on an image fetched from a company site, which may be
        // an SVG. Opened directly it would run on this origin; sandboxed, it is
        // only ever a picture.
        source: '/api/(logo|site-icon)/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox" },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Access-Control-Allow-Methods', value: 'GET,POST,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        ],
      },
      {
        // Never cache widget.js — all sites must always get the latest version
        source: '/widget.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Pragma', value: 'no-cache' },
          { key: 'Expires', value: '0' },
          { key: 'Access-Control-Allow-Origin', value: '*' },
        ],
      },
    ]
  },
}

export default nextConfig
