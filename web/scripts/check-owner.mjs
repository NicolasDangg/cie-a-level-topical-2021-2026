// Browser check of the owner side against the built site, served the way
// Vercel serves it (scripts/serve-site.mjs runs the real owner function).
//   npm run build && node scripts/check-owner.mjs [outDir]
// Makes throwaway owner secrets for this run only. Marking calls go to the
// mock provider in server/test/mock-provider.mjs, never a paid API.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { makeVerifier } from '../../server/owner/auth.mjs'

const require = createRequire(import.meta.url)
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const outDir = path.resolve(process.argv[2] ?? 'screenshots/owner')
mkdirSync(outDir, { recursive: true })
const PORT = 4175
const BASE = `http://localhost:${PORT}`
const KEY = `check-${crypto.randomUUID()}-${crypto.randomUUID()}`
const problems = []
const fail = (msg) => problems.push(msg)
const IGNORED = ['/_vercel/insights/script.js']

const server = spawn(process.execPath, [fileURLToPath(new URL('./serve-site.mjs', import.meta.url)), String(PORT)], {
  stdio: 'pipe',
  env: {
    ...process.env,
    VERCEL: '',
    OWNER_KEY_VERIFIER: await makeVerifier(KEY, { N: 2 ** 14 }),
    OWNER_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    OWNER_SESSION_VERSION: '1',
  },
})
server.stderr.on('data', (d) => process.stderr.write(d))
await new Promise((resolve) => server.stdout.once('data', resolve))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' })

async function newPage(name, { width = 1280, height = 860, theme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript((t) => localStorage.setItem('tp:theme', t), theme)
  const page = await context.newPage()
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !/_vercel\/insights|status of 40[14]/.test(m.text())) fail(`${name}: console.${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => fail(`${name}: page error: ${e.message}`))
  return { context, page }
}

async function axe(page, name) {
  // evaluate() isn't subject to the page's CSP, which forbids inline scripts.
  await page.evaluate(axeSource)
  const { violations } = await page.evaluate(() => window.axe.run(document))
  for (const v of violations) fail(`axe on ${name} ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 2).join(' | ')})`)
}

async function signIn(page, key = KEY) {
  await page.goto(`${BASE}/owner`, { waitUntil: 'networkidle' })
  await page.getByLabel('Key').fill(key)
  await page.getByRole('button', { name: 'Continue' }).click()
}

try {
  // 1. Public navigation never touches /owner.
  {
    const { context, page } = await newPage('public')
    const owner = []
    page.on('request', (r) => new URL(r.url()).pathname.startsWith('/owner') && owner.push(r.url()))
    for (const p of ['/', '/app/', '/app/9702', '/app/practice']) await page.goto(`${BASE}${p}`, { waitUntil: 'networkidle' })
    if (owner.length) fail(`public pages requested ${owner.join(', ')}`)
    await context.close()
  }

  // 2. The key box: labelled, focused, generic failure, no owner code.
  let appScript
  {
    const { context, page } = await newPage('login')
    const res = await page.goto(`${BASE}/owner`, { waitUntil: 'networkidle' })
    if (!/private, no-store/.test(res.headers()['cache-control'] ?? '')) fail('login page is cacheable')
    if (!(await page.getByRole('dialog', { name: 'Sign in' }).isVisible())) fail('login: no Sign in dialog')
    if (!(await page.getByLabel('Key').evaluate((el) => el === document.activeElement))) fail('login: key field not focused')
    await page.keyboard.press('Escape')
    if (!(await page.getByRole('dialog').isVisible())) fail('login: Escape closed the dialog')
    await axe(page, 'login')
    await page.screenshot({ path: path.join(outDir, 'login.png') })
    await signIn(page, 'not-the-key')
    await page.getByRole('alert').filter({ hasText: "That key didn't work." }).waitFor()
    if (await page.locator('text=Owner').count()) fail('login: owner UI shown after a wrong key')
    await page.screenshot({ path: path.join(outDir, 'login-wrong.png') })

    // Forged client state does not unlock anything.
    await context.addCookies([{ name: 'tp_owner', value: 'eyJzdWIiOiJvd25lciJ9.forged', url: `${BASE}/owner` }])
    await page.evaluate(() => localStorage.setItem('tp:owner', '1'))
    await page.reload({ waitUntil: 'networkidle' })
    if (!(await page.getByRole('dialog', { name: 'Sign in' }).isVisible())) fail('forged cookie/localStorage unlocked the owner app')
    await context.close()
  }

  // 3. The right key opens the owner app; its assets are owner-only.
  {
    const { context, page } = await newPage('owner')
    await signIn(page)
    await page.getByRole('heading', { name: 'Owner' }).waitFor()
    appScript = await page.locator('script[type=module]').getAttribute('src')
    if (!appScript?.startsWith('/owner/assets/')) fail(`owner app script at ${appScript}`)
    const cookies = await context.cookies()
    const session = cookies.find((c) => c.name === 'tp_owner')
    if (!session?.httpOnly || session.sameSite !== 'Strict' || session.path !== '/owner') fail(`session cookie flags: ${JSON.stringify(session)}`)
    if (await page.evaluate(() => document.cookie.includes('tp_owner'))) fail('session cookie readable from JS')

    // Logged out: the app closes, the key box returns, copies stop working.
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('dialog', { name: 'Sign in' }).waitFor()
    const anon = await browser.newContext()
    await anon.addCookies([{ ...session, url: `${BASE}/owner`, domain: undefined, path: undefined }])
    const copied = await anon.request.get(`${BASE}/owner/api/session`)
    if (copied.status() !== 401) fail(`copied cookie after logout: ${copied.status()}`)
    await anon.close()
    await context.close()
  }

  // 4. Direct requests without a session are refused.
  {
    const anon = await browser.newContext()
    for (const [url, want] of [
      [appScript, 404],
      [`${appScript}.map`, 404],
      ['/owner/api/session', 401],
      ['/api/owner?route=assets/x.js', 404],
    ]) {
      const res = await anon.request.get(`${BASE}${url}`)
      if (res.status() !== want) fail(`unauthenticated GET ${url}: ${res.status()}, expected ${want}`)
      if (!/no-store/.test(res.headers()['cache-control'] ?? '')) fail(`GET ${url} is cacheable`)
    }
    const mark = await anon.request.post(`${BASE}/owner/api/mark`, { data: {}, headers: { Origin: BASE } })
    if (mark.status() !== 401) fail(`unauthenticated mark: ${mark.status()}`)
    await anon.close()
  }
} finally {
  await browser.close()
  server.kill()
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`owner checks: OK (screenshots in ${outDir})`)
