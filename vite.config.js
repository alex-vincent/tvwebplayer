import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

// In `vite` dev, serve the Vercel functions in api/ at the same paths they have in production
const devApi = {
  name: 'dev-api',
  configureServer(server) {
    for (const name of ['shazam', 'sxm-channels', 'sxm-now-playing', 'playlist', 'mdblist', 'tmdb', 'discover']) {
      server.middlewares.use(`/api/${name}`, async (req, res) => {
        const { default: handler } = await server.ssrLoadModule(`/api/${name}.js`)
        handler(req, res)
      })
    }
  },
}

// Built pages only (the dev server adds inline scripts of its own): a Content Security Policy that lets
// only the app's own scripts run. The page shows names, guides and artwork from IPTV providers, so if a
// bug ever let some of that through as HTML, the browser still wouldn't run it. That matters most in the
// desktop app, which turns off the browser's cross-site checks (see electron/main.cjs).
// Only scripts, plugins and <base> are restricted: streams, guides, artwork and provider APIs can be anywhere.
const contentSecurityPolicy = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(source) {
      // Browsers read Windows line endings as plain ones before checking a script against its hash, so
      // hash it that way: on a Windows build the theme script was blocked
      const html = source.replace(/\r\n?/g, '\n')
      // The inline scripts in index.html (the theme script), allowed by their exact content
      const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)]
        .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
      const policy = [
        // 'wasm-unsafe-eval' lets FFmpeg's WebAssembly compile; it allows no JavaScript eval().
        // gstatic.com is the Google Cast SDK; the extension id is Chrome's built-in Cast component, which the SDK loads.
        `script-src 'self' ${inline.join(' ')} 'wasm-unsafe-eval' https://www.gstatic.com chrome-extension://pkedcjkdefgpdelpbcmbmeomcjbeemfm`,
        // hls.js and the guide reader run in workers made from blob: (or data:) URLs
        "worker-src 'self' blob: data:",
        "object-src 'none'",
        "base-uri 'none'",
      ].join('; ')
      return { html, tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }] }
    },
  },
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // The functions read secrets (TMDB_API_KEY) from process.env, as on Vercel: in dev, take them from .env.local
  const env = loadEnv(mode, process.cwd(), '')
  if (env.TMDB_API_KEY && !process.env.TMDB_API_KEY) process.env.TMDB_API_KEY = env.TMDB_API_KEY
  return {
    // The website uses paths for its pages (/movies/…), which a refresh loads from the server, so its
    // files are linked from the root. The desktop app loads index.html from a file: links relative to it.
    base: process.env.ELECTRON_BUILD ? './' : '/',
    plugins: [react(), devApi, contentSecurityPolicy],
    define: {
      // The app's version, for services that ask apps to name themselves (LRCLIB)
      __APP_VERSION__: JSON.stringify(version),
      // The site's TMDB key, built into the page so browsers ask TMDB themselves (it allows web pages)
      // and Vercel's /api/tmdb is only a fallback. It can be read out of the page's script, like the
      // Apple TV app's: use a v4 read access token, which can only read. See src/utils/discovery.js.
      'import.meta.env.VITE_APP_TMDB_KEY': JSON.stringify((env.VITE_APP_TMDB_KEY || env.TMDB_API_KEY || '').trim()),
    },
    // FFmpeg WebAssembly starts its own worker and loads its core by URL, which breaks if pre-bundled
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg'],
    },
  }
})
