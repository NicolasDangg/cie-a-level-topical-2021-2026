// Makes the owner secrets. Run once, on your own machine:
//   node server/tools/owner-secrets.mjs
// Prints a new login key (keep it in a password manager; it is shown once and
// stored nowhere), the verifier the server checks it against, and a session
// signing secret. Put OWNER_KEY_VERIFIER and OWNER_SESSION_SECRET in the
// Vercel project's environment variables (Production, and Preview only if you
// want previews to accept the same key). Never give them a VITE_ prefix.
//
// To change only the key, pass --verifier-only and paste the new verifier.
import { randomBytes } from 'node:crypto'
import { makeVerifier } from '../owner/auth.mjs'

const key = randomBytes(32).toString('base64url')
const verifier = await makeVerifier(key)
console.log(`Owner login key (shown once):\n  ${key}\n`)
console.log(`OWNER_KEY_VERIFIER=${verifier}`)
if (!process.argv.includes('--verifier-only')) console.log(`OWNER_SESSION_SECRET=${randomBytes(48).toString('base64url')}`)
