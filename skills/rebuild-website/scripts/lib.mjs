// Shared helpers for the rebuild-website scripts. Node 18+, no dependencies.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const sleep = ms => new Promise(r => setTimeout(r, ms))

/** `--flag value`, `--flag=value` and bare `--flag` (true); everything else is positional. */
export function parseArgs (argv, booleans = []) {
  const flags = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const eq = a.indexOf('=')
    if (eq > 0) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue }
    const name = a.slice(2)
    const next = argv[i + 1]
    if (booleans.includes(name) || next === undefined || next.startsWith('--')) flags[name] = true
    else { flags[name] = next; i++ }
  }
  return { flags, rest }
}

export function fail (message, code = 1) {
  console.error(`\n${message}\n`)
  process.exit(code)
}

/** The key comes from the environment, or from a MIROMIRO_API_KEY line in the project's env file. */
export function readKey () {
  if (process.env.MIROMIRO_API_KEY) return process.env.MIROMIRO_API_KEY.trim()
  for (const f of ['.env.local', '.env']) {
    if (!existsSync(f)) continue
    const m = /^\s*MIROMIRO_API_KEY\s*=\s*["']?([^"'\r\n#\s]+)/m.exec(readFileSync(f, 'utf8'))
    if (m) return m[1]
  }
  return null
}

export function slugify (text, max = 40) {
  const s = String(text || '').toLowerCase().normalize('NFKD').replace(/[^\x20-\x7e]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return s.slice(0, max).replace(/-+$/, '')
}

/**
 * The public path local assets are served from. Written without a leading
 * slash it is taken from the site root ("rebuild/" -> "/rebuild/"): Git Bash on
 * Windows rewrites an argument that starts with a slash into a Windows path,
 * and that path would be written into the code. "./assets/" stays relative.
 */
export function publicBase (raw) {
  let base = String(raw).replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(base)) {
    fail(`--base arrived as "${base}": the shell turned a path starting with "/" into a Windows path.\nWrite it without the leading slash (--base rebuild/). A base that does not start with "./" is taken from the site root.`)
  }
  if (!/^(\.{1,2}\/|\/|https?:)/.test(base)) base = '/' + base
  return base.endsWith('/') ? base : base + '/'
}

/** Every way one remote address can be written inside markup, JSX or CSS. */
function spellings (url) {
  const out = new Set([url, url.replace(/&/g, '&amp;')])
  try { out.add(decodeURI(url)) } catch {}
  return [...out].sort((a, b) => b.length - a.length)
}

/**
 * Point remote asset addresses at local copies. `map` is { remoteUrl: fileName },
 * `base` the public path the files are served from ("/rebuild/", "./assets/").
 * Longest addresses first, so one URL that is the start of another is not cut.
 */
export function rewriteAssets (text, map, base) {
  const prefix = base.endsWith('/') ? base : base + '/'
  let out = text
  let count = 0
  const urls = Object.keys(map).sort((a, b) => b.length - a.length)
  for (const url of urls) {
    for (const form of spellings(url)) {
      if (!out.includes(form)) continue
      // Not when the match is only the start of a longer address.
      const re = new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w\\-./%?=&#~+:@])', 'g')
      out = out.replace(re, () => { count++; return prefix + map[url] })
    }
  }
  return { text: out, count }
}

/**
 * playwright-core, from this skill's own folder or from the project the agent
 * is working in (playwright-core, playwright or @playwright/test all carry it).
 */
export async function loadChromium () {
  const here = new URL('.', import.meta.url)
  const roots = [here, pathToFileURL(resolve(process.cwd()) + '/')]
  for (const root of roots) {
    const require = createRequire(new URL('package.json', root))
    for (const name of ['playwright-core', 'playwright']) {
      try {
        const chromium = require(name).chromium
        if (chromium) return chromium
      } catch {}
    }
  }
  const dir = join(decodeURIComponent(here.pathname).replace(/^\/([A-Za-z]:)/, '$1'))
  // "cd, then install": with --prefix npm would add the folder it is run from as a dependency.
  fail(`The screenshot scripts need playwright-core (it drives the Chrome already on this machine, nothing else is fetched).\nAdd it once:\n\n  cd "${dir}" && npm install\n`, 3)
}

/**
 * The Chrome that is installed on the machine, sandbox on. Edge is the
 * stand-in on a Windows machine without Chrome.
 */
export async function launchBrowser () {
  const chromium = await loadChromium()
  let lastError
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel, chromiumSandbox: true }) } catch (e) { lastError = e }
  }
  fail(`Could not start Chrome or Edge: ${String(lastError?.message || lastError).split('\n')[0]}\nInstall Google Chrome, then run this again.`, 3)
}
