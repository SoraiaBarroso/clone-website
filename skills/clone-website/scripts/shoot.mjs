#!/usr/bin/env node
// shoot.mjs - a full-height picture of a page plus where each section sits.
//
//   node shoot.mjs <url | file.html> --out <path without extension>
//                  [--width 1440] [--sections <page.json>] [--wait <ms>] [--no-watch]
//
// Writes <out>.png and <out>.json. The same script shoots the live page, the
// MiroMiro reference and your build, so all three are measured the same way:
// same Chrome, same width, lazy content scrolled in, animations at their end.
//
// How it finds the sections:
//   --sections page.json   the selectors MiroMiro reported (use for the live page)
//   otherwise              elements carrying data-mm-section="<order>" (your build),
//                          or the top-level blocks of reference.html
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fail, launchBrowser, parseArgs } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'no-watch'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node shoot.mjs <url | file.html> --out <path without extension> [--width 1440] [--sections <page.json>] [--wait <ms>]', flags.help ? 0 : 1)

const target = /^https?:\/\//i.test(rest[0]) ? rest[0] : existsSync(rest[0]) ? pathToFileURL(resolve(rest[0])).href : fail(`Not a web address or an existing file: ${rest[0]}`)
const width = Math.max(320, Math.min(2560, Number(flags.width || 1440)))
const outBase = resolve(String(flags.out).replace(/\.(png|json)$/i, ''))
const MAX_HEIGHT = 16000

let wanted = null
if (typeof flags.sections === 'string') {
  const manifest = JSON.parse(await readFile(flags.sections, 'utf8'))
  wanted = (manifest.sections || []).map(s => ({ order: s.order, label: s.label, selector: s.selector }))
}

const browser = await launchBrowser()
const failedRequests = []
const consoleErrors = []
try {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' })
  const page = await context.newPage()
  // Aborted requests are the page's own doing (a video it stopped loading, a call it cancelled), not a broken address.
  page.on('requestfailed', r => { if (failedRequests.length < 20 && !/^data:/.test(r.url()) && !/ERR_ABORTED/.test(r.failure()?.errorText || '')) failedRequests.push({ url: r.url().slice(0, 200), error: r.failure()?.errorText || 'failed' }) })
  page.on('response', r => { if (r.status() >= 400 && failedRequests.length < 20) failedRequests.push({ url: r.url().slice(0, 200), error: `HTTP ${r.status()}` }) })
  page.on('console', m => { if (m.type() === 'error' && consoleErrors.length < 10) consoleErrors.push(m.text().slice(0, 200)) })
  page.on('pageerror', e => { if (consoleErrors.length < 10) consoleErrors.push(String(e?.message || e).slice(0, 200)) })

  try {
    await page.goto(target, { waitUntil: 'load', timeout: 45000 })
  } catch (e) {
    fail(`Could not open ${target}: ${String(e?.message || e).split('\n')[0]}`, 4)
  }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})

  // Sections that are only painted near the viewport would come out blank.
  await page.addStyleTag({ content: '*{content-visibility:visible!important}html{scroll-behavior:auto!important}' }).catch(() => {})

  // Walk the page so lazy images load and scroll-in reveals fire, then come back up.
  // Slowly: sections that fade in when they enter the view need a few frames in
  // view before their script reacts (at 110 ms a step, half of them stayed hidden).
  await page.evaluate(async () => {
    const pause = ms => new Promise(r => setTimeout(r, ms))
    const step = Math.max(300, innerHeight * 0.6)
    for (let y = 0, i = 0; y < document.documentElement.scrollHeight && i < 70; y += step, i++) { scrollTo(0, y); await pause(350) }
    await pause(300)
    scrollTo(0, 0)
    await pause(300)
  })
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
  await page.evaluate(async () => {
    try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 4000))]) } catch {}
    const pending = [...document.images].filter(i => !i.complete)
    await Promise.race([Promise.all(pending.map(i => new Promise(r => { i.onload = i.onerror = r }))), new Promise(r => setTimeout(r, 4000))])
    // Finite animations jump to their last frame, looping ones stop on their first.
    for (const a of document.getAnimations()) {
      try { a.finish() } catch { try { a.currentTime = 0; a.pause() } catch {} }
    }
    // A playing video shows a different frame in every picture: stop each on its first.
    for (const v of document.querySelectorAll('video')) { try { v.pause(); v.currentTime = 0 } catch {} }
  })
  if (Number(flags.wait) > 0) await page.waitForTimeout(Math.min(15000, Number(flags.wait)))
  await page.waitForTimeout(250)

  // A full-height capture makes the browser treat the whole page as in view,
  // which fires whatever still waits for that (reveals, lazy blocks) and can
  // move the layout. One capture is thrown away so that has already happened
  // when the sections are measured and the real picture is taken.
  const pageHeight = () => page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
  const primeHeight = Math.min(await pageHeight(), MAX_HEIGHT)
  await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: primeHeight }, animations: 'disabled', caret: 'hide' }).catch(() => {})
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    scrollTo(0, 0)
    for (const a of document.getAnimations()) {
      try { a.finish() } catch { try { a.currentTime = 0; a.pause() } catch {} }
    }
    for (const v of document.querySelectorAll('video')) { try { v.pause(); v.currentTime = 0 } catch {} }
  })
  await page.waitForTimeout(350)

  const measure = () => page.evaluate((wanted) => {
    const clean = t => String(t || '').replace(/\s+/g, ' ').trim()
    // Any CSS color (oklch, named, hex) as plain rgb, so two pages can be compared.
    const dot = document.createElement('canvas'); dot.width = dot.height = 1
    const ink = dot.getContext('2d', { willReadFrequently: true })
    const rgb = (color) => {
      ink.clearRect(0, 0, 1, 1); ink.fillStyle = '#000'; ink.fillStyle = color; ink.fillRect(0, 0, 1, 1)
      const d = ink.getImageData(0, 0, 1, 1).data
      return d[3] < 8 ? 'transparent' : `rgb(${d[0]}, ${d[1]}, ${d[2]})`
    }
    const groups = []
    let how = 'none'
    if (wanted) {
      how = 'selectors'
      for (const s of wanted) {
        let els = []
        const range = /^mm-range\((.+)\|(\d+)\|(\d+)\)$/.exec(s.selector || '')
        try {
          if (range) {
            const parent = document.querySelector(range[1])
            if (parent) els = [...parent.children].slice(Number(range[2]) - 1, Number(range[3]))
          } else {
            const el = document.querySelector(s.selector)
            if (el) els = [el]
          }
        } catch {}
        groups.push({ order: s.order, label: s.label, els })
      }
    } else {
      const marked = [...document.querySelectorAll('[data-mm-section]')]
      if (marked.length) {
        how = 'markers'
        const byOrder = new Map()
        for (const el of marked) {
          const order = Number(el.getAttribute('data-mm-section'))
          if (!Number.isFinite(order)) continue
          if (!byOrder.has(order)) byOrder.set(order, [])
          byOrder.get(order).push(el)
        }
        for (const [order, els] of [...byOrder].sort((a, b) => a[0] - b[0])) groups.push({ order, els })
      } else {
        // reference.html: MiroMiro puts every section straight inside one wrapper.
        const wrap = document.body.children.length === 1 ? document.body.firstElementChild : document.body
        const kids = [...wrap.children].filter(el => !/^(script|style|link|template)$/i.test(el.tagName))
        if (kids.length > 1) { how = 'blocks'; kids.forEach((el, i) => groups.push({ order: i + 1, els: [el] })) }
      }
    }

    const sections = groups.map((g) => {
      if (!g.els.length) return { order: g.order, label: g.label, found: false }
      let top = Infinity; let bottom = -Infinity; let left = Infinity; let right = -Infinity
      for (const el of g.els) {
        const r = el.getBoundingClientRect()
        if (!r.width && !r.height) continue
        top = Math.min(top, r.top + scrollY); bottom = Math.max(bottom, r.bottom + scrollY)
        left = Math.min(left, r.left + scrollX); right = Math.max(right, r.right + scrollX)
      }
      if (!Number.isFinite(top)) return { order: g.order, label: g.label, found: false }
      const lines = []
      const seen = new Set()
      for (const el of g.els) {
        for (const raw of String(el.innerText || '').split('\n')) {
          const line = clean(raw)
          if (line.length < 2 || seen.has(line.toLowerCase())) continue
          seen.add(line.toLowerCase())
          if (lines.length < 250) lines.push(line.slice(0, 200))
        }
      }
      // Text that is there but cannot be seen: its element, or one around it,
      // is fully transparent. On a build that is usually a state the capture
      // caught mid-animation (a word that rotates, a block waiting to fade in).
      const unseen = []
      const faded = new Map()
      const isFaded = (el) => {
        if (!el || el === document.documentElement) return false
        if (faded.has(el)) return faded.get(el)
        const cs = getComputedStyle(el)
        const v = Number(cs.opacity) < 0.05 || isFaded(el.parentElement)
        faded.set(el, v)
        return v
      }
      for (const el of g.els) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node && unseen.length < 30; node = walker.nextNode()) {
          const line = clean(node.textContent)
          const host = node.parentElement
          if (line.length < 2 || !host || /^(script|style|noscript|template)$/i.test(host.tagName)) continue
          const cs = getComputedStyle(host)
          if (cs.display === 'none' || cs.visibility === 'hidden') continue
          const r = host.getBoundingClientRect()
          // 1 px boxes are text kept for screen readers, hidden on purpose
          if (r.width < 3 || r.height < 3) continue
          if (isFaded(host) && !unseen.includes(line.slice(0, 200))) unseen.push(line.slice(0, 200))
        }
      }
      const imgs = g.els.flatMap(el => [...(el.matches('img') ? [el] : []), ...el.querySelectorAll('img')])
      const broken = imgs.filter(i => i.complete && !i.naturalWidth && i.getAttribute('src')).map(i => i.currentSrc || i.src).slice(0, 6)
      const families = new Set()
      let checked = 0
      for (const el of g.els) {
        for (const node of el.querySelectorAll('h1,h2,h3,h4,p,a,button,li,label,span')) {
          if (checked > 120) break
          if (!clean(node.textContent)) continue
          checked++
          families.add(getComputedStyle(node).fontFamily.split(',')[0].replace(/["']/g, '').trim().toLowerCase())
        }
      }
      let heading = null
      for (const el of g.els) {
        const h = el.matches('h1,h2,h3') ? el : el.querySelector('h1,h2,h3')
        if (!h) continue
        const cs = getComputedStyle(h)
        heading = { text: clean(h.innerText).slice(0, 80), fontSize: cs.fontSize, fontWeight: cs.fontWeight, color: rgb(cs.color), family: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim() }
        break
      }
      const label = g.label || heading?.text || lines[0] || ''
      return {
        order: g.order,
        label: clean(label).slice(0, 80),
        found: true,
        box: { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) },
        text: lines,
        unseen: unseen.length ? unseen : undefined,
        images: { count: imgs.length, broken },
        videos: g.els.reduce((n, el) => n + el.querySelectorAll('video').length, 0),
        fonts: [...families].filter(Boolean),
        heading,
        background: rgb(getComputedStyle(g.els[0]).backgroundColor),
        hidden: g.els.every(el => Number(getComputedStyle(el).opacity) < 0.1 || getComputedStyle(el).visibility === 'hidden') || undefined
      }
    })
    const doc = document.documentElement
    return {
      how,
      sections,
      title: document.title,
      height: Math.max(doc.scrollHeight, document.body.scrollHeight),
      overflowX: doc.scrollWidth > innerWidth + 1 ? doc.scrollWidth - innerWidth : 0,
      bodyBackground: rgb(getComputedStyle(document.body).backgroundColor),
      // Families a font file was really loaded for. A family that is only named in CSS is not here.
      loadedFonts: [...new Set([...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, '').trim().toLowerCase()))]
    }
  }, wanted)

  // Which sections does a script keep moving (a product demo that plays, a
  // carousel)? Their picture is one frame of many, so compare.mjs does not
  // judge them by their pixels. The answer needs a second look at the page
  // with motion allowed (this shot asks sites for reduced motion, and many
  // then show a demo's last frame): each section is brought into view and
  // read three times. Scroll-in effects end between the readings; what still
  // changes in both gaps is a script at work. Only for the live page
  // (--sections), and --no-watch skips it.
  const moving = new Set()
  if (wanted && !flags['no-watch']) {
    const watchContext = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
    try {
      const watch = await watchContext.newPage()
      await watch.goto(target, { waitUntil: 'load', timeout: 45000 })
      await watch.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {})
      await watch.evaluate(async () => {
        const pause = ms => new Promise(r => setTimeout(r, ms))
        const step = Math.max(300, innerHeight * 0.8)
        for (let y = 0, i = 0; y < document.documentElement.scrollHeight && i < 50; y += step, i++) { scrollTo(0, y); await pause(200) }
      })
      const read = selector => watch.evaluate((selector) => {
        let els = []
        const range = /^mm-range\((.+)\|(\d+)\|(\d+)\)$/.exec(selector || '')
        try {
          if (range) {
            const parent = document.querySelector(range[1])
            if (parent) els = [...parent.children].slice(Number(range[2]) - 1, Number(range[3]))
          } else {
            const el = document.querySelector(selector)
            if (el) els = [el]
          }
        } catch {}
        if (!els.length) return null
        const top = Math.min(...els.map(el => el.getBoundingClientRect().top)) + scrollY
        const sig = []
        for (const root of els) {
          for (const el of [root, ...root.querySelectorAll('*')]) {
            if (sig.length >= 600) break
            const r = el.getBoundingClientRect()
            const cs = getComputedStyle(el)
            const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').trim()
            const part = `${Math.round(r.x)},${Math.round(r.y + scrollY - top)},${Math.round(r.width)},${Math.round(r.height)},${Math.round(Number(cs.opacity) * 10)},${cs.visibility},${cs.display},${own}`
            let h = 0
            for (let i = 0; i < part.length; i++) h = (h * 31 + part.charCodeAt(i)) | 0
            sig.push(h)
          }
        }
        return { top, sig }
      }, selector).catch(() => null)
      const changed = (x, y) => (!x || !y ? 0 : x.sig.length !== y.sig.length ? y.sig.length : y.sig.filter((v, i) => v !== x.sig[i]).length)
      for (const w of wanted.slice(0, 30)) {
        const at = await read(w.selector)
        if (!at) continue
        await watch.evaluate(y => scrollTo(0, Math.max(0, y - 80)), at.top)
        await watch.waitForTimeout(700)
        const one = await read(w.selector)
        await watch.waitForTimeout(1300)
        const two = await read(w.selector)
        await watch.waitForTimeout(1300)
        const three = await read(w.selector)
        const floor = Math.max(4, (three?.sig.length || 0) * 0.04)
        if (changed(one, two) >= floor && changed(two, three) >= floor) moving.add(w.order)
      }
    } catch { /* the watch is extra: without it nothing is set aside */ } finally {
      await watchContext.close().catch(() => {})
    }
  }
  await page.evaluate(() => {
    scrollTo(0, 0)
    for (const v of document.querySelectorAll('video')) { try { v.pause(); v.currentTime = 0 } catch {} }
  })
  await page.waitForTimeout(400)
  const measured = await measure()
  for (const s of measured.sections) if (moving.has(s.order)) s.moves = true

  await mkdir(dirname(outBase), { recursive: true })
  const height = Math.min(measured.height, MAX_HEIGHT)
  await page.screenshot({ path: `${outBase}.png`, fullPage: true, clip: { x: 0, y: 0, width, height }, animations: 'disabled', caret: 'hide' })
  const after = await pageHeight()
  const moved = Math.abs(after - measured.height) > 8 ? after - measured.height : 0

  const found = measured.sections.filter(s => s.found).length
  const record = {
    target,
    shotAt: new Date().toISOString(),
    width,
    height,
    clipped: measured.height > MAX_HEIGHT ? measured.height : undefined,
    unstable: moved || undefined,
    image: `${outBase}.png`,
    sectionsFrom: measured.how,
    title: measured.title,
    overflowX: measured.overflowX,
    bodyBackground: measured.bodyBackground,
    loadedFonts: measured.loadedFonts,
    failedRequests,
    consoleErrors,
    sections: measured.sections
  }
  await writeFile(`${outBase}.json`, JSON.stringify(record, null, 2))

  const out = [
    `Shot ${target}`,
    `  ${width} x ${height} px  ->  ${outBase}.png`,
    `  sections: ${found}${measured.sections.length !== found ? ` of ${measured.sections.length}` : ''} located (${measured.how})`,
    measured.overflowX ? `  the page is ${measured.overflowX} px wider than the window (sideways scroll)` : null,
    failedRequests.length ? `  ${failedRequests.length} requests failed, first: ${failedRequests[0].url} (${failedRequests[0].error})` : null,
    consoleErrors.length ? `  ${consoleErrors.length} script errors, first: ${consoleErrors[0]}` : null,
    measured.height > MAX_HEIGHT ? `  the page is ${measured.height} px tall; the picture stops at ${MAX_HEIGHT}` : null,
    moved ? `  the page changed height by ${moved} px while it was being captured, so section positions may be off: shoot it again` : null,
    measured.sections.some(s => s.moves) ? `  moved by a script while it was watched (a demo that plays, a carousel): sections ${measured.sections.filter(s => s.moves).map(s => s.order).join(', ')} - the picture is one frame of many` : null,
    measured.sections.some(s => s.hidden) ? `  still invisible after scrolling (a fade-in that never ran): sections ${measured.sections.filter(s => s.hidden).map(s => s.order).join(', ')} - shoot again with --wait 2000` : null,
    measured.how === 'none' ? '  no sections located: mark each section root in the build with data-mm-section="<order>"' : null
  ].filter(Boolean)
  console.log(out.join('\n'))
} finally {
  await browser.close()
}
