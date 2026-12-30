import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { noiseSuppressionAudioWorkletVitePlugin } from '@workadventure/noise-suppression/vite'
import { defineConfig } from 'vite'

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || 'http://localhost:8000'
const reverbProxyTarget = process.env.VITE_REVERB_PROXY_TARGET || 'http://localhost:8080'
const livekitProxyTarget = process.env.VITE_LIVEKIT_PROXY_TARGET || 'http://localhost:7880'

export default defineConfig({
  plugins: [react(), tailwindcss(), noiseSuppressionAudioWorkletVitePlugin()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
      '/sanctum': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
      '/broadcasting': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
      '/storage': {
        target: apiProxyTarget,
        changeOrigin: false,
      },
      '/app': {
        target: reverbProxyTarget,
        ws: true,
        changeOrigin: false,
      },
      '/apps': {
        target: reverbProxyTarget,
        changeOrigin: false,
      },
      '/livekit': {
        target: livekitProxyTarget,
        ws: true,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/livekit/, ''),
      },
    },
  },
})
