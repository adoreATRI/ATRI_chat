import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { defaultAppConfig } from './server/lib/host-config.mjs'

const hostPort = (() => {
  try {
    const config = JSON.parse(readFileSync(new URL('./Data/config/app.json', import.meta.url), 'utf8'))
    return Number(config.port) || defaultAppConfig.port
  } catch (error) {
    return defaultAppConfig.port
  }
})()

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    proxy: {
      '/api': `http://127.0.0.1:${hostPort}`,
    },
  },
})
