import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command, isPreview }) => {
  const development = command === 'serve' && !isPreview
  const headers = {
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': [
      "default-src 'self'", `script-src 'self'${development ? " 'unsafe-inline'" : ''}`,
      "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self' data: https://tile.openstreetmap.org",
      "connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
      "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'none'",
    ].join('; '),
  }
  return { plugins: [react()],
    server: { host: '127.0.0.1', allowedHosts: ['localhost', '127.0.0.1'], headers,
      proxy: { '/api/client': { target: 'http://127.0.0.1:8080', changeOrigin: true }, '/api/admin': { target: 'http://127.0.0.1:8080', changeOrigin: true }, '/api/auth': { target: process.env.VITE_API_BASE_URL || 'http://127.0.0.1:5001', rewrite: path => path.replace(/^\/api/, '') } } },
    preview: { host: '127.0.0.1', allowedHosts: ['localhost', '127.0.0.1'], headers,
      proxy: { '/api/client': { target: 'http://127.0.0.1:8080', changeOrigin: true }, '/api/admin': { target: 'http://127.0.0.1:8080', changeOrigin: true }, '/api/auth': { target: process.env.VITE_API_BASE_URL || 'http://127.0.0.1:5001', rewrite: path => path.replace(/^\/api/, '') } } },
  }
})
