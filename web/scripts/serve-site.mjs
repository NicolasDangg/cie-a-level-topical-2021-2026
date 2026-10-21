// Serve web/site/ the way Vercel does with vercel.json: /owner goes to the
// owner function (api/owner.mjs, the same code Vercel runs), then real files
// first, directory index.html, then /app/* falls back to the app shell.
//   node scripts/serve-site.mjs [port]
// The owner function reads OWNER_* (and optional KV_*) from the environment.
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import owner from '../../api/owner.mjs'

const site = fileURLToPath(new URL('../site', import.meta.url))
const port = Number(process.argv[2] ?? 4174)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.pdf': 'application/pdf',
}

function file(p) {
  const full = path.join(site, p)
  if (!full.startsWith(site)) return null
  try {
    const st = statSync(full)
    if (st.isFile()) return full
    if (st.isDirectory()) return file(path.join(p, 'index.html'))
  } catch {}
  return null
}

/** Node request -> web Request -> owner function -> Node response. */
async function toFunction(req, res) {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  const method = req.method ?? 'GET'
  const request = new Request(`http://${req.headers.host ?? `localhost:${port}`}${req.url}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(req),
    duplex: 'half',
  })
  const response = await owner.fetch(request)
  const out = {}
  response.headers.forEach((v, k) => (out[k] = v))
  const cookies = response.headers.getSetCookie()
  if (cookies.length) out['set-cookie'] = cookies
  res.writeHead(response.status, out)
  if (response.body && method !== 'HEAD') Readable.fromWeb(response.body).pipe(res)
  else res.end()
}

createServer((req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname
  // vercel.json: crops and PDFs are redirected to R2, which is where they live.
  const asset = pathname.match(/^\/(9618|9702|9990|9231|9700|9701)\/(.+\.(?:png|pdf))$/)
  if (asset) {
    res.writeHead(308, { location: `https://img.topicalpaper.me/${asset[1]}/${asset[2]}` })
    res.end()
    return
  }
  // vercel.json: /owner and /owner/* are rewritten to the function before any file.
  if (pathname === '/owner' || pathname.startsWith('/owner/') || pathname === '/api/owner') {
    toFunction(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
    return
  }
  let url
  try {
    url = decodeURIComponent(pathname)
  } catch {
    res.writeHead(400).end('Bad request')
    return
  }
  let found = file(url)
  if (!found && (url === '/app' || url.startsWith('/app/'))) found = file('/app/index.html')
  if (!found) {
    res.writeHead(404).end('Not found')
    return
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(found)] ?? 'application/octet-stream' })
  createReadStream(found).pipe(res)
}).listen(port, () => console.log(`serving web/site on http://localhost:${port}`))
