// A MiroMiro page preview (https://miromiro.app/p/pg-...) read back into its
// sections. The preview is one HTML file: a stylesheet per section in the head,
// in page order, and one box per section in the body. The link is public to
// whoever has it, so no API key is involved: an agent that captured a page with
// the MiroMiro tools passes the link on, and the code goes from there to files.
import { existsSync, readFileSync } from 'node:fs'
import { readLimited, safeRequest, slugify } from './lib.mjs'

const PREVIEW = /^https:\/\/miromiro\.app\/p\/pg-[a-f0-9]{16}$/
const LOCAL = /^http:\/\/localhost:\d+\/p\/pg-[a-f0-9]{16}$/
const decode = t => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return m ? decode(m[1]) : undefined }
const words = html => decode(html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const squash = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The preview as text, from its link or from the file its "Download HTML" button saves. */
export async function readPreview (from) {
  if (existsSync(from)) return { html: readFileSync(from, 'utf8'), url: null }
  const url = String(from).trim().replace(/[?#].*$/, '').replace(/\/$/, '')
  if (!PREVIEW.test(url) && !LOCAL.test(url)) throw new Error(`--from takes the pagePreviewUrl of a MiroMiro result (https://miromiro.app/p/pg-...) or the file its "Download HTML" button saves, not ${from}`)
  if (LOCAL.test(url)) return { html: await (await fetch(`${url}?download=1`)).text(), url }
  const res = await safeRequest(`${url}?download=1`, { timeoutMs: 60000 })
  if (res.statusCode === 404) { res.resume(); throw new Error('This preview does not exist any more (they are kept for 30 days). Extract the page again and use the new link.') }
  if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); throw new Error(`HTTP ${res.statusCode}`) }
  return { html: (await readLimited(res)).toString('utf8'), url }
}

// The boxes that sit straight in <body>, found by walking the tags: the code
// inside them is somebody's page, with any markup in its comments and attributes.
function boxes (body) {
  const out = []
  const tag = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/y
  let depth = 0
  let open = null
  for (let i = body.indexOf('<'); i >= 0; i = body.indexOf('<', i)) {
    if (body.startsWith('<!--', i)) { const end = body.indexOf('-->', i + 4); if (end < 0) break; i = end + 3; continue }
    tag.lastIndex = i
    const m = tag.exec(body)
    if (!m) { i++; continue }
    i = tag.lastIndex
    const name = m[2].toLowerCase()
    if (!m[1] && /^(style|script|textarea|title)$/.test(name)) {
      const end = body.toLowerCase().indexOf(`</${name}`, i)
      if (end < 0) break
      i = end
      continue
    }
    if (name !== 'div') continue
    if (!m[1]) { if (!depth++) open = { tag: m[0], from: i } } else if (depth && !--depth) out.push({ tag: open.tag, code: body.slice(open.from, m.index) })
  }
  return out
}

/** { host, fontCss, sections: [{ code, css, order, selector, label }] } */
export function splitPreview (html) {
  const headEnd = html.indexOf('</head>')
  const host = (/<!-- page of ([^,\s]+), rebuilt with MiroMiro/.exec(html) || [])[1]
  if (headEnd < 0 || !host) throw new Error('This is not a MiroMiro page preview. It needs the pagePreviewUrl of a result (the whole page), not the previewUrl of one section.')
  const head = html.slice(html.indexOf('</title>'), headEnd)
  const styles = [...head.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1])
  styles.pop() // the rule for the page as a whole
  const bodyFrom = html.indexOf('>', html.indexOf('<body', headEnd)) + 1
  const parts = boxes(html.slice(bodyFrom, html.lastIndexOf('</body>')))
  if (!parts.length) throw new Error('No sections found in this preview.')
  // The page's font rules come first, when it has any.
  const fontCss = styles.length > parts.length ? styles.shift() : ''
  if (styles.length !== parts.length) throw new Error(`The preview has ${parts.length} sections and ${styles.length} stylesheets, so they cannot be matched up. Extract the page again and use the new link.`)
  return {
    host,
    fontCss,
    sections: parts.map((p, i) => {
      const heading = words((/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(p.code) || [])[1] || '')
      return { order: i + 1, code: p.code, css: styles[i].trim() || null, selector: attr(p.tag, 'data-mm-selector'), label: heading || words(p.code).slice(0, 80) || `Section ${i + 1}` }
    })
  }
}

/**
 * The selectors that say where each section sits on the live page, from a file
 * the agent saves out of the tool's result: the whole result, its `sections`
 * list, or just the selectors in page order.
 */
export function readSectionList (file) {
  let data
  try { data = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Error(`--sections ${file}: ${String(e?.message || e)}`) }
  const list = Array.isArray(data) ? data : data?.sections
  if (!Array.isArray(list) || !list.length) throw new Error(`--sections ${file}: no list of sections in it`)
  const rows = list.map(s => (typeof s === 'string' ? { selector: s } : { selector: s?.selector, label: s?.label, order: s?.order, truncated: s?.truncated }))
  const bad = rows.findIndex(r => typeof r.selector !== 'string' || !r.selector.trim())
  if (bad >= 0) throw new Error(`--sections ${file}: entry ${bad + 1} has no selector`)
  return { rows: rows.every(r => Number.isFinite(r.order)) ? rows.sort((a, b) => a.order - b.order) : rows, pending: data?.pending, failed: data?.failed, skipped: data?.skipped }
}

/**
 * Give each section its selector. As many rows as sections: by position.
 * Otherwise by the words of each label, in page order; a row with no section
 * in the preview was not captured, and is returned as `missing`.
 */
export function matchSections (sections, rows) {
  const take = (s, r) => { s.selector = r.selector; if (r.label) s.label = r.label; if (r.truncated) s.truncated = true }
  if (rows.length === sections.length) { sections.forEach((s, i) => take(s, rows[i])); return [] }
  const texts = sections.map(s => squash(words(s.code)))
  const missing = []
  let next = 0
  for (const r of rows) {
    const key = squash(r.label).slice(0, 24)
    const tag = (/^(header|footer|nav)\b/.exec(r.selector) || [])[1]
    let at = -1
    for (let i = next; i < sections.length && at < 0; i++) if ((key.length > 3 && texts[i].includes(key)) || (tag && new RegExp(`^\\s*<${tag}\\b`, 'i').test(sections[i].code))) at = i
    if (at < 0) { missing.push({ selector: r.selector, label: r.label }); continue }
    take(sections[at], r)
    next = at + 1
  }
  return missing
}

/** What the code itself carries as media: icons, pictures, videos, animation files. */
export function mediaInCode (sections) {
  const all = sections.map(s => s.code).join('\n')
  const uniq = list => [...new Set(list.map(decode).filter(u => /^https?:\/\//i.test(u)))]
  const tags = (name, a) => uniq([...all.matchAll(new RegExp(`<${name}\\b[^>]*?\\s${a}="([^"]+)"`, 'gi'))].map(m => m[1]))
  return {
    svgs: [...all.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)].map(m => ({ type: 'inline', code: m[0] })),
    images: tags('img', 'src').map(url => ({ url, source: 'img' })),
    videos: [...tags('video', 'src'), ...tags('source', 'src')].map(url => ({ url, source: 'video' })),
    lotties: uniq([...all.matchAll(/\sdata-mm-lottie="([^"]+)"/g)].map(m => m[1])).map(url => ({ url }))
  }
}

export const captureName = url => slugify(url.hostname.replace(/^www\./, '') + (url.pathname.length > 1 ? '-' + url.pathname : ''), 60)
