// Shared helpers for the clone-website scripts. Node 18+, no dependencies.
import { existsSync, readFileSync, statSync } from 'node:fs'
import http, { createServer } from 'node:http'
import https from 'node:https'
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { createRequire } from 'node:module'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const VERSION = '0.7.0'

export const sleep = ms => new Promise(r => setTimeout(r, ms))

/** A path said as briefly as it can be: from the folder the command runs in, forward slashes. */
export function short (path) {
  const rel = relative(process.cwd(), String(path))
  return (rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : String(path)).replace(/\\/g, '/')
}

/**
 * Text settings a section takes from the page around it (shoot.mjs records
 * them as `inherits`). A section comes back as its own root, so what the page
 * set on <html> or <body> has to be given to it again. Returns one CSS rule, or ''.
 */
const INHERITED_TEXT = [
  ['fontVariantNumeric', 'font-variant-numeric', ['normal']],
  ['fontFeatureSettings', 'font-feature-settings', ['normal']],
  ['fontVariationSettings', 'font-variation-settings', ['normal']],
  ['fontKerning', 'font-kerning', ['auto']],
  ['fontOpticalSizing', 'font-optical-sizing', ['auto']],
  ['textRendering', 'text-rendering', ['auto']],
  ['webkitFontSmoothing', '-webkit-font-smoothing', ['auto']],
  ['letterSpacing', 'letter-spacing', ['normal', '0px']],
  ['wordSpacing', 'word-spacing', ['normal', '0px']]
]
export function inheritedText (inherits) {
  return INHERITED_TEXT.filter(([key, , plain]) => inherits?.[key] && !plain.includes(inherits[key])).map(([key, name]) => [name, inherits[key]])
}
export function inheritedTextRule (selector, inherits) {
  const set = inheritedText(inherits)
  return set.length ? `${selector}{${set.map(([name, value]) => `${name}:${value}`).join(';')}}` : ''
}

/** `--flag value`, `--flag=value` and bare `--flag` (true); everything else is positional. */
// The language the measuring browser asks pages for. The API reads a page as an
// English-speaking visitor would get it, so the measurement does the same: a
// site that picks a language from the visitor's browser then shows this machine
// what was captured, not a translation of it. --locale changes it.
// The same goes for the color scheme. A dark capture (--theme dark) was read
// by a browser that says it prefers dark, so the live page and the build are
// measured by one that says the same; any other capture is measured in light.
export function pageLocale (flags) {
  const locale = typeof flags.locale === 'string' && flags.locale ? flags.locale : 'en-US'
  return { locale, colorScheme: flags.theme === 'dark' ? 'dark' : 'light', extraHTTPHeaders: { 'Accept-Language': `${locale},${locale.split('-')[0]};q=0.9` } }
}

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
 * slash it is taken from the site root ("clone/" -> "/clone/"): Git Bash on
 * Windows rewrites an argument that starts with a slash into a Windows path,
 * and that path would be written into the code. "./assets/" stays relative.
 */
export function publicBase (raw) {
  let base = String(raw).replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(base)) {
    fail(`--base arrived as "${base}": the shell turned a path starting with "/" into a Windows path.\nWrite it without the leading slash (--base clone/). A base that does not start with "./" is taken from the site root.`)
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
 * `base` the public path the files are served from ("/clone/", "./assets/").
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
  // Forward slashes and no trailing one: a path that ends in \" closes no quote in Git Bash.
  const dir = decodeURIComponent(here.pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, '')
  // "cd, then install": with --prefix npm would add the folder it is run from as a dependency.
  fail(`The screenshot scripts need playwright-core (it drives the Chrome already on this machine, nothing else is fetched).\nAdd it once:\n\n  cd "${dir}" && npm install\n`, 3)
}

/**
 * The Chrome that is installed on the machine, sandbox on. Edge is the
 * stand-in on a Windows machine without Chrome, and Playwright's own Chromium
 * where a container has that and nothing else.
 *
 * Scrollbars take no room: a page that forces one (overflow-y: scroll on the
 * root) is otherwise laid out 15 px narrower than a build that does not, and
 * every section of it reads as shifted.
 */
export async function launchBrowser () {
  const chromium = await loadChromium()
  let lastError
  for (const channel of ['chrome', 'msedge', 'chromium']) {
    try { return await chromium.launch({ channel, chromiumSandbox: true, args: ['--hide-scrollbars'] }) } catch (e) { if (!lastError || !/not found|doesn't exist/i.test(String(e?.message))) lastError = e }
  }
  // A cloud container runs commands as root, and Chrome keeps its sandbox only for an ordinary user.
  if (process.platform === 'linux' && process.getuid?.() === 0) {
    fail(`Chrome does not start as root. Run this command as an ordinary user, in a folder that user owns:

  useradd -m clone; cp -r <skill folder> <capture folder> <site folder> /home/clone/; chown -R clone /home/clone
  su clone -c "cd ~ && node <the same command, with the paths under /home/clone>"

If that does not start it either, this machine cannot take the pictures. The build still works without them (assemble.mjs --no-tune): hand it over with the MiroMiro preview link and say that the match was not measured.
(${String(lastError?.message || lastError).split('\n')[0]})`, 3)
  }
  fail(`Could not start Chrome or Edge: ${String(lastError?.message || lastError).split('\n')[0]}\nInstall Google Chrome, then run this again.`, 3)
}

// A section's stylesheet, with every rule limited to that section's wrapper.
// Two sections of one page can use the same class name for different things
// (generated names such as .mm-div-3 start again in each section), so loaded
// together one would restyle the other. :where() adds no weight to a selector:
// a plain rule in css/fixes.css still wins by coming later.
export function scopeCss (css, scope) {
  const pre = `:where(${scope})`
  const opens = (t, k) => t[k] === '"' || t[k] === "'" || (t[k] === '/' && t[k + 1] === '*')
  const skip = (t, k) => { // past the string or comment that starts at k
    if (t[k] === '/') { const e = t.indexOf('*/', k + 2); return e < 0 ? t.length : e + 2 }
    const quote = t[k]
    k++
    while (k < t.length && t[k] !== quote) k += t[k] === '\\' ? 2 : 1
    return k + 1
  }
  const close = (t, open) => { // the brace that closes the one at `open`
    let depth = 0
    for (let k = open; k < t.length;) {
      if (opens(t, k)) { k = skip(t, k); continue }
      if (t[k] === '{') depth++
      else if (t[k] === '}' && --depth === 0) return k
      k++
    }
    return t.length
  }
  const scoped = (selectors) => {
    const parts = []
    let depth = 0
    let start = 0
    for (let k = 0; k < selectors.length;) {
      if (opens(selectors, k)) { k = skip(selectors, k); continue }
      if (selectors[k] === '(' || selectors[k] === '[') depth++
      else if (selectors[k] === ')' || selectors[k] === ']') depth--
      else if (selectors[k] === ',' && !depth) { parts.push(selectors.slice(start, k)); start = k + 1 }
      k++
    }
    parts.push(selectors.slice(start))
    return parts.map(p => p.trim()).filter(Boolean)
      .map(p => /^(:root|html|body)(?![\w-])/.test(p) ? p.replace(/^(:root|html|body)/, pre) : `${pre} ${p}`).join(', ')
  }
  const walk = (t) => {
    let out = ''
    for (let i = 0; i < t.length;) {
      let k = i
      while (k < t.length && t[k] !== '{' && t[k] !== ';' && t[k] !== '}') k = opens(t, k) ? skip(t, k) : k + 1
      if (k >= t.length) { out += t.slice(i); break }
      if (t[k] !== '{') { out += t.slice(i, k + 1); i = k + 1; continue }
      const end = close(t, k)
      const head = t.slice(i, k)
      const lead = /^\s*/.exec(head)[0]
      const prelude = head.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      const body = t.slice(k + 1, end)
      // Rules inside these still need the scope; @keyframes, @font-face and the rest are left as they are.
      if (/^@(media|supports|container|layer)\b/i.test(prelude)) out += `${lead}${prelude} {${walk(body)}}`
      else if (prelude.startsWith('@') || !prelude) out += t.slice(i, end + 1)
      else out += `${lead}${scoped(prelude)} {${body}}`
      i = end + 1
    }
    return out
  }
  return walk(css)
}

// A page that reserves room for its scrollbar (scrollbar-gutter: stable, or a
// scrollbar styled to a fixed width) is laid out 8 to 15 px narrower than the
// window here, and a build without that rule is not: every section then reads
// as shifted. In a visitor's browser both show a scrollbar and are the same
// width, so in the pictures neither page gives the scrollbar any room.
export async function noScrollbarRoom (context) {
  await context.addInitScript(() => {
    const add = () => {
      if (!document.documentElement || document.getElementById('mm-no-scrollbar-room')) return
      const style = document.createElement('style')
      style.id = 'mm-no-scrollbar-room'
      style.textContent = 'html,body{scrollbar-gutter:auto !important;scrollbar-width:none !important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none !important}'
      ;(document.head || document.documentElement).appendChild(style)
    }
    add()
    document.addEventListener('DOMContentLoaded', add)
  })
}

// A build given as a file is measured the way it will be served: over HTTP,
// from its own folder, on this machine only. Opened as file:// a page loses
// what a browser refuses there (CSS mask images, fonts and fetches from
// origin "null"), and a path that starts with / points at the disk's root.
const MIME = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', lottie: 'application/zip', txt: 'text/plain; charset=utf-8' }
export async function openTarget (arg) {
  if (/^https?:\/\//i.test(arg || '')) return { url: arg, shown: arg }
  if (!arg || !existsSync(arg)) fail(`Not a web address or an existing file: ${arg}`)
  const file = resolve(arg)
  const root = statSync(file).isDirectory() ? file : dirname(file)
  const server = createServer((req, res) => {
    let path
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { res.writeHead(400); res.end(); return }
    let on = resolve(root, '.' + path)
    // Nothing outside the build's folder is served.
    if (on !== root && !on.startsWith(root + sep)) { res.writeHead(403); res.end(); return }
    if (existsSync(on) && statSync(on).isDirectory()) on = join(on, 'index.html')
    if (!existsSync(on)) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'Content-Type': MIME[extname(on).slice(1).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    res.end(readFileSync(on))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  server.unref()
  const name = statSync(file).isDirectory() ? '' : basename(file)
  return { url: `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`, shown: short(file), close: () => server.close() }
}

// ── Downloads of files a captured page names ─────────────────────────────────
export const MAX_REMOTE_BYTES = 40 * 1024 * 1024
const MAX_REDIRECTS = 5

// Asset URLs come from the captured page, which is not trusted: this process
// must not be made to fetch loopback, private-network or metadata hosts. A
// name is checked where it resolves (validatedLookup, the address the socket
// then uses); an address written as a number never reaches that lookup, so it
// is checked from the URL. Every redirect is checked the same way.
export function publicAddress (address) {
  if (isIP(address) === 4) {
    const n = address.split('.').reduce((value, part) => value * 256 + Number(part), 0)
    const ranges = [[0, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12], [0xc0000000, 24], [0xc0000200, 24], [0xc0586300, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24], [0xe0000000, 4], [0xf0000000, 4]]
    return !ranges.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)))
  }
  if (isIP(address) !== 6) return false
  const value = address.toLowerCase().split('%')[0]
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return publicAddress(mapped[1])
  const hexMapped = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hexMapped) { const hi = parseInt(hexMapped[1], 16); const lo = parseInt(hexMapped[2], 16); return publicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`) }
  const secondHextet = Number.parseInt(value.split(':')[1] || '0', 16)
  const reserved2001 = value.startsWith('2001:') && Number.isFinite(secondHextet) && secondHextet <= 0x01ff
  // Only global-unicast IPv6 (2000::/3) is eligible. Reject special-use
  // blocks inside it as well as local, link-local, multicast and mapped forms.
  return (/^2[0-9a-f]{3}:/.test(value) || /^3[0-9a-f]{3}:/.test(value)) &&
    !reserved2001 && !/^2001:db8:/.test(value) && !/^2002:/.test(value) && !/^3fff:/.test(value)
}

function validatedLookup (hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {} }
  dnsLookup(hostname, { all: true, verbatim: true }).then(records => {
    if (!records.length || records.some(record => !publicAddress(record.address))) throw new Error(`Blocked non-public address for ${hostname}`)
    if (options?.all) callback(null, records)
    else callback(null, records[0].address, records[0].family)
  }).catch(callback)
}

export async function safeRequest (input, { timeoutMs = 30000, headers = {}, redirects = 0, originalScheme } = {}) {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) asset URLs are allowed')
  if (originalScheme === 'https:' && url.protocol !== 'https:') throw new Error('Refusing an HTTPS-to-HTTP redirect')
  // The URL parser has already turned 2130706433, 0x7f.1 and the like into dotted form.
  const literal = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(literal) && !publicAddress(literal)) throw new Error(`Blocked non-public address ${literal}`)
  const transport = url.protocol === 'https:' ? https : http
  const response = await new Promise((resolveResponse, reject) => {
    const req = transport.request(url, { method: 'GET', headers, lookup: validatedLookup }, resolveResponse)
    const timer = setTimeout(() => req.destroy(new Error(`Request timed out after ${timeoutMs} ms`)), timeoutMs)
    req.once('close', () => clearTimeout(timer))
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Request timed out after ${timeoutMs} ms`)))
    req.on('error', reject)
    req.end()
  })
  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
    response.resume()
    if (redirects >= MAX_REDIRECTS) throw new Error(`Too many redirects (maximum ${MAX_REDIRECTS})`)
    return safeRequest(new URL(response.headers.location, url).href, { timeoutMs, headers, redirects: redirects + 1, originalScheme: originalScheme || url.protocol })
  }
  return response
}

export async function readLimited (response, limit = MAX_REMOTE_BYTES) {
  const declared = Number(response.headers['content-length'] || 0)
  if (declared > limit) { response.destroy(); throw new Error(`over ${Math.floor(limit / 1024 / 1024)} MB`) }
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > limit) { response.destroy(); throw new Error(`over ${Math.floor(limit / 1024 / 1024)} MB`) }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}
