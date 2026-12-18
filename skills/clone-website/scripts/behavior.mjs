#!/usr/bin/env node
// behavior.mjs - what a page does, not what it looks like: motion and working parts.
//
//   node behavior.mjs <url | file.html> --out <path without extension>
//                     [--sections <page.json>] [--width 1440] [--against <live result>.json]
//
// Per section it records: what fades or slides in on scroll, which CSS
// animations loop, what stays pinned while scrolling, what buttons and links do
// on hover, and whether accordions and tabs react to a click. It also counts
// the parts that are not code (video, canvas, embeds).
//
// Run it on the live page first, then on the build with --against the live
// result: it prints what the live page does that the build does not.
// It only hovers, and clicks accordion and tab buttons. It never follows a
// link or submits a form.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fail, launchBrowser, parseArgs } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node behavior.mjs <url | file.html> --out <path without extension> [--sections <page.json>] [--width 1440] [--against <live result>.json]', flags.help ? 0 : 1)
const target = /^https?:\/\//i.test(rest[0]) ? rest[0] : existsSync(rest[0]) ? pathToFileURL(resolve(rest[0])).href : fail(`Not a web address or an existing file: ${rest[0]}`)
const width = Math.max(320, Math.min(2560, Number(flags.width || 1440)))
const outBase = resolve(String(flags.out).replace(/\.json$/i, ''))

let wanted = null
if (typeof flags.sections === 'string') {
  const manifest = JSON.parse(await readFile(flags.sections, 'utf8'))
  wanted = (manifest.sections || []).map(s => ({ order: s.order, label: s.label, selector: s.selector }))
}

const HOVER_PROPS = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'boxShadow', 'transform', 'opacity', 'textDecorationLine', 'filter', 'scale', 'translate', 'outlineColor']

const browser = await launchBrowser()
let record
try {
  // Motion on: this is the one script that wants the page to move.
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  try { await page.goto(target, { waitUntil: 'load', timeout: 45000 }) } catch (e) { fail(`Could not open ${target}: ${String(e?.message || e).split('\n')[0]}`, 4) }
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(600)

  // 1. Find the sections, and note what is still hidden before any scrolling.
  await page.evaluate((wanted) => {
    const groups = []
    if (wanted) {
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
        const byOrder = new Map()
        for (const el of marked) {
          const order = Number(el.getAttribute('data-mm-section'))
          if (!Number.isFinite(order)) continue
          if (!byOrder.has(order)) byOrder.set(order, [])
          byOrder.get(order).push(el)
        }
        for (const [order, els] of [...byOrder].sort((a, b) => a[0] - b[0])) groups.push({ order, els })
      } else {
        const wrap = document.body.children.length === 1 ? document.body.firstElementChild : document.body
        const kids = [...wrap.children].filter(el => !/^(script|style|link|template)$/i.test(el.tagName))
        kids.forEach((el, i) => groups.push({ order: i + 1, els: [el] }))
      }
    }
    // The innermost section wins: a sticky header often sits inside the hero's box.
    const sectionOf = (el) => {
      let best = 0; let depth = -1
      for (const g of groups) {
        for (const root of g.els) {
          if (root !== el && !root.contains(el)) continue
          let d = 0
          for (let p = root; p; p = p.parentElement) d++
          if (d > depth) { depth = d; best = g.order }
        }
      }
      return best
    }
    const hidden = []
    for (const g of groups) {
      for (const root of g.els) {
        for (const el of [root, ...root.querySelectorAll('*')]) {
          if (hidden.length >= 600) break
          const r = el.getBoundingClientRect()
          if (r.width < 8 || r.height < 8 || r.top + scrollY < innerHeight) continue
          const cs = getComputedStyle(el)
          if (Number(cs.opacity) < 0.05 && cs.display !== 'none' && cs.visibility !== 'hidden') hidden.push({ el, order: g.order })
        }
      }
    }
    window.__mmProbe = { groups, sectionOf, hidden }
  }, wanted)

  // 2. Scroll through slowly, the way a visitor would.
  await page.evaluate(async () => {
    const pause = ms => new Promise(r => setTimeout(r, ms))
    const step = Math.max(300, innerHeight * 0.6)
    for (let y = 0, i = 0; y < document.documentElement.scrollHeight && i < 70; y += step, i++) { scrollTo(0, y); await pause(350) }
    await pause(400)
  })

  // 3. Read what the page shows about itself, and pick what to hover and click.
  const found = await page.evaluate(() => {
    const { groups, sectionOf, hidden } = window.__mmProbe
    const clean = t => String(t || '').replace(/\s+/g, ' ').trim()
    const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 }
    const per = new Map(groups.map(g => [g.order, { order: g.order, label: g.label || '', found: g.els.length > 0, reveals: 0, looping: [], finite: 0, pinned: [], details: 0, expanders: 0, tabs: 0, carousels: 0, popups: 0, forms: 0, videos: 0, canvases: 0, embeds: 0 }]))
    per.set(0, { order: 0, label: '(outside the sections)', found: true, reveals: 0, looping: [], finite: 0, pinned: [], details: 0, expanders: 0, tabs: 0, carousels: 0, popups: 0, forms: 0, videos: 0, canvases: 0, embeds: 0 })
    const at = el => per.get(sectionOf(el)) || per.get(0)

    for (const h of hidden) if (h.el.isConnected && Number(getComputedStyle(h.el).opacity) > 0.9) per.get(h.order).reveals++

    for (const a of document.getAnimations()) {
      const el = a.effect?.target
      if (!el || !a.animationName) continue
      const timing = a.effect.getComputedTiming()
      const s = at(el)
      if (timing.iterations === Infinity) { if (!s.looping.includes(a.animationName) && s.looping.length < 12) s.looping.push(a.animationName) } else s.finite++
    }

    for (const el of document.querySelectorAll('body *')) {
      const pos = getComputedStyle(el).position
      if ((pos === 'sticky' || pos === 'fixed') && visible(el)) {
        const r = el.getBoundingClientRect()
        if (r.width < 40 || r.height < 16) continue
        const s = at(el)
        if (s.pinned.length < 4) s.pinned.push(`${pos} ${el.tagName.toLowerCase()} ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
    }
    const count = (selector, key, test) => { for (const el of document.querySelectorAll(selector)) if (!test || test(el)) at(el)[key]++ }
    count('details', 'details')
    count('button[aria-expanded], [role="button"][aria-expanded]', 'expanders', el => !el.hasAttribute('aria-haspopup'))
    count('[role="tab"]', 'tabs')
    count('[aria-haspopup]', 'popups')
    count('form', 'forms')
    count('video', 'videos')
    count('canvas', 'canvases', visible)
    count('iframe', 'embeds', visible)
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el)
      const snaps = cs.scrollSnapType && cs.scrollSnapType !== 'none'
      const named = el.getAttribute('aria-roledescription') === 'carousel' || /\b(swiper|splide|embla|slick-slider|carousel)\b/i.test(typeof el.className === 'string' ? el.className : '')
      if ((snaps && el.scrollWidth > el.clientWidth + 20) || named) at(el).carousels++
    }

    // What to hover: the things that look like buttons first, at most 6 a section.
    const hovers = []
    const perSection = new Map()
    const candidates = [...document.querySelectorAll('a[href], button, [role="button"]')].filter(el => visible(el) && clean(el.innerText).length > 1 && clean(el.innerText).length < 60)
    const buttonish = (el) => { const cs = getComputedStyle(el); return el.tagName === 'BUTTON' || !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) || parseFloat(cs.borderTopWidth) > 0 }
    for (const el of [...candidates.filter(buttonish), ...candidates.filter(el => !buttonish(el))]) {
      const order = sectionOf(el)
      const n = perSection.get(order) || 0
      if (n >= 6 || hovers.length >= 60 || el.hasAttribute('data-mm-hover')) continue
      perSection.set(order, n + 1)
      el.setAttribute('data-mm-hover', String(hovers.length))
      hovers.push({ order, text: clean(el.innerText).slice(0, 50) })
    }
    // What to click: one accordion item and one tab list per section.
    const clicks = []
    const seen = new Set()
    const add = (el, kind) => {
      const order = sectionOf(el)
      if (seen.has(kind + order) || clicks.length >= 16 || !visible(el)) return
      seen.add(kind + order)
      el.setAttribute('data-mm-click', String(clicks.length))
      clicks.push({ order, kind, text: clean(el.innerText).slice(0, 50) })
    }
    for (const el of document.querySelectorAll('details > summary')) add(el, 'accordion')
    for (const el of document.querySelectorAll('button[aria-expanded]:not([aria-haspopup]), [role="button"][aria-expanded]:not([aria-haspopup])')) if (!el.closest('form') && !el.closest('nav, header')) add(el, 'accordion')
    for (const list of document.querySelectorAll('[role="tablist"]')) {
      const tabs = [...list.querySelectorAll('[role="tab"]')]
      const next = tabs.find(t => t.getAttribute('aria-selected') !== 'true')
      if (next) add(next, 'tab')
    }
    scrollTo(0, 0)
    return { sections: [...per.values()], hovers, clicks, title: document.title }
  })

  // 4. Hover each candidate and note what changes on it or inside it.
  const read = el => el.evaluate((node, props) => {
    const pick = (n) => { const cs = getComputedStyle(n); return props.map(p => cs[p]).join('|') }
    return { self: props.map(p => getComputedStyle(node)[p]), inner: [...node.querySelectorAll('*')].slice(0, 12).map(pick).join('~') }
  }, HOVER_PROPS)
  for (const [i, h] of found.hovers.entries()) {
    h.changes = []
    try {
      const el = page.locator(`[data-mm-hover="${i}"]`).first()
      await el.scrollIntoViewIfNeeded({ timeout: 1500 })
      await page.mouse.move(2, 2)
      await page.waitForTimeout(120)
      const before = await read(el)
      await el.hover({ timeout: 1500, force: true })
      await page.waitForTimeout(350)
      const after = await read(el)
      h.changes = HOVER_PROPS.filter((p, k) => before.self[k] !== after.self[k])
      if (before.inner !== after.inner) h.changes.push('inner parts')
    } catch { h.skipped = true }
  }
  await page.mouse.move(2, 2).catch(() => {})

  // 5. Click accordion items and tabs: does anything open or switch?
  for (const [i, c] of found.clicks.entries()) {
    try {
      const el = page.locator(`[data-mm-click="${i}"]`).first()
      await el.scrollIntoViewIfNeeded({ timeout: 1500 })
      const state = () => el.evaluate((node) => {
        const d = node.closest('details')
        const controlled = node.getAttribute('aria-controls') ? document.getElementById(node.getAttribute('aria-controls')) : null
        const region = node.closest('section, [data-mm-section], main, body')
        return [d ? d.open : '', node.getAttribute('aria-expanded'), node.getAttribute('aria-selected'), controlled ? Math.round(controlled.getBoundingClientRect().height) : '', region ? Math.round(region.getBoundingClientRect().height) : '', region ? region.innerText.length : ''].join('|')
      })
      const before = await state()
      await el.click({ timeout: 1500 })
      await page.waitForTimeout(450)
      c.works = (await state()) !== before
      if (c.works && c.kind === 'accordion') { await el.click({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(200) }
    } catch { c.skipped = true }
  }

  record = { target, probedAt: new Date().toISOString(), width, title: found.title, sections: found.sections.filter(s => s.order !== 0 || s.reveals || s.looping.length || s.pinned.length || s.videos || s.canvases || s.embeds || s.popups), hovers: found.hovers, clicks: found.clicks }
  await mkdir(dirname(outBase), { recursive: true })
  await writeFile(`${outBase}.json`, JSON.stringify(record, null, 2))
} finally {
  await browser.close()
}

// ── Printed summary ──────────────────────────────────────────────────────────
const name = s => `${String(s.order).padStart(2, '0')} ${String(s.label || '').slice(0, 40)}`.trim()
const sum = key => record.sections.reduce((n, s) => n + (Array.isArray(s[key]) ? s[key].length : s[key] || 0), 0)
const reacting = record.hovers.filter(h => h.changes?.length).length
const lines = [
  `Behavior of ${target}`,
  `  on scroll: ${sum('reveals')} elements fade or slide in   looping animations: ${sum('looping')}   pinned: ${sum('pinned')}`,
  `  hover: ${reacting} of ${record.hovers.length} buttons and links react`,
  `  click: ${record.clicks.filter(c => c.works).length} of ${record.clicks.length} accordions and tabs respond`,
  `  not code: ${sum('videos')} videos, ${sum('canvases')} canvases, ${sum('embeds')} embeds   carousels: ${sum('carousels')}   forms: ${sum('forms')}`,
  `  ->  ${outBase}.json`
]

if (typeof flags.against === 'string') {
  const live = JSON.parse(await readFile(flags.against, 'utf8'))
  const mine = new Map(record.sections.map(s => [s.order, s]))
  const norm = t => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim()
  const gaps = []
  let checks = 0
  for (const l of live.sections) {
    const b = mine.get(l.order) || { reveals: 0, looping: [], pinned: [], videos: 0, canvases: 0, embeds: 0, carousels: 0, details: 0, expanders: 0, tabs: 0, forms: 0 }
    const miss = (cond, text) => { checks++; if (cond) gaps.push(`${name(l)}: ${text}`) }
    if (l.reveals >= 3) miss(b.reveals < Math.ceil(l.reveals / 3), `${l.reveals} elements fade or slide in on scroll on the live page, ${b.reveals} in the build`)
    for (const n of l.looping) miss(!b.looping.includes(n) && b.looping.length < l.looping.length, `looping animation "${n}" does not run (the build has ${b.looping.length ? b.looping.join(', ') : 'none'})`)
    if (l.pinned.length) miss(!b.pinned.length, `stays in view while scrolling on the live page (${l.pinned[0]}), not in the build`)
    if (l.carousels) miss(!b.carousels, `${l.carousels} carousel(s) on the live page, none in the build`)
    if (l.videos) miss(b.videos < l.videos, `${l.videos} video(s) on the live page, ${b.videos} in the build`)
    if (l.canvases) miss(b.canvases < l.canvases, `${l.canvases} canvas scene(s) on the live page: not code, needs a stand-in or the original script`)
    if (l.embeds) miss(b.embeds < l.embeds, `${l.embeds} embed(s) on the live page, ${b.embeds} in the build`)
    if (l.forms) miss(b.forms < l.forms, `${l.forms} form(s) on the live page, ${b.forms} in the build`)
  }
  const buildHover = new Map(record.hovers.map(h => [`${h.order}|${norm(h.text)}`, h]))
  for (const h of live.hovers) {
    if (!h.changes?.length) continue
    checks++
    const b = buildHover.get(`${h.order}|${norm(h.text)}`)
    if (!b) continue
    if (!b.changes?.length) gaps.push(`${String(h.order).padStart(2, '0')}: hovering "${h.text}" does nothing in the build (live changes ${h.changes.join(', ')})`)
  }
  for (const c of live.clicks) {
    if (!c.works) continue
    checks++
    const b = record.clicks.find(x => x.order === c.order && x.kind === c.kind)
    if (!b) gaps.push(`${String(c.order).padStart(2, '0')}: the ${c.kind} ("${c.text}") is not in the build as one (no ${c.kind === 'tab' ? 'role="tab"' : 'expandable button or <details>'})`)
    else if (!b.works) gaps.push(`${String(c.order).padStart(2, '0')}: clicking the ${c.kind} "${b.text}" does nothing in the build`)
  }
  await writeFile(`${outBase}.gaps.json`, JSON.stringify({ against: flags.against, checks, gaps }, null, 2))
  lines.push('', gaps.length ? `Behavior: ${checks - gaps.length} of ${checks} checks match the live page. Missing in the build:` : `Behavior: all ${checks} checks match the live page.`, ...gaps.map(g => `  - ${g}`))
}
console.log(lines.join('\n'))
