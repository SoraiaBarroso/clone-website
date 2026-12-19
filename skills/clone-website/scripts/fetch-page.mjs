#!/usr/bin/env node
// fetch-page.mjs - one page of a live site, written to disk through the MiroMiro API.
//
//   node fetch-page.mjs <url> [--framework html|tailwind|jsx|vue] [--out <dir>]
//                             [--theme dark] [--by-section] [--fresh] [--max-credits 200]
//                             [--skip design,fonts,shot,media,assets] [--tokens css|tailwind|dtcg|json] [--asset-base clone/]
//                             [--tokens css|tailwind|dtcg|json]
//   node fetch-page.mjs <site> --list     the site's pages, grouped by layout (0 credits)
//
// What lands in <dir> (default .miromiro/<host>[-<path>]):
//   page.json          the manifest: sections in page order, files, credits
//   sections/NN-*.{html,css,jsx,vue}   one file per section, exactly as returned
//   reference.html     the whole page assembled by MiroMiro, one self-contained file
//   design/DESIGN.md   colors, type, spacing and components as a design file
//   design/fonts.json  font families and files; design/fonts.css  the @font-face rules
//   design/tokens.json with --tokens: every design token, and the same as CSS
//                      variables (tokens.css), a Tailwind theme (tailwind-theme.txt)
//                      or W3C tokens (tokens.dtcg.json)
//   shots/live-api.webp  the live page, full height, 1440 px wide
//   assets/files/*     local copies of the images, videos and fonts the code uses
//   assets/assets.json { remote address: file name }
//   media/media.json   everything else the page carries: every image, SVG, video,
//                      audio file and Lottie animation, with the local file when
//                      one was saved
//   media/svg/*.svg    each icon and logo as its own file
//   media/lottie/*, media/video/*, media/audio/*, media/head/*   animation, video
//                      and audio files, the favicon and the social preview image
//
// The code never passes through the model: it goes from the API to these files.
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, resolve, relative } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { VERSION, fail, parseArgs, publicBase, readKey, readLimited, rewriteAssets, safeRequest, sleep, slugify } from './lib.mjs'
import { captureName, matchSections, mediaInCode, readPreview, readSectionList, splitPreview } from './preview.mjs'

const API = (process.env.MIROMIRO_API_URL || 'https://miromiro.app/api/v1').replace(/\/$/, '')
const KEYS_PAGE = 'https://miromiro.app/api/onboarding'
const CODE_CREDITS = 10
const EXT = { html: 'html', tailwind: 'html', jsx: 'jsx', vue: 'vue' }

const { flags, rest } = parseArgs(process.argv.slice(2), ['by-section', 'fresh', 'help', 'list'])
if (flags.help || !rest[0]) {
  fail('Usage: node fetch-page.mjs <url> [--framework html|tailwind|jsx|vue] [--out <dir>] [--theme dark]\n       [--by-section] [--fresh] [--max-credits 200] [--skip design,fonts,shot,media,assets] [--asset-base clone/]\n       node fetch-page.mjs <url> --from <pagePreviewUrl | page.html> [--sections <file.json>] [--out <dir>]     (no key: the page was captured with the MiroMiro tools)\n       node fetch-page.mjs <site> --list', flags.help ? 0 : 1)
}

let pageUrl
try { pageUrl = new URL(/^https?:\/\//i.test(rest[0]) ? rest[0] : `https://${rest[0]}`) } catch { fail(`Not a web address: ${rest[0]}`) }
const framework = String(flags.framework || 'html').toLowerCase()
if (!EXT[framework]) fail(`--framework must be html, tailwind, jsx or vue (got ${framework}). Elementor and Shopify files come one section at a time from /v1/code.`)
const theme = flags.theme === 'dark' ? 'dark' : undefined
const skip = new Set(String(flags.skip || '').split(',').map(s => s.trim()).filter(Boolean))
const maxCredits = flags['max-credits'] === undefined ? 200 : Number(flags['max-credits'])
if (!Number.isSafeInteger(maxCredits) || maxCredits < 0) fail('--max-credits must be a non-negative whole number.')
if (flags['by-section'] && maxCredits < CODE_CREDITS) fail(`--max-credits must be at least ${CODE_CREDITS} with --by-section. The first request that lists sections also extracts one section and can cost ${CODE_CREDITS} credits (a cache hit is free).`)
const tokenFormat = flags.tokens === undefined ? null : String(flags.tokens === true ? 'css' : flags.tokens).toLowerCase()
if (tokenFormat && !['css', 'tailwind', 'dtcg', 'json'].includes(tokenFormat)) fail(`--tokens must be css, tailwind, dtcg or json (got ${tokenFormat}).`)
const out = resolve(String(flags.out || join('.miromiro', captureName(pageUrl))))
// --from: the page was captured with the MiroMiro tools (the Claude plugin, an
// MCP connection). Their page preview holds every section, and needs no key.
const from = flags.from === undefined ? null : typeof flags.from === 'string' ? flags.from : fail('--from needs the pagePreviewUrl of a MiroMiro result.')
if (from && framework !== 'html') fail('A page preview holds html sections, so --from goes without --framework.')
if (from && (flags['by-section'] || flags.fresh || flags.tokens !== undefined)) fail('--by-section, --fresh and --tokens call the API with a key. With --from, get these from the MiroMiro tools instead.')

const KEY = from ? null : readKey()
if (!KEY && !from) {
  fail(`No MiroMiro API key found. Two ways to go on:\n- Set MIROMIRO_API_KEY in the environment (or in the project's .env file). A key is free, 300 credits a month, no card: ${KEYS_PAGE}\n- If the MiroMiro tools are connected here (the Claude plugin, or an MCP connection), no key is needed: call extract_page and pass its pagePreviewUrl:\n  node fetch-page.mjs ${pageUrl.href} --from <pagePreviewUrl> --sections <file.json>\n  (SKILL.md, "Without a key")`, 2)
}

let spent = 0
let remaining = null
const spentBy = {}
const notes = []

async function api (path, params, { timeout = 200000, retries = 1, raw = false } = {}) {
  const u = new URL(API + path)
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== false) u.searchParams.set(k, String(v))
  for (let attempt = 0; ; attempt++) {
    let res, body
    try {
      res = await fetch(u, {
        headers: { Authorization: `Bearer ${KEY}`, 'User-Agent': `clone-website-skill/${VERSION} (+fetch-page.mjs)` },
        signal: AbortSignal.timeout(timeout)
      })
      const text = await res.text()
      if (raw && res.ok) return { ok: true, status: res.status, text }
      try { body = JSON.parse(text) } catch { body = { message: text.slice(0, 300) } }
    } catch (e) {
      if (attempt < retries) { await sleep(2000); continue }
      return { ok: false, status: 0, code: 'network', message: String(e?.message || e) }
    }
    if (res.ok) {
      if (body?.usage) {
        spent += Number(body.usage.creditsSpent || 0)
        spentBy[path] = (spentBy[path] || 0) + Number(body.usage.creditsSpent || 0)
        if (body.usage.remaining !== undefined && body.usage.remaining !== null) remaining = body.usage.remaining
      }
      return { ok: true, status: res.status, body }
    }
    const code = body?.data?.code || ''
    const again = res.status === 500 || res.status === 504 || (res.status === 429 && code === 'rate_limited')
    if (again && attempt < retries) { await sleep(res.status === 429 ? 20000 : 3000); continue }
    return { ok: false, status: res.status, code, message: body?.message || body?.statusMessage || `HTTP ${res.status}` }
  }
}

// full: the code goes to files, not into the model's context, so each section
// is asked for whole (up to 1,500 elements) and not cut at the default 400.
const base = { url: pageUrl.href, framework, theme, full: true }
// --fresh: read the live page again instead of the copy the API keeps for 24
// hours (the site was just redeployed). Charged in full, and only the
// section-by-section route takes it.
const fresh = flags.fresh ? true : undefined
if (fresh && !flags['by-section']) fail('--fresh re-reads each section from the live page at full price, so it goes with --by-section (and --max-credits).')

// --list: which pages a site has, before anything is spent on it.
if (flags.list) {
  const r = await api('/site/pages', { url: pageUrl.href }, { timeout: 60000 })
  if (!r.ok) fail(`Could not list the pages (${r.status} ${r.code || ''}): ${r.message}`, 5)
  const b = r.body
  console.log([
    b.summary,
    '',
    'One page per layout:',
    ...(b.suggested || []).map(u => `  ${u}`),
    ...(b.templates?.length ? ['', 'Pages that share a layout (one example is enough):', ...b.templates.map(t => `  ${String(t.pattern).padEnd(28)} x${t.count}   e.g. ${t.examples?.[0] || ''}`)] : []),
    '',
    `Listing is free. Capturing a page: ${b.creditsPerPage} credits with whole-page access, or ${CODE_CREDITS} per section with --by-section.`
  ].join('\n'))
  process.exit(0)
}

// ── 1. The page: every section as code ──────────────────────────────────────
async function wholePage () {
  let last
  for (let round = 0; round < 8; round++) {
    const r = await api('/site/page', base)
    if (!r.ok) return r
    last = r.body
    // Only pending sections are finished by calling again. Sections past the
    // page's limit (skipped), failed ones and cut ones stay as they are.
    if (!last.pending?.length) break
    console.error(`  ${last.sectionCount} sections so far, ${last.pending.length} to go...`)
  }
  if (last?.pending?.length) {
    console.error(`  retry limit reached with ${last.pending.length} sections still pending.`)
  }
  return { ok: true, body: last }
}

async function sectionBySection () {
  const first = await api('/code', { ...base, fresh })
  if (!first.ok) return first
  // Every section the page lists: --max-credits is what bounds this route.
  const list = [...(first.body.sections || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
  const sections = []
  const skipped = []
  const failed = []
  let pagePreviewUrl = first.body.pagePreviewUrl
  const todo = []
  for (const s of list) {
    if (s.selector === first.body.selector) sections.push({ ...first.body, order: Number.isSafeInteger(s.order) && s.order > 0 ? s.order : 1, label: s.label })
    else todo.push(s)
  }
  if (!sections.length) sections.push({ ...first.body, order: 1, label: 'Hero' })
  let planned = spent
  const run = async () => {
    for (;;) {
      const s = todo.shift()
      if (!s) return
      if (planned + CODE_CREDITS > maxCredits) { skipped.push({ selector: s.selector, label: s.label }); continue }
      planned += CODE_CREDITS
      const r = await api('/code', { ...base, selector: s.selector, fresh })
      if (!r.ok) {
        planned -= CODE_CREDITS
        failed.push({ selector: s.selector, label: s.label, error: r.message })
        if (r.code === 'quota_exceeded') { skipped.push(...todo.splice(0).map(t => ({ selector: t.selector, label: t.label }))); return }
        continue
      }
      if (!r.body.usage?.creditsSpent) planned -= CODE_CREDITS
      sections.push({ ...r.body, order: s.order, label: s.label })
      if (r.body.pagePreviewUrl) pagePreviewUrl = r.body.pagePreviewUrl
      console.error(`  section ${sections.length}/${list.length}: ${String(s.label).slice(0, 50)}`)
    }
  }
  await Promise.all([run(), run()])
  sections.sort((a, b) => a.order - b.order)
  return { ok: true, body: { url: first.body.url, framework, sections, sectionCount: sections.length, pagePreviewUrl, skipped: skipped.length ? skipped : undefined, failed: failed.length ? failed : undefined } }
}

// The page out of its preview. Where each section sits on the live page comes
// from the preview itself when it says so, or from the list the agent saved.
let previewHtml = null
let previewFonts = ''
async function fromPreview () {
  try {
    const { html, url } = await readPreview(from)
    const read = splitPreview(html)
    const bare = h => h.replace(/^www\./, '').toLowerCase()
    if (bare(read.host) !== bare(pageUrl.hostname)) fail(`This preview is of ${read.host}, not of ${pageUrl.hostname}.`, 5)
    previewHtml = html
    previewFonts = read.fontCss
    const list = typeof flags.sections === 'string' ? readSectionList(flags.sections) : null
    const missing = list ? matchSections(read.sections, list.rows) : []
    const blind = read.sections.filter(s => !s.selector)
    if (blind.length) notes.push(`${blind.length === read.sections.length ? 'the sections have' : `sections ${blind.map(s => s.order).join(', ')} have`} no selector, so they cannot be found on the live page. Save the \`sections\` list of the tool's result (selector and label, in page order) as a JSON file and run this again with --sections <file>, or measure against MiroMiro's copy (measure.mjs live <cap> --reference).`)
    const skipped = [...(list?.skipped || []), ...missing]
    return { ok: true, body: { url: pageUrl.href, framework, sections: read.sections, sectionCount: read.sections.length, pagePreviewUrl: url, pending: list?.pending?.length ? list.pending : undefined, skipped: skipped.length ? skipped : undefined, failed: list?.failed?.length ? list.failed : undefined } }
  } catch (e) { fail(`Could not read the preview: ${String(e?.message || e)}`, 5) }
}

console.error(from ? `Reading ${pageUrl.href} from its MiroMiro preview...` : `Capturing ${pageUrl.href} as ${framework}...`)
let mode = from ? 'preview' : 'page'
let page = from ? await fromPreview() : flags['by-section'] ? null : await wholePage()
if (page && !page.ok && page.code === 'site_requires_plan' && !flags['by-section']) {
  fail([
    'This key does not include whole-page extraction (it is part of the paid plans and credit packs).',
    `The same page can be captured one section at a time instead, at ${CODE_CREDITS} credits per section`,
    '(a page has 6 to 12 sections on average, and a free key has 300 credits a month).',
    '',
    'To go ahead, run the same command with --by-section, and optionally --max-credits <n>',
    '(default 200) to cap what it may spend. Nothing was charged for this attempt.'
  ].join('\n'), 4)
}
if (!page) { mode = 'sections'; page = await sectionBySection() }
if (!page.ok) {
  const hints = {
    invalid_api_key: `The key was refused. Check MIROMIRO_API_KEY, or create a key at ${KEYS_PAGE}`,
    quota_exceeded: 'The key is out of credits for this call. Nothing was charged.',
    target_blocked: 'This site refuses automated browsers, so it cannot be captured.',
    unprocessable_content: 'The address does not show a page with content (a file, a data feed, or an empty app shell).'
  }
  fail(`Capture failed (${page.status} ${page.code || ''}): ${page.message}${hints[page.code] ? '\n' + hints[page.code] : ''}`, 5)
}
const result = page.body
if (!result.sections?.length) fail('The page came back with no sections. Nothing to build from.', 5)

// A whole-page call stops at 14 sections. The rest (often the footer) come one
// by one, while the credit cap allows.
if (mode === 'page' && result.skipped?.length) {
  const left = []
  for (const s of result.skipped) {
    if (spent + CODE_CREDITS > maxCredits) { left.push(s); continue }
    const r = await api('/code', { ...base, selector: s.selector })
    if (r.ok) result.sections.push({ ...r.body, order: s.order, label: s.label, selector: s.selector })
    else { left.push(s); notes.push(`section "${String(s.label).slice(0, 40)}" not captured: ${r.message}`) }
  }
  result.skipped = left.length ? left : undefined
}

// A section that came back as an empty shell: the page drew it with a script
// after it was read (a lazy block, a widget). One more read by itself, then it
// is named, so nobody tries to fix a build that has nothing to show.
const isEmpty = s => {
  const code = String(s.code || '')
  return !/<(img|svg|video|canvas|picture|iframe|input|button)\b/i.test(code) && code.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim().length === 0
}
const emptySections = []
for (const [i, s] of result.sections.entries()) {
  if (!isEmpty(s)) continue
  let again = null
  if (!from && s.selector && spent + CODE_CREDITS <= maxCredits) again = await api('/code', { ...base, selector: s.selector, fresh: true })
  if (again?.ok && !isEmpty(again.body)) { result.sections[i] = { ...again.body, order: s.order, label: s.label, selector: s.selector }; continue }
  emptySections.push(i + 1)
  notes.push(`section ${String(i + 1).padStart(2, '0')} "${String(s.label || '').slice(0, 40)}" came back empty: the live page draws it with a script after loading, so there is no code to place. Rebuild it by hand from the live page, or leave it out, and say so in the hand-over.`)
}

// ── 2. Design file, fonts, images + a full-height picture of the live page ──
// Media (--skip media leaves it out): the page's SVGs, videos and Lottie
// animations and audio files, 1 + 1 + 3 + 1 credits. The image list rides on
// the screenshot call. --tokens adds every design token (10 credits).
const wantMedia = !skip.has('media')
const wantShot = !from && !skip.has('shot')
// From a preview: the media the code itself names. The rest (design file, audio)
// comes from the MiroMiro tools, saved by the agent.
const inCode = from && wantMedia ? mediaInCode(result.sections) : null
const has = list => (list ? { ok: true, body: list } : null)
const extras = from ? [null, null, has(inCode && { images: inCode.images }), has(inCode && { svgs: inCode.svgs }), has(inCode && { videos: inCode.videos }), has(inCode && { lotties: inCode.lotties }), null, null] : await Promise.all([
  skip.has('design') ? null : api('/design-md', { url: pageUrl.href, theme }, { timeout: 90000 }),
  skip.has('fonts') ? null : api('/fonts', { url: pageUrl.href }, { timeout: 60000 }),
  wantShot || wantMedia ? api('/images', { url: pageUrl.href, ...(wantShot ? { render: 'true', screenshot: 'full' } : {}) }, { timeout: 90000 }) : null,
  wantMedia ? api('/svg', { url: pageUrl.href }, { timeout: 60000 }) : null,
  wantMedia ? api('/videos', { url: pageUrl.href }, { timeout: 60000 }) : null,
  wantMedia ? api('/lottie', { url: pageUrl.href }, { timeout: 60000 }) : null,
  wantMedia ? api('/audio', { url: pageUrl.href }, { timeout: 60000 }) : null,
  tokenFormat ? api('/extract', { url: pageUrl.href, theme, merge: 'true' }, { timeout: 90000 }) : null
])
const [design, fonts, images, svgs, videos, lotties, audio, tokens] = extras
// The same tokens in the shape the project wants. The read is kept for a day,
// so this second call is not charged again.
const tokensText = tokens?.ok && tokenFormat !== 'json' ? await api('/extract', { url: pageUrl.href, theme, merge: 'true', format: tokenFormat }, { timeout: 90000, raw: true }) : null
for (const [name, r] of [['DESIGN.md', design], ['fonts', fonts], ['images and screenshot', images], ['SVGs', svgs], ['videos', videos], ['Lottie animations', lotties], ['audio', audio], ['design tokens', tokens]]) {
  if (r && !r.ok) notes.push(`${name} not captured: ${r.message}`)
}

// ── 3. Write everything ──────────────────────────────────────────────────────
await mkdir(join(out, 'sections'), { recursive: true })
await mkdir(join(out, 'design'), { recursive: true })
await mkdir(join(out, 'shots'), { recursive: true })
await mkdir(join(out, 'assets', 'files'), { recursive: true })

function sectionSlug (s) {
  const sel = String(s.selector || '')
  const id = /^#([\w-]+)$/.exec(sel)
  const tag = /^(header|footer|nav)\b/.exec(sel)
  return (id && slugify(id[1], 24)) || (tag && tag[1]) || slugify(String(s.label || '').split(/\s+/).slice(0, 5).join(' '), 32) || 'section'
}

// Remote files the code points at: src / poster / srcset attributes and CSS url().
function assetUrls (text) {
  const found = new Set()
  const add = raw => {
    const u = raw.replace(/&amp;/g, '&').trim()
    if (/^https?:\/\//i.test(u)) found.add(u)
  }
  for (const m of text.matchAll(/\b(?:src|poster|data-src)\s*=\s*\{?["']([^"']+)["']/g)) add(m[1])
  for (const m of text.matchAll(/\bsrc[sS]et\s*=\s*\{?["']([^"']+)["']/g)) for (const part of m[1].split(/,\s+/)) add(part.trim().split(/\s+/)[0])
  for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) add(m[1])
  return found
}

// A stylesheet link that sits inside a section keeps the address the page gave
// it. One that starts at the site's root ("/_astro/x.css") points nowhere in a
// build, so it gets the site's address in front.
const siteRoot = new URL(result.url || pageUrl.href).origin
for (const s of result.sections) {
  if (!s.code || !s.code.includes('<link')) continue
  s.code = s.code.replace(/<link\b[^>]*>/gi, tag => tag.replace(/(\bhref\s*=\s*\{?["'])(\/(?!\/)[^"']*)/i, (m, pre, path) => pre + siteRoot + path))
}

// The same for a picture a style names from the site's root
// (mask-image: url(/icons/x.svg)): in a build it would be looked up on the
// build's own address and never found.
const rootUrl = text => text.replace(/url\(\s*(["']|&quot;|&#39;)?(\/(?!\/)[^"')&\s]+)/g, (m, q, path) => `url(${q || ''}${siteRoot}${path}`)
for (const s of result.sections) {
  if (s.css && s.css.includes('url(')) s.css = rootUrl(s.css)
  if (s.code && s.code.includes('url(')) s.code = rootUrl(s.code)
}

const wanted = new Set()
for (const s of result.sections) for (const u of assetUrls(`${s.code || ''}\n${s.css || ''}`)) wanted.add(u)

const assetMap = {}

// The whole page as MiroMiro assembled it: one file that opens by itself.
// It also holds the page's @font-face rules with the font files inside them,
// whichever format was asked for: those become real files plus design/fonts.css.
let reference = null
let fontsCss = ''
const fontFiles = new Map()
if (result.pagePreviewUrl || previewHtml) {
  try {
    let html = previewHtml
    if (!html) {
      const res = await fetch(`${result.pagePreviewUrl}?download=1`, { signal: AbortSignal.timeout(60000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      html = await res.text()
    }
    await writeFile(join(out, 'reference.html'), html)
    reference = 'reference.html'
    if (!skip.has('assets')) {
      const seen = new Set()
      let n = 0
      for (const m of html.matchAll(/@font-face\s*\{[^}]*\}/g)) {
        let rule = m[0]
        if (seen.has(rule)) continue
        seen.add(rule)
        const family = slugify((/font-family:\s*["']?([^;"']+)/.exec(rule) || [])[1] || 'font', 28) || 'font'
        const weight = slugify((/font-weight:\s*([^;]+)/.exec(rule) || [])[1] || '', 9)
        const italic = /font-style:\s*italic/.test(rule) ? '-italic' : ''
        for (const d of [...rule.matchAll(/url\(\s*["']?data:([^;,]+);base64,([A-Za-z0-9+/=]+)["']?\s*\)/g)]) {
          const ext = (d[1].split('/')[1] || 'woff2').replace(/[^a-z0-9]/gi, '').replace(/^font/, '') || 'woff2'
          const fontBytes = Buffer.from(d[2], 'base64')
          const fontDigest = `assets/files|${createHash('sha1').update(fontBytes).digest('hex')}`
          // One file per font: a variable font is declared once per weight with the same bytes.
          const name = fontFiles.get(fontDigest) || `${family}${weight ? '-' + weight : ''}${italic}-${++n}.${ext}`
          if (!fontFiles.has(fontDigest)) { fontFiles.set(fontDigest, name); await writeFile(join(out, 'assets', 'files', name), fontBytes) }
          assetMap[`mm-font:${name}`] = name
          rule = rule.replace(d[0], `url("mm-font:${name}")`)
        }
        for (const u of assetUrls(rule)) wanted.add(u)
        fontsCss += rule.replace(/\s+/g, ' ') + '\n'
      }
    }
  } catch (e) { notes.push(`reference.html not saved: ${String(e?.message || e)}`) }
}
// A preview keeps the page's font rules in one place, apart from its sections.
// They go back into the first section's stylesheet, where an API capture has
// them too: every build loads that file.
if (from) result.sections[0].css = `${fontsCss || previewFonts}\n${result.sections[0].css || ''}`
// One remote file to disk. `folder` is relative to the capture; the name comes
// from the address, and a second file of the same name gets a short hash.
const MEDIA_TYPES = /^(image|font|video|audio)\/|^application\/(font|vnd\.ms-fontobject|x-font|octet-stream)/i
const takenNames = new Map()
const savedBytes = new Map()
async function download (url, folder, accept = MEDIA_TYPES) {
  const res = await safeRequest(url, { timeoutMs: 30000, headers: { 'User-Agent': `Mozilla/5.0 (compatible; clone-website-skill/${VERSION})` } })
  if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); throw new Error(`HTTP ${res.statusCode}`) }
  const type = res.headers['content-type'] || ''
  if (!accept.test(type)) { res.resume(); throw new Error(`not a media file (${type || 'no type'})`) }
  const bytes = await readLimited(res)
  const raw = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file')
  const dot = raw.lastIndexOf('.')
  const ext = (dot > 0 ? raw.slice(dot + 1) : (type.split('/')[1] || 'bin').split(/[;+]/)[0]).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'bin'
  const stem = slugify(dot > 0 ? raw.slice(0, dot) : raw, 40) || 'file'
  // The same bytes under a second address (a font served from two paths): one file, two entries in the map.
  const digest = `${folder}|${createHash('sha1').update(bytes).digest('hex')}`
  if (savedBytes.has(digest)) return savedBytes.get(digest)
  if (!takenNames.has(folder)) takenNames.set(folder, new Set())
  const taken = takenNames.get(folder)
  let name = `${stem}.${ext}`
  if (taken.has(name)) name = `${stem}-${createHash('sha1').update(url).digest('hex').slice(0, 6)}.${ext}`
  taken.add(name)
  await mkdir(join(out, folder), { recursive: true })
  await writeFile(join(out, folder, name), bytes)
  savedBytes.set(digest, name)
  return name
}
// Several at a time; `each` never throws.
async function pool (items, each, size = 6) {
  const queue = [...items]
  await Promise.all(Array.from({ length: size }, async () => { for (let item; (item = queue.shift()) !== undefined;) await each(item) }))
}

const assetFailed = []
if (!skip.has('assets') && wanted.size) {
  await pool(wanted, async url => {
    try { assetMap[url] = await download(url, 'assets/files') } catch (e) { assetFailed.push({ url, error: String(e?.message || e) }) }
  })
}
await writeFile(join(out, 'assets', 'assets.json'), JSON.stringify(assetMap, null, 2))

// ── Media: what the page carries besides the code ───────────────────────────
// The section code already holds its images and inline icons. This is the
// same material as separate files, for when a section becomes real components:
// each SVG by itself, the animation files a script was playing, the videos,
// and what goes in the page head.
const media = { images: [], svgs: [], videos: [], lotties: [], audio: [] }
const mediaFailed = []
if (wantMedia) {
  const noteFail = (url, e) => mediaFailed.push({ url, error: String(e?.message || e) })
  if (images?.ok) {
    media.images = (images.body.images || []).map(i => ({ ...i, ...(assetMap[i.url] ? { file: `assets/files/${assetMap[i.url]}` } : {}) }))
    // Favicon and social preview image: never inside a section, wanted in every build.
    await pool(media.images.filter(i => !i.file && (i.source === 'favicon' || i.source === 'og')).slice(0, 8), async i => {
      try { i.file = `media/head/${await download(i.url, 'media/head', /^image\//i)}` } catch (e) { noteFail(i.url, e) }
    })
  }
  if (svgs?.ok) {
    const seen = new Set()
    let n = 0
    const fileSvgs = []
    for (const s of (svgs.body.svgs || []).slice(0, 300)) {
      if (s.type === 'file' && s.url) { fileSvgs.push(s); continue }
      const code = String(s.code || '').trim()
      if (!code.startsWith('<svg')) continue
      const hash = createHash('sha1').update(code).digest('hex')
      if (seen.has(hash)) continue
      seen.add(hash)
      // A name from what the page calls it: its label, its title, or an icon class.
      const label = (/\baria-label="([^"]+)"/.exec(code) || /<title[^>]*>([^<]+)<\/title>/.exec(code) || [])[1]
      const icon = (/\bclass="[^"]*?\b(?:lucide|tabler|heroicons?|icon|fa|ph|ri)-([a-z0-9-]{2,})/i.exec(code) || [])[1]
      const name = `${String(++n).padStart(2, '0')}-${slugify(label || icon || 'svg', 32) || 'svg'}.svg`
      await mkdir(join(out, 'media', 'svg'), { recursive: true })
      // xmlns makes the file open by itself; inline in HTML it was not needed.
      await writeFile(join(out, 'media', 'svg', name), /^<svg\b[^>]*\sxmlns=/.test(code) ? code : code.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"'))
      media.svgs.push({ file: `media/svg/${name}`, from: 'inline', viewBox: (/\bviewBox="([^"]+)"/.exec(code) || [])[1], bytes: code.length })
    }
    await pool(fileSvgs.slice(0, 100), async s => {
      const entry = { from: 'file', url: s.url }
      media.svgs.push(entry)
      if (assetMap[s.url]) { entry.file = `assets/files/${assetMap[s.url]}`; return }
      try { entry.file = `media/svg/${await download(s.url, 'media/svg', /^image\/svg/i)}` } catch (e) { noteFail(s.url, e) }
    })
  }
  if (lotties?.ok) {
    media.lotties = (lotties.body.lotties || []).slice(0, 30).map(l => ({ ...l }))
    await pool(media.lotties, async l => {
      try { l.file = `media/lottie/${await download(l.url, 'media/lottie', /json|zip|octet-stream|lottie|text\/plain/i)}` } catch (e) { noteFail(l.url, e) }
    })
  }
  if (videos?.ok) {
    media.videos = (videos.body.videos || []).slice(0, 40).map(v => ({ ...v, ...(assetMap[v.url] ? { file: `assets/files/${assetMap[v.url]}` } : {}) }))
    // Files only. A player embed (YouTube, Vimeo, Wistia) stays an address: embed it.
    await pool(media.videos.filter(v => !v.file && ['video', 'source', 'file'].includes(v.source)).slice(0, 6), async v => {
      try { v.file = `media/video/${await download(v.url, 'media/video', /^video\//i)}` } catch (e) { noteFail(v.url, e) }
    }, 2)
    await pool(media.videos.filter(v => v.poster && !assetMap[v.poster]).slice(0, 12), async v => {
      try { v.posterFile = `media/video/${await download(v.poster, 'media/video', /^image\//i)}` } catch (e) { noteFail(v.poster, e) }
    })
  }
  if (audio?.ok) {
    media.audio = (audio.body.audio || []).slice(0, 30).map(a => ({ ...a, ...(assetMap[a.url] ? { file: `assets/files/${assetMap[a.url]}` } : {}) }))
    await pool(media.audio.filter(a => !a.file).slice(0, 6), async a => {
      try { a.file = `media/audio/${await download(a.url, 'media/audio', /^audio\/|octet-stream|video\/(mp4|ogg|webm)/i)}` } catch (e) { noteFail(a.url, e) }
    }, 2)
  }
  await mkdir(join(out, 'media'), { recursive: true })
  await writeFile(join(out, 'media', 'media.json'), JSON.stringify({ ...media, failed: mediaFailed.length ? mediaFailed : undefined }, null, 2))
}

const assetBase = typeof flags['asset-base'] === 'string' ? publicBase(flags['asset-base']) : null
const localize = text => (assetBase && text ? rewriteAssets(text, assetMap, assetBase).text : text)

const manifestSections = []
const used = new Set()
for (const [i, s] of result.sections.entries()) {
  const n = String(i + 1).padStart(2, '0')
  let slug = sectionSlug(s)
  if (used.has(slug)) slug = `${slug}-${i + 1}`
  used.add(slug)
  const files = { code: `sections/${n}-${slug}.${EXT[framework]}` }
  await writeFile(join(out, files.code), localize(s.code || ''))
  if (s.css) {
    files.css = `sections/${n}-${slug}.css`
    await writeFile(join(out, files.css), localize(s.css))
  }
  manifestSections.push({
    order: Number.isSafeInteger(s.order) && s.order > 0 ? s.order : i + 1,
    label: String(s.label || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    slug,
    selector: s.selector,
    files,
    bytes: { code: (s.code || '').length, css: (s.css || '').length },
    // Over the API's 1,500 elements a section even when asked for whole: its end is missing.
    truncated: s.truncated || s.summary?.truncated ? true : undefined,
    previewUrl: s.previewUrl,
    downloadUrl: s.downloadUrl
  })
}

const designFiles = {}
if (fontsCss) {
  await writeFile(join(out, 'design', 'fonts.css'), localize(fontsCss))
  designFiles.fontsCss = 'design/fonts.css'
}
if (tokens?.ok) {
  const { usage, ...tokenBody } = tokens.body
  await writeFile(join(out, 'design', 'tokens.json'), JSON.stringify(tokenBody, null, 2))
  designFiles.tokens = 'design/tokens.json'
  const named = { css: 'tokens.css', tailwind: 'tailwind-theme.txt', dtcg: 'tokens.dtcg.json' }[tokenFormat]
  if (named && tokensText?.ok && tokensText.text.trim()) { await writeFile(join(out, 'design', named), tokensText.text); designFiles.tokensAs = `design/${named}` } else if (named) notes.push(`design tokens as ${tokenFormat} not captured${tokensText?.message ? `: ${tokensText.message}` : ''}; design/tokens.json has them`)
}
if (design?.ok && design.body.designMd) { await writeFile(join(out, 'design', 'DESIGN.md'), design.body.designMd); designFiles.designMd = 'design/DESIGN.md' }
if (fonts?.ok) { await writeFile(join(out, 'design', 'fonts.json'), JSON.stringify({ families: fonts.body.families, fonts: fonts.body.fonts, googleFontsLinks: fonts.body.googleFontsLinks }, null, 2)); designFiles.fonts = 'design/fonts.json' }
let apiShot = null
if (images?.ok) {
  if (images.body.screenshot) {
    try {
      const res = await safeRequest(images.body.screenshot, { timeoutMs: 60000 })
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); throw new Error(`HTTP ${res.statusCode}`) }
      const ext = ((res.headers['content-type'] || 'image/webp').split('/')[1] || 'webp').split(';')[0]
      apiShot = `shots/live-api.${ext}`
      await writeFile(join(out, apiShot), await readLimited(res))
    } catch (e) { notes.push(`screenshot not saved: ${String(e?.message || e)}`) }
  }
}

if (result.skipped?.length) notes.push(`${result.skipped.length} sections were left out: see page.json "skipped". ${from ? 'Extract them with the MiroMiro tools (extract_code with their selector): the same preview link then holds them too, so run this again.' : `The credit cap of ${maxCredits} was reached: run again with a higher --max-credits.`}`)
if (result.pending?.length) notes.push(`capture is incomplete: ${result.pending.length} sections are still pending${from ? '' : ' after the retry limit'}. See page.json "pending" and ${from ? 'call extract_page again with the same url (it is not charged again), then run this again' : 'rerun the same capture to continue'} before treating the page as complete.`)
for (const s of manifestSections.filter(x => x.truncated)) notes.push(`section ${String(s.order).padStart(2, '0')} "${s.label.slice(0, 40)}" is over the API's 1,500 elements a section and came back cut: its last blocks are missing. Capture them by themselves (references/build.md, "A section is much shorter than live").`)
if (result.failed?.length) notes.push(`${result.failed.length} sections could not be extracted: see page.json "failed".`)
if (existsSync('.git') && !(existsSync('.gitignore') && readFileSync('.gitignore', 'utf8').includes('.miromiro'))) notes.push('this folder is a git repository: add .miromiro/ to .gitignore, it is working material.')
if (assetFailed.length) {
  // None at all: this machine has no way to the site's files (an app sandbox with a list of allowed addresses).
  const shut = assetFailed.length > 2 && assetFailed.length === wanted.size
  notes.push(`${assetFailed.length} asset files could not be fetched: see page.json "assets.failed".${shut ? ` That is all of them (${assetFailed[0].error}): this machine may not be allowed to open ${[...new Set(assetFailed.map(f => new URL(f.url).hostname))].slice(0, 4).join(', ')}. The code keeps the original addresses, so the pictures still show where the build is opened with normal internet access.` : ''}`)
}
if (mediaFailed.length) notes.push(`${mediaFailed.length} media files could not be fetched: see media/media.json "failed".`)

const manifest = {
  url: result.url || pageUrl.href,
  capturedAt: new Date().toISOString(),
  // partial: a part of the page is not in the capture. A file that would not
  // download is listed (assets.failed, media.failed) and does not make it so.
  status: result.pending?.length || result.skipped?.length || result.failed?.length || emptySections.length || manifestSections.some(s => s.truncated) ? 'partial' : 'complete',
  pending: result.pending,
  framework,
  theme: theme || 'light',
  mode,
  pagePreviewUrl: result.pagePreviewUrl || null,
  reference,
  sections: manifestSections,
  skipped: result.skipped,
  empty: emptySections.length ? emptySections : undefined,
  failed: result.failed,
  design: designFiles,
  shots: { api: apiShot },
  assets: { map: 'assets/assets.json', dir: 'assets/files', count: Object.keys(assetMap).length, base: assetBase, failed: assetFailed.length ? assetFailed : undefined },
  media: wantMedia ? { index: 'media/media.json', images: media.images.length, svgs: media.svgs.length, videos: media.videos.length, lotties: media.lotties.length, audio: media.audio.length } : undefined,
  credits: from ? undefined : { spent, remaining },
  notes
}
await writeFile(join(out, 'page.json'), JSON.stringify(manifest, null, 2))

// ── 4. What the agent reads ──────────────────────────────────────────────────
const rel = p => relative(process.cwd(), join(out, p)).replace(/\\/g, '/') || '.'
const kb = n => (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'
const nameWidth = Math.max(...manifestSections.map(s => s.files.code.split('/')[1].length))
const lines = [
  `Captured ${manifest.url}`,
  `  status: ${manifest.status}${result.pending?.length ? ` (${result.pending.length} sections pending)` : ''}`,
  `  ${manifestSections.length} sections as ${framework}  ->  ${rel('sections')}/`,
  ...manifestSections.map(s => `    ${s.files.code.split('/')[1].padEnd(nameWidth)}  ${kb(s.bytes.code + s.bytes.css).padStart(7)}  ${s.label.slice(0, 48)}`),
  reference ? `  whole page, one file     ->  ${rel('reference.html')}` : null,
  designFiles.designMd ? `  design file              ->  ${rel('design/DESIGN.md')}` : null,
  designFiles.tokens ? `  design tokens            ->  ${rel(designFiles.tokensAs || designFiles.tokens)}${designFiles.tokensAs ? `  (all of them: ${rel(designFiles.tokens)})` : ''}` : null,
  apiShot ? `  live page picture        ->  ${rel(apiShot)}` : null,
  `  ${manifest.assets.count} asset files           ->  ${rel('assets/files')}/  (map: ${rel('assets/assets.json')})`,
  wantMedia ? `  media                    ->  ${rel('media')}/  (${media.svgs.filter(s => String(s.file || '').startsWith('media/svg/')).length} SVG files in media/svg, ${media.svgs.filter(s => String(s.file || '').startsWith('assets/')).length} more among the assets; ${media.videos.length} videos, ${media.lotties.length} Lottie animations, ${media.audio.length} audio files, ${media.images.length} images: all listed in media.json)` : null,
  manifest.pagePreviewUrl ? `  preview link (30 days)   ->  ${manifest.pagePreviewUrl}` : null,
  from ? '  credits: none here (the MiroMiro tools counted the capture; `usage` in their result says what it cost)' : `  credits: ${spent} spent${remaining !== null ? `, ${remaining} left` : ''}   (${Object.entries(spentBy).map(([p, n]) => `${p.slice(1)} ${n}`).join(', ')}; 0 = from today's cache)`,
  designFiles.fontsCss ? `  font rules               ->  ${rel('design/fonts.css')}` : null,
  ...notes.map(n => `  note: ${n}`),
  '',
  'Text, logos, images and font files belong to the site owner. Use them for sites',
  'you own or are licensed to use; swap in your own for anything else.'
].filter(l => l !== null)
console.log(lines.join('\n'))
