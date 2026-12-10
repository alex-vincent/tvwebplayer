import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  base: './',
  plugins: [react()],
  // FFmpeg WebAssembly starts its own worker and loads its core by URL, which breaks if pre-bundled
  optimizeDeps: {
    exclude: ['@ffmpeg/ffmpeg'],
  },
})
