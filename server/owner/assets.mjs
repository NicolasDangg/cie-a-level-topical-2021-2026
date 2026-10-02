// The owner builds (web/private/login and web/private/app) live outside the
// public site and are read from the function bundle (vercel.json includeFiles).
// Only flat, hashed asset names are served; nothing can name a path.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PRIVATE_DIR = fileURLToPath(new URL('../../web/private/', import.meta.url))

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/

/** { body, type } for build/<dir>/<name>, or null. Source maps are never served. */
export async function readAsset(build, dir, name, root = PRIVATE_DIR) {
  if (!NAME.test(name) || name.includes('..') || name.endsWith('.map')) return null
  const type = TYPES[path.extname(name).toLowerCase()]
  if (!type) return null
  try {
    return { body: await readFile(path.join(root, build, dir, name)), type }
  } catch {
    return null
  }
}

export async function readPage(build, root = PRIVATE_DIR) {
  try {
    return await readFile(path.join(root, build, 'index.html'), 'utf8')
  } catch {
    return null
  }
}
