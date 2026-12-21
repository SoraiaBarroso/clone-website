#!/usr/bin/env node
// behavior.mjs - what a page does, not what it looks like: interactions, presence and motion.
//
//   node behavior.mjs <url | file.html> --out <path without extension>
//                     [--sections <page.json>] [--width 1440] [--only menu]
//                     [--states] [--against <live result>.json]
//
// Per section it records: what fades or slides in on scroll, which CSS
// animations loop, what stays pinned while scrolling, what buttons and links do
// on hover, and whether accordions, tabs, view switches and menus open. For each
// one that opens it keeps what appeared (the text, and for a menu its links),
// because a closed panel is often not in the page at all until it is opened. It
// also counts the parts that are not code (video, canvas, embeds).
// --states (the live page only) also keeps a copy of what each one shows once
// it is used, styles included (states.mjs): assemble.mjs gives those copies to
// the build, where the same click or hover shows them.
// --only menu tests the menus and nothing else: the pass for phone width,
// where the header's links sit behind a menu button.
//
// Run it on the live page first, then on the build with --against the live
// result: it prints what the live page does that the build does not.
// It only hovers, and clicks buttons that open something (accordion items,
// tabs, menu buttons, a row of buttons that switches a view). It never clicks a
// link and never submits a form.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fail, launchBrowser, parseArgs, short, slugify, pageLocale, noScrollbarRoom, openTarget } from './lib.mjs'
import { installStates, saveStates, shootCanvases } from './states.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'states'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node behavior.mjs <url | file.html> --out <path without extension> [--sections <page.json>] [--width 1440] [--only menu] [--states] [--against <live result>.json]', flags.help ? 0 : 1)
const served = await openTarget(rest[0])
const target = served.url
const width = Math.max(320, Math.min(2560, Number(flags.width || 1440)))
const outBase = resolve(String(flags.out).replace(/\.json$/i, ''))
const menusOnly = flags.only === 'menu'
// The copies of the open states: taken on the live page, at this width.
const recording = !!flags.states && typeof flags.against !== 'string'
const prefix = width <= 700 ? 'p' : 'w'
let saved = null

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
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'no-preference', ...pageLocale(flags) })
  await noScrollbarRoom(context)
  const page = await context.newPage()
  try { await page.goto(target, { waitUntil: 'load', timeout: 45000 }) } catch (e) { fail(`Could not open ${served.shown}: ${String(e?.message || e).split('\n')[0]}`, 4) }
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
        // Each of those blocks is MiroMiro's own box around a section. The section is
        // what is inside: the box also holds its margins, which are not its height.
        const inner = (el) => {
          const own = el.tagName === 'DIV' && (el.classList.contains('mm-overlay') || (el.style.display === 'flow-root' && el.attributes.length <= 2))
          const within = own ? [...el.children].filter(x => !/^(script|style|link|template)$/i.test(x.tagName)) : []
          return within.length ? within : [el]
        }
        const kids = [...wrap.children].filter(el => !/^(script|style|link|template)$/i.test(el.tagName))
        kids.forEach((el, i) => groups.push({ order: i + 1, els: inner(el) }))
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
  if (menusOnly && !recording) await page.waitForTimeout(1200)
  if (!menusOnly || recording) await page.evaluate(async () => {
    const pause = ms => new Promise(r => setTimeout(r, ms))
    const step = Math.max(300, innerHeight * 0.6)
    for (let y = 0, i = 0; y < document.documentElement.scrollHeight && i < 70; y += step, i++) { scrollTo(0, y); await pause(350) }
    await pause(400)
  })

  if (recording) await page.evaluate(installStates, prefix).catch(() => {})
  // Which tab or view the capture holds as the current one: the copies are taken as the difference from that one.
  const captured = []
  if (recording && typeof flags.sections === 'string') {
    const dir = dirname(resolve(flags.sections))
    for (const s of JSON.parse(await readFile(flags.sections, 'utf8')).sections || []) {
      if (!/\.html?$/i.test(s.files?.code || '')) continue
      try { const html = await readFile(join(dir, s.files.code), 'utf8'); if (html.length < 6_000_000) captured.push({ order: s.order, html }) } catch {}
    }
  }
  // 3. Read what the page shows about itself, and pick what to hover and click.
  const found = await page.evaluate(({ menusOnly, recording, prefix, captured }) => {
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
    const candidates = menusOnly ? [] : [...document.querySelectorAll('a[href], button, [role="button"]')].filter(el => visible(el) && clean(el.innerText).length > 1 && clean(el.innerText).length < 60)
    const buttonish = (el) => { const cs = getComputedStyle(el); return el.tagName === 'BUTTON' || !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor) || parseFloat(cs.borderTopWidth) > 0 }
    for (const el of [...candidates.filter(buttonish), ...candidates.filter(el => !buttonish(el))]) {
      const order = sectionOf(el)
      const n = perSection.get(order) || 0
      if (n >= 6 || hovers.length >= 60 || el.hasAttribute('data-mm-hover')) continue
      perSection.set(order, n + 1)
      el.setAttribute('data-mm-hover', String(hovers.length))
      hovers.push({ order, text: clean(el.innerText).slice(0, 50) })
    }
    // What to open: accordion items, tabs, whatever opens a menu, and a row of
    // buttons that switches a view. Several per section, so the record holds
    // what each one shows.
    const clicks = []
    const initials = []
    const perGroup = new Map()
    const LIMIT = { accordion: 12, tab: 8, menu: 8, switch: 8 }
    const label = el => clean(el.innerText || el.getAttribute('aria-label') || '').slice(0, 50)
    const add = (el, kind, group) => {
      const order = sectionOf(el)
      const n = perGroup.get(kind + order) || 0
      if (n >= LIMIT[kind] || clicks.length >= 72 || !visible(el) || el.hasAttribute('data-mm-click')) return
      perGroup.set(kind + order, n + 1)
      el.setAttribute('data-mm-click', String(clicks.length))
      el.setAttribute('data-mm-ctlid', prefix + clicks.length)
      const href = el.tagName === 'A' ? (el.getAttribute('href') || '') : ''
      clicks.push({ order, kind, text: label(el), isLink: href !== '' && !href.startsWith('#'), id: prefix + clicks.length, group: group || undefined, tc: clean(el.textContent).slice(0, 50) })
    }
    // The one that is selected when the page loads: not clicked, but the way back to the first view.
    const first = (el, kind, group) => {
      if (el.hasAttribute('data-mm-ctlid')) return
      const id = `${prefix}i${initials.length}`
      el.setAttribute('data-mm-ctlid', id)
      initials.push({ id, order: sectionOf(el), kind, text: label(el), tc: clean(el.textContent).slice(0, 50), group, initial: true })
    }
    const has = (el, name) => el.hasAttribute(name) && el.getAttribute(name) !== 'false'
    const flagged = el => has(el, 'aria-current') || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || /^(active|on|checked|selected|current)$/i.test(el.getAttribute('data-state') || '') || has(el, 'data-active') || has(el, 'data-selected') || has(el, 'data-current')
    const words = el => clean(el.textContent).slice(0, 50)
    // The buttons the capture's own markup marks as current, by their words, per section.
    const homes = new Map()
    for (const s of captured || []) {
      try {
        const doc = new DOMParser().parseFromString(s.html, 'text/html')
        const set = new Set()
        for (const el of doc.querySelectorAll('button, [role="button"], [role="radio"], [role="tab"]')) {
          for (let p = el, hop = 0; p && p.nodeType === 1 && hop < 3; p = p.parentElement, hop++) if (flagged(p)) { set.add(words(el)); break }
        }
        homes.set(s.order, set)
      } catch {}
    }
    const homeOf = (list, fallback) => {
      const set = list.length ? homes.get(sectionOf(list[0])) : null
      const hits = set ? list.filter(el => words(el) && set.has(words(el))) : []
      return hits.length === 1 ? hits[0] : fallback
    }
    const inHeader = el => !!el.closest('header, nav, [role="banner"], [role="navigation"]')
    const isOpen = el => el.getAttribute('aria-expanded') === 'true' || (el.tagName === 'SUMMARY' && !!el.closest('details')?.open)
    const pickOthers = () => {
      const acc = [...document.querySelectorAll('details > summary, button[aria-expanded]:not([aria-haspopup]), [role="button"][aria-expanded]:not([aria-haspopup])')].filter(el => !inHeader(el) && (el.tagName === 'SUMMARY' || !el.closest('form')))
      for (const el of acc) el.setAttribute('data-mm-acc', isOpen(el) ? '1' : '0')
      // Items of one list: the nearest box that holds more than one of them.
      const lists = new Map()
      const listOf = (el) => {
        let p = el.parentElement
        while (p && p !== document.body && p.querySelectorAll('[data-mm-acc]').length < 2) p = p.parentElement
        if (!p || p === document.body) return undefined
        if (!lists.has(p)) lists.set(p, `a${lists.size}`)
        return lists.get(p)
      }
      for (const el of acc) add(el, 'accordion', listOf(el))
      ;[...document.querySelectorAll('[role="tablist"]')].forEach((list, n) => {
        const tabs = [...list.querySelectorAll('[role="tab"]')]
        const home = recording ? homeOf(tabs, tabs.find(t => t.getAttribute('aria-selected') === 'true')) : null
        for (const tab of tabs) {
          if (recording ? tab === home : tab.getAttribute('aria-selected') === 'true') first(tab, 'tab', `t${n}`)
          else add(tab, 'tab', `t${n}`)
        }
      })
    }
    const pickMenus = () => {
      // Menus: anything that says it opens a popup, and what expands inside the header.
      for (const el of document.querySelectorAll('[aria-haspopup]')) if (!el.closest('form')) add(el, 'menu', 'menu')
      for (const el of document.querySelectorAll('button[aria-expanded], [role="button"][aria-expanded], a[aria-expanded], details > summary')) if (inHeader(el)) add(el, 'menu', 'menu')
      // A phone menu button often carries no ARIA at all: an icon-only button in the header.
      for (const el of document.querySelectorAll('header button, nav button, [role="banner"] button, header [role="button"]')) {
        if (clean(el.innerText).length > 1) continue
        const named = `${el.getAttribute('aria-label') || ''} ${typeof el.className === 'string' ? el.className : ''} ${el.id || ''}`
        if (/menu|nav|burger|toggle|drawer/i.test(named)) add(el, 'menu', 'menu')
      }
    }
    // A row of buttons of which one is marked as the current one (steps, a
    // monthly / yearly choice, the dots under a slider): each shows another view.
    const pickSwitches = () => {
      const marked = el => flagged(el) || /(^|[\s_-])(is-)?(active|selected|current)([\s_-]|$)/i.test(typeof el.className === 'string' ? el.className : '')
      const able = el => visible(el) && !inHeader(el) && !el.closest('form') && !el.hasAttribute('aria-haspopup') && !el.hasAttribute('aria-expanded') && el.getAttribute('role') !== 'tab' && !el.hasAttribute('data-mm-click') && !el.hasAttribute('data-mm-ctlid') && !el.disabled && !(el.tagName === 'A' && el.getAttribute('href') && !el.getAttribute('href').startsWith('#'))
      const all = [...document.querySelectorAll('button, [role="button"], [role="radio"], [role="switch"]')].filter(able)
      const pool = new Set(all)
      const done = new Set()
      let n = 0
      for (const el of all) {
        if (done.has(el)) continue
        if (el.getAttribute('role') === 'switch') { done.add(el); add(el, 'switch', `s${n++}`); continue }
        let box = el.parentElement
        let found = null
        for (let hop = 0; box && box !== document.body && hop < 4; hop++, box = box.parentElement) {
          const inside = [...box.querySelectorAll('button, [role="button"], [role="radio"]')].filter(x => pool.has(x))
          if (inside.length < 2) continue
          found = { box, inside }
          break
        }
        if (!found || found.inside.length > 12 || found.box.getElementsByTagName('*').length > 600) continue
        const { box: row, inside } = found
        // One button an item: the marker may sit on the button or on the item around it.
        const item = (x) => { let p = x; while (p.parentElement && p.parentElement !== row) p = p.parentElement; return p }
        const items = inside.map(item)
        if (new Set(items).size !== inside.length) continue
        const on = inside.filter((x) => { for (let p = x; p && p !== row; p = p.parentElement) if (marked(p)) return true; return false })
        for (const x of inside) done.add(x)
        if (on.length !== 1) continue
        const group = `s${n++}`
        row.setAttribute('data-mm-swg', group)
        const home = recording ? homeOf(inside, on[0]) : on[0]
        for (const x of inside) { if (x === home) first(x, 'switch', group); else add(x, 'switch', group) }
      }
      // In a build, what runtime/behavior.js wired from the live page's record, whatever the markup says.
      for (const el of document.querySelectorAll('[data-mm-kind="switch"]')) if (able(el)) add(el, 'switch')
    }
    if (menusOnly) { pickMenus(); if (recording) { pickOthers(); pickSwitches() } } else { pickOthers(); pickMenus(); pickSwitches() }
    // Where each one is, for the build to find the same element.
    if (recording && window.__mmS) {
      window.__mmS.stamp(false)
      for (const c of [...clicks, ...initials]) {
        const el = document.querySelector(`[data-mm-ctlid="${c.id}"]`)
        c.trigger = el ? window.__mmS.locate(el) : null
        if (c.kind === 'accordion' && el) c.open0 = el.getAttribute('data-mm-acc') === '1'
      }
    }
    scrollTo(0, 0)
    // Every address the page links to, shown or not: a menu panel that is in the markup, hidden, is found by these.
    const hrefs = [...new Set([...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')))].slice(0, 1200)
    return { sections: [...per.values()], hovers, clicks, initials, hrefs, title: document.title }
  }, { menusOnly, recording, prefix, captured })

  // 4. Hover each candidate and note what changes on it or inside it.
  const read = el => el.evaluate((node, props) => {
    const name = n => n.tagName.toLowerCase() + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/)[0] : '')
    return { self: props.map(p => getComputedStyle(node)[p]), inner: [...node.querySelectorAll('*')].slice(0, 12).map(n => ({ k: name(n), v: props.map(p => getComputedStyle(n)[p]) })) }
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
      // The values it changes to: what a dead hover in the build has to be given.
      if (h.changes.length) h.to = Object.fromEntries(h.changes.map(p => [p, String(after.self[HOVER_PROPS.indexOf(p)]).slice(0, 300)]))
      // What changes inside it (an arrow that slides, an icon that takes a color): which part, and to what.
      const inner = []
      after.inner.forEach((n, j) => {
        const was = before.inner[j]
        if (!was || was.k !== n.k) return
        n.v.forEach((v, k) => { if (v !== was.v[k] && inner.length < 3 && !inner.some(i => i.el === n.k && i.to === String(v).slice(0, 200))) inner.push({ el: n.k, prop: HOVER_PROPS[k], to: String(v).slice(0, 200) }) })
      })
      if (inner.length) { h.changes.push('inner parts'); h.inner = inner }
    } catch { h.skipped = true }
  }
  await page.mouse.move(2, 2).catch(() => {})

  // 5. Open each accordion item, tab and menu: does it respond, and what appears?
  const look = (el, wide) => el.evaluate((node, wide) => {
    const clean = t => String(t || '').replace(/\s+/g, ' ').trim()
    const d = node.closest('details')
    const controlled = node.getAttribute('aria-controls') ? document.getElementById(node.getAttribute('aria-controls')) : null
    const region = node.closest('section, [data-mm-section], main, body')
    const shown = (a) => {
      if (a.checkVisibility && !a.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
      const r = a.getBoundingClientRect()
      return r.width > 2 && r.height > 2 && r.right > 0 && r.left < innerWidth
    }
    // A button that switches a view says so on itself or on the item around it.
    const marks = []
    for (let p = node, hop = 0; p && hop < 3; p = p.parentElement, hop++) marks.push(p.getAttribute('aria-current') || '', p.getAttribute('aria-pressed') || '', p.getAttribute('aria-checked') || '', p.getAttribute('data-state') || '')
    return {
      state: [marks.join(','), d ? d.open : '', node.getAttribute('aria-expanded'), node.getAttribute('aria-selected'), controlled ? Math.round(controlled.getBoundingClientRect().height) : '', region ? Math.round(region.getBoundingClientRect().height) : '', region ? region.innerText.length : ''].join('|'),
      flags: [d ? d.open : '', node.getAttribute('aria-expanded'), controlled ? Math.round(controlled.getBoundingClientRect().height) : ''].join('|'),
      height: region ? Math.round(region.getBoundingClientRect().height) : 0,
      lines: ((wide ? document.body : region)?.innerText || '').split('\n').map(clean).filter(l => l.length > 1),
      links: [...document.querySelectorAll('a[href]')].filter(shown).map(a => `${String(a.innerText || '').split('\n').map(clean).filter(Boolean).slice(0, 2).join(' | ').slice(0, 100)} -> ${a.getAttribute('href')}`)
    }
  }, wide)
  const startUrl = page.url().split('#')[0]
  // A picture of each thing while it is open: how the open state looks is not
  // in the capture, and no score covers it.
  const openDir = `${outBase}-open`
  await rm(openDir, { recursive: true, force: true })
  const pictured = new Set()
  // What moves with nothing done to the page is not what a click did.
  if (recording) await page.evaluate(() => window.__mmS?.idle(1200)).catch(() => {})
  const stuck = new Set() // a row of tabs that would not go back to its first view
  const watched = new Set() // sections looked at for parts that move by themselves
  const firstOf = group => found.initials.find(x => x.group === group)
  for (const [i, c] of found.clicks.entries()) {
    const keeping = recording && c.trigger && !stuck.has(c.group)
    try {
      const el = page.locator(`[data-mm-click="${i}"]`).first()
      // A page that is still settling never counts as "stable": scroll to it anyway.
      await el.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => el.evaluate(node => node.scrollIntoView({ block: 'center' })))
      const menu = c.kind === 'menu'
      await page.mouse.move(2, 2)
      // Once per section, with it in view: what changes with nothing done (a line that types itself) is not a control's doing.
      if (recording && !watched.has(c.order)) { watched.add(c.order); await page.evaluate(() => window.__mmS?.idle(1500)).catch(() => {}) }
      const before = await look(el, menu)
      const had = { lines: new Set(before.lines), links: new Set(before.links) }
      let after = before
      if (keeping && (c.kind === 'tab' || c.kind === 'switch') && firstOf(c.group)) {
        // A row that moves on by itself: back to the first view before this one is tried.
        const back = page.locator(`[data-mm-ctlid="${firstOf(c.group).id}"]`).first()
        const isOn = await back.evaluate((node) => {
          const has = (el, name) => el.hasAttribute(name) && el.getAttribute(name) !== 'false'
          for (let p = node, hop = 0; p && hop < 3; p = p.parentElement, hop++) if (has(p, 'aria-current') || p.getAttribute('aria-pressed') === 'true' || p.getAttribute('aria-selected') === 'true' || p.getAttribute('aria-checked') === 'true' || /^(active|on|checked|selected|current)$/i.test(p.getAttribute('data-state') || '') || has(p, 'data-active') || has(p, 'data-selected') || has(p, 'data-current')) return true
          return false
        }).catch(() => true)
        if (!isOn) {
          await back.click({ timeout: 1500 }).catch(() => back.evaluate(node => node.click()).catch(() => {}))
          await page.mouse.move(2, 2) // never left resting on the row: one that plays by itself reads that as a pause, and moves on when the pointer leaves
          await page.waitForTimeout(650)
          Object.assign(before, await look(el, menu))
          had.lines = new Set(before.lines); had.links = new Set(before.links)
        }
      }
      if (keeping) await page.evaluate(([id, kind]) => window.__mmS.begin(id, kind), [c.id, c.kind])
      // A menu responds when its own state changes or links appear. Page text is
      // not proof: a rotating headline changes it too.
      const responded = () => (menu ? after.flags !== before.flags || after.links.some(l => !had.links.has(l)) : after.state !== before.state)
      if (menu) {
        await el.hover({ timeout: 1500, force: true })
        await page.waitForTimeout(450)
        after = await look(el, menu)
        if (responded()) c.how = 'hover'
      }
      if (!c.how && !c.isLink) {
        await el.click({ timeout: recording ? 3000 : 1500 })
        // A row of views that plays by itself waits while it is pointed at and may move on as the pointer leaves:
        // the pointer goes at once, so the view that was chosen is the one that stays.
        if (keeping && (c.kind === 'tab' || c.kind === 'switch')) await page.mouse.move(2, 2)
        await page.waitForTimeout(450)
        if (page.url().split('#')[0] !== startUrl) {
          // It was a way out of the page, not a menu. Come back and leave the rest alone.
          c.skipped = true
          await page.goto(target, { waitUntil: 'load', timeout: 45000 }).catch(() => {})
          break
        }
        after = await look(el, menu)
        if (responded()) c.how = 'click'
      }
      c.works = !!c.how
      if (keeping) {
        if (c.works) {
          // The pointer off it first: a copy should not hold the look of a button under the pointer.
          if (!menu) await page.mouse.move(2, 2)
          c.state = await page.evaluate(() => window.__mmS.end()).catch(() => null)
          // The page shows another view of the row than the one chosen (a demo that plays its steps moved on,
          // or moved on as the pointer left). Back to the first view and choose it again, up to three times,
          // each a little differently: the pointer gone at once, the pointer left on it while its scene plays,
          // and last the copy taken with the pointer still on it. A copy is only kept of the view that was chosen.
          for (let turn = 0; turn < 3 && c.state && c.state.moved !== undefined; turn++) {
            c.state = null
            const home = firstOf(c.group)
            if (!home) break
            const back = page.locator(`[data-mm-ctlid="${home.id}"]`).first()
            await back.click({ timeout: 1500 }).catch(() => back.evaluate(node => node.click()).catch(() => {}))
            await page.mouse.move(2, 2)
            await page.waitForTimeout(650)
            await page.evaluate(([id, kind]) => window.__mmS.begin(id, kind), [c.id, c.kind])
            await el.click({ timeout: 3000 })
            if (turn === 0) await page.mouse.move(2, 2)
            await page.waitForTimeout(1300)
            if (turn === 1) { await page.mouse.move(2, 2); await page.waitForTimeout(150) }
            c.state = await page.evaluate(ms => window.__mmS.end(ms), turn === 0 ? 400 : 300).catch(() => null)
            if (turn === 2) await page.mouse.move(2, 2)
          }
          if (c.state && c.state.moved !== undefined) c.state = null
          if (c.state?.global) { c.global = true; c.state = null }
          await shootCanvases(page, c.state)
        } else await page.evaluate(() => window.__mmS.cancel()).catch(() => {})
      }
      if (c.works) {
        const group = `${c.kind}${c.order}`
        if (pictured.size < 16 && (c.kind !== 'accordion' || ![...pictured].some(p => p.startsWith(group + '|')))) {
          pictured.add(`${group}|${i}`)
          await mkdir(openDir, { recursive: true })
          c.picture = join(openDir, `${String(c.order).padStart(2, '0')}-${c.kind}-${slugify(c.text, 28) || i}.png`)
          await page.screenshot({ path: c.picture }).catch(() => { delete c.picture })
        }
        if (!menu) c.grew = after.height - before.height
        const lines = after.lines.filter(l => !had.lines.has(l))
        if (lines.length) c.shows = lines.slice(0, 14).join(' / ').slice(0, 700)
        const links = after.links.filter(l => !had.links.has(l))
        if (menu && links.length) c.links = links.slice(0, 60)
        // Put it back the way it was.
        if (c.kind === 'accordion') await el.click({ timeout: 1500 }).catch(() => {})
        if (recording && c.kind === 'accordion') {
          // An item that was open when the page loaded and closed when this one opened: open again.
          await page.waitForTimeout(350)
          const again = await page.evaluate(() => { let n = 0; for (const t of document.querySelectorAll('[data-mm-acc="1"]')) if (!window.__mmS.openFlag(t)) { t.click(); n++ } return n }).catch(() => 0)
          if (again) await page.waitForTimeout(500)
        }
        if (recording && (c.kind === 'tab' || c.kind === 'switch')) {
          // Back to the first view: every copy is the difference from the page as it loads.
          const home = firstOf(c.group)
          if (home) {
            const back = page.locator(`[data-mm-ctlid="${home.id}"]`).first()
            await back.click({ timeout: 1500 }).catch(() => back.evaluate(node => node.click()).catch(() => {}))
            await page.mouse.move(2, 2) // never left resting on the row: one that plays by itself reads that as a pause, and moves on when the pointer leaves
            await page.waitForTimeout(650)
          } else if (c.kind === 'switch' && c.group && !found.clicks.some(x => x !== c && x.group === c.group)) {
            await el.click({ timeout: 1500 }).catch(() => {}) // a single on / off button: off again
            await page.waitForTimeout(500)
          } else stuck.add(c.group)
        }
        if (menu) {
          await page.keyboard.press('Escape').catch(() => {})
          await page.mouse.move(2, 2)
          await page.waitForTimeout(200)
          if (c.how === 'click' && (await look(el, false)).flags !== before.flags) await el.click({ timeout: 1500, force: true }).catch(() => {})
          await page.waitForTimeout(250)
          // A line that is still there once the menu is closed was not the menu's
          // (a headline that rotates, a counter).
          const closed = new Set((await look(el, true)).lines)
          const own = lines.filter(l => !closed.has(l))
          if (own.length) c.shows = own.slice(0, 14).join(' / ').slice(0, 700)
        }
        await page.waitForTimeout(200)
      }
    } catch (e) { c.skipped = true; c.error = String(e?.message || e).split(String.fromCharCode(10))[0].slice(0, 160) }
  }

  if (recording) {
    // Does opening one item close the others? Seen while recording when an item
    // was open from the start; otherwise two of a list are opened to find out.
    const lists = new Map()
    for (const c of found.clicks) if (c.kind === 'accordion' && c.works && c.state && c.group) { if (!lists.has(c.group)) lists.set(c.group, []); lists.get(c.group).push(c) }
    for (const items of [...lists.values()].slice(0, 8)) {
      let exclusive = items.some(c => c.state.exclusive)
      if (!exclusive && items.length >= 2) {
        try {
          const [a, b] = items.map(c => page.locator(`[data-mm-ctlid="${c.id}"]`).first())
          const open = node => node.evaluate(t => window.__mmS.openFlag(t))
          if (!(await open(a))) { await a.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {}); await a.click({ timeout: 1500 }); await page.waitForTimeout(450) }
          if (await open(a)) {
            await b.click({ timeout: 1500 })
            await page.waitForTimeout(600)
            exclusive = !(await open(a))
            for (const node of [b, a]) if (await open(node)) { await node.click({ timeout: 1500 }).catch(() => {}); await page.waitForTimeout(250) }
          }
        } catch {}
      }
      if (exclusive) for (const c of items) c.exclusive = true
    }
    // The buttons inside an open menu: the menu is opened again for each, the button used, and the panel copied as it then is.
    const nested = found.clicks.filter(c => c.kind === 'menu' && c.state?.subs?.length)
    if (nested.length) {
      // Nothing here may leave the page: a button that goes somewhere is stopped at the door.
      const guard = (route) => { const r = route.request(); return r.isNavigationRequest() && r.frame() === page.mainFrame() ? route.abort() : route.continue() }
      await page.route('**/*', guard).catch(() => {})
      let budget = 24
      let left = false
      for (const c of nested) {
        c.state.subStates = []
        const el = page.locator(`[data-mm-ctlid="${c.id}"]`).first()
        // Escape may only step back one level inside the menu, so it is asked more than once, then the close button, then the menu's own button.
        const isOpen = () => page.evaluate(() => window.__mmS.subOpen()).catch(() => false)
        const shut = async () => {
          await page.mouse.move(2, 2).catch(() => {})
          for (let i = 0; i < 3 && await isOpen(); i++) { await page.keyboard.press('Escape').catch(() => {}); await page.waitForTimeout(350) }
          if (!await isOpen()) return
          const x = page.locator('[aria-label*="close" i]:visible').first()
          if (await x.count().catch(() => 0)) await x.click({ timeout: 1500 }).catch(() => {})
          else await el.click({ timeout: 1500, force: true }).catch(() => {})
          await page.waitForTimeout(400)
        }
        for (const sub of c.state.subs) {
          if (budget-- <= 0 || left) break
          try {
            await el.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {})
            await page.mouse.move(2, 2)
            await page.evaluate(([id, kind]) => window.__mmS.begin(id, kind), [c.id, c.kind])
            if (c.how === 'hover') await el.hover({ timeout: 1500, force: true })
            else await el.click({ timeout: 3000 })
            await page.waitForTimeout(450)
            const again = await page.evaluate(() => window.__mmS.end()).catch(() => null)
            // The same buttons in the same order as the first time, or the menu did not come back as it was.
            if (!again?.subs || again.subs.map(s => s.text).join('|') !== c.state.subs.map(s => s.text).join('|')) { await shut(); break }
            await page.locator(`[data-mm-subid="${sub.k}"]`).first().click({ timeout: 2000 })
            await page.waitForTimeout(250)
            if (page.url().split('#')[0] !== startUrl) { left = true; break }
            const got = await page.evaluate(() => window.__mmS.subSnap()).catch(() => null)
            if (got) { await shootCanvases(page, got); c.state.subStates.push({ k: sub.k, text: sub.text, parts: got.parts, css: got.css }) }
          } catch {}
          await shut()
        }
        if (left) break
      }
      await page.unroute('**/*', guard).catch(() => {})
    }
    let assetMap = {}
    if (typeof flags.sections === 'string') { try { assetMap = JSON.parse(await readFile(join(dirname(resolve(flags.sections)), 'assets', 'assets.json'), 'utf8')) } catch {} }
    saved = await saveStates({ outBase, width, prefix, controls: [...found.clicks, ...found.initials], assetMap }).catch(() => null)
  }
  // The copies live in their own file; this record stays small.
  for (const c of found.clicks) { c.recorded = recording ? !!c.state : undefined; delete c.state; delete c.trigger; delete c.tc; delete c.id; delete c.open0 }
  if (menusOnly) found.clicks = found.clicks.filter(c => c.kind === 'menu')

  // A canvas scene is drawn by a script: no code and no file carries it. A
  // still of each one, as this browser drew it, can stand in its place.
  const stills = []
  if (!menusOnly) {
    const stillDir = `${outBase}-canvas`
    await rm(stillDir, { recursive: true, force: true })
    const canvases = await page.evaluate(() => {
      const { sectionOf } = window.__mmProbe
      const seen = new Map()
      const list = []
      for (const el of document.querySelectorAll('canvas')) {
        const order = sectionOf(el) || 0
        const index = (seen.get(order) || 0) + 1 // its place among the section's canvases, drawn or not
        seen.set(order, index)
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        if (!order || r.width < 40 || r.height < 40 || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue
        el.setAttribute('data-mm-canvas', `${order}-${index}`)
        list.push({ order, index, w: Math.round(r.width), h: Math.round(r.height), cls: el.getAttribute('class') || undefined, label: el.getAttribute('aria-label') || undefined })
      }
      // How many canvases each section holds in all: the build's stand-ins are matched by place when the count agrees.
      for (const c of list) c.of = seen.get(c.order)
      return list
    }).catch(() => [])
    // One flat colour packs to almost nothing: the scene was not drawn.
    const flat = (bytes, w, h) => bytes.length < (w * h) / 150 + 400
    for (const c of canvases.slice(0, 24)) {
      const node = page.locator(`[data-mm-canvas="${c.order}-${c.index}"]`)
      try {
        await node.scrollIntoViewIfNeeded({ timeout: 3000 })
        await page.waitForTimeout(900) // a scene starts drawing when it comes into view
        await mkdir(stillDir, { recursive: true })
        const file = join(stillDir, `${String(c.order).padStart(2, '0')}-canvas-${c.index}.png`)
        // The canvas's own pixels, read in the frame the page has just drawn
        // (a WebGL scene reads back empty at any other moment). Nothing that
        // sits over the scene on the live page is in them, and the page is
        // left as it was.
        const own = await node.evaluate(el => new Promise((resolve) => {
          requestAnimationFrame(() => { try { resolve({ url: el.toDataURL('image/png'), w: el.width, h: el.height }) } catch { resolve(null) } })
          setTimeout(() => resolve(null), 1500)
        })).catch(() => null)
        let png = own?.url?.startsWith('data:image/png;base64,') ? Buffer.from(own.url.slice(22), 'base64') : null
        if (png && flat(png, own.w, own.h)) png = null
        if (png) await writeFile(file, png)
        else {
          // The browser would not hand them over (pictures from another site
          // are drawn on it), or they were empty: a picture of that spot of
          // the page instead, with whatever lies over it.
          png = await node.screenshot({ path: file, timeout: 8000 })
          c.shot = true
          c.empty = flat(png, c.w, c.h) ? true : undefined
        }
        // Kept relative to this report, so the capture folder can be moved.
        c.picture = relative(dirname(outBase), file).split(sep).join('/')
        stills.push(c)
      } catch {}
    }
  }

  record = { target: served.shown, probedAt: new Date().toISOString(), width, canvases: stills.length ? stills : undefined, only: menusOnly ? 'menu' : undefined, title: found.title, sections: menusOnly ? [] : found.sections.filter(s => s.order !== 0 || s.reveals || s.looping.length || s.pinned.length || s.videos || s.canvases || s.embeds || s.popups), hovers: found.hovers, clicks: found.clicks, hrefs: found.hrefs }
  await mkdir(dirname(outBase), { recursive: true })
  await writeFile(`${outBase}.json`, JSON.stringify(record, null, 2))
} finally {
  await browser.close()
}

// ── Printed summary ──────────────────────────────────────────────────────────
const name = s => `${String(s.order).padStart(2, '0')} ${String(s.label || '').slice(0, 40)}`.trim()
const sum = key => record.sections.reduce((n, s) => n + (Array.isArray(s[key]) ? s[key].length : s[key] || 0), 0)
const reacting = record.hovers.filter(h => h.changes?.length).length
const opened = (...kinds) => { const all = record.clicks.filter(c => kinds.includes(c.kind)); return `${all.filter(c => c.works).length} of ${all.length}` }
const lines = menusOnly
  ? [
      `Menus of ${served.shown} at ${width} px`,
      `  ${opened('menu')} menu buttons open something`,
      `  ->  ${short(outBase)}.json`
    ]
  : [
      `Behavior of ${served.shown}`,
      `  on scroll: ${sum('reveals')} elements fade or slide in   looping animations: ${sum('looping')}   pinned: ${sum('pinned')}`,
      `  hover: ${reacting} of ${record.hovers.length} buttons and links react`,
      `  open: ${opened('accordion', 'tab', 'switch')} accordion items, tabs and view switches respond   menus: ${opened('menu')} open`,
      `  not code: ${sum('videos')} videos, ${sum('canvases')} canvases, ${sum('embeds')} embeds   carousels: ${sum('carousels')}   forms: ${sum('forms')}`,
      record.canvases?.length ? `  a still of ${record.canvases.length} canvas ${record.canvases.length === 1 ? 'scene' : 'scenes'}, as drawn here${record.canvases.some(c => c.empty) ? ` (${record.canvases.filter(c => c.empty).length} came out empty)` : ''}  ->  ${short(outBase)}-canvas/` : null,
      `  ->  ${short(outBase)}.json`
    ]
const pageWide = record.clicks.filter(c => c.global).length
if (recording && pageWide) lines.splice(lines.length - 1, 0, `  ${pageWide} of them change the whole page (a color theme, a language): not copied, and not asked of the build`)
if (recording) lines.splice(lines.length - 1, 0, saved ? `  kept for the build: what ${saved.controls} of them show once used, as markup with its styles (${Math.round(saved.size / 1024)} KB, ${saved.files} pictures)  ->  ${short(saved.file)}` : '  nothing to keep for the build: no control changed the page when used')

if (typeof flags.against === 'string') {
  const live = JSON.parse(await readFile(flags.against, 'utf8'))
  const mine = new Map(record.sections.map(s => [s.order, s]))
  const norm = t => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim()
  // Interactive controls are operated; presence-only items are counted but
  // not operated; effects describe motion and are optional.
  const tally = { works: { checks: 0, gaps: [] }, presence: { checks: 0, gaps: [] }, effects: { checks: 0, gaps: [] } }
  const check = (type, failed, text) => { tally[type].checks++; if (failed) tally[type].gaps.push(text) }
  const css = p => p.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
  for (const l of live.sections) {
    const b = mine.get(l.order) || { reveals: 0, looping: [], pinned: [], videos: 0, canvases: 0, embeds: 0, carousels: 0, details: 0, expanders: 0, tabs: 0, forms: 0 }
    const at = l.order === 0 ? 'outside the sections (an overlay or a bar the page adds around them)' : name(l)
    if (l.reveals >= 3) check('effects', b.reveals < Math.ceil(l.reveals / 3), `${at}: ${l.reveals} elements fade or slide in on scroll on the live page, ${b.reveals} in the build`)
    for (const n of l.looping) check('effects', !b.looping.includes(n) && b.looping.length < l.looping.length, `${at}: looping animation "${n}" does not run (the build has ${b.looping.length ? b.looping.join(', ') : 'none'})`)
    if (l.pinned.length) check('effects', b.pinned.length < l.pinned.length, `${at}: ${l.pinned.length} element${l.pinned.length > 1 ? 's stay' : ' stays'} in view while scrolling on the live page (${l.pinned.slice(0, 3).join('; ')}), ${b.pinned.length} in the build`)
    if (l.canvases) check('effects', b.canvases < l.canvases, `${at}: ${l.canvases} canvas scene(s) on the live page: not code, needs a stand-in or the original script`)
    if (l.carousels || b.carousels) check('presence', b.carousels !== l.carousels, `${at}: ${l.carousels} carousel(s) on the live page, ${b.carousels} in the build (presence only; not operated)`)
    if (l.videos || b.videos) check('presence', b.videos !== l.videos, `${at}: ${l.videos} video(s) on the live page, ${b.videos} in the build (presence only; not played)`)
    if (l.embeds || b.embeds) check('presence', b.embeds !== l.embeds, `${at}: ${l.embeds} embed(s) on the live page, ${b.embeds} in the build (presence only; not interacted with)`)
    if (l.forms || b.forms) check('presence', b.forms !== l.forms, `${at}: ${l.forms} form(s) on the live page, ${b.forms} in the build (presence only; not submitted)`)
  }
  const buildHover = new Map(record.hovers.map(h => [`${h.order}|${norm(h.text)}`, h]))
  for (const h of live.hovers) {
    if (!h.changes?.length) continue
    const b = buildHover.get(`${h.order}|${norm(h.text)}`)
    if (!b) continue
    const to = h.to ? Object.entries(h.to).slice(0, 3).map(([p, v]) => `${css(p)}: ${v}`).join('; ') : ''
    const inside = h.inner?.length ? `inside it, ${h.inner.map(i => `${i.el} changes to ${css(i.prop)}: ${i.to}`).join('; ')}` : (h.changes.includes('inner parts') ? 'something inside it changes' : '')
    check('effects', !b.changes?.length, `${String(h.order).padStart(2, '0')}: hovering "${h.text}" does nothing in the build (on the live page ${to ? `it changes to ${to}${Object.keys(h.to).length > 3 ? ', ...' : ''}${inside ? `; ${inside}` : ''}` : inside || `it changes ${h.changes.join(', ')}`})`)
  }
  // Accordions, tabs and menus: one check per kind per section. It passes when
  // everything that opens on the live page opens in the build.
  // Addresses compared without the site in front: the build may write them in full.
  const bare = h => String(h || '').replace(/^https?:\/\/[^/]+/i, '').replace(/\/$/, '') || '/'
  const mineHrefs = new Set((record.hrefs || []).map(bare))
  const pairKey = c => `${c.order}|${c.kind}|${norm(c.text)}`
  const mineByKey = new Map(record.clicks.map(c => [pairKey(c), c]))
  const groupsLive = new Map()
  // A control outside every section (a floating help button, a chat bubble) is not in the capture, so the build is not asked for it.
  const outside = live.clicks.filter(c => c.works && !c.global && c.order === 0)
  for (const c of live.clicks) {
    if (!c.works || c.global || c.order === 0) continue
    const k = `${c.order}|${c.kind}`
    if (!groupsLive.has(k)) groupsLive.set(k, [])
    groupsLive.get(k).push(c)
  }
  const plural = { accordion: 'accordion items', tab: 'tabs', menu: 'menus', switch: 'view switches' }
  const missingMarkup = { accordion: 'an expandable button or <details>', tab: 'role="tab"', menu: 'a button with aria-expanded or aria-haspopup', switch: 'a row of buttons with one marked as current' }
  for (const [k, items] of groupsLive) {
    const [order, kind] = k.split('|')
    const sameLive = live.clicks.filter(x => String(x.order) === order && x.kind === kind)
    const sameMine = record.clicks.filter(x => String(x.order) === order && x.kind === kind)
    const dead = []
    for (const c of items) {
      const b = mineByKey.get(pairKey(c)) || sameMine[sameLive.indexOf(c)]
      // Responding is not enough: a flag that flips while nothing appears is not a menu.
      let empty = ''
      if (b?.works) {
        if (c.links?.length >= 2 && (b.links?.length || 0) < Math.ceil(c.links.length / 2)) empty = `it responds in the build, but shows ${b.links?.length || 0} of the ${c.links.length} links; `
        else if (kind === 'menu' && !c.links?.length && c.shows && !b.shows && !b.links?.length) empty = 'it responds in the build, but nothing new is shown; '
        else if (kind !== 'menu' && c.grew >= 8 && !(b.grew >= 4)) empty = 'its state changes in the build, but nothing opens (the section does not get taller: the open-state styles are missing); '
        if (!empty) continue
      }
      const why = empty || (b?.skipped ? `could not be tried in the build (${b.error || 'it could not be clicked'}); ` : '')
      const what = c.links?.length
        ? `shows ${c.links.length} links: ${c.links.slice(0, 4).map(l => l.split(' -> ')[0] || l.split(' -> ')[1]).join(', ')}${c.links.length > 4 ? ', ...' : ''}`
        : c.shows ? `shows "${c.shows.slice(0, 90)}${c.shows.length > 90 ? '...' : ''}"` : 'opens (its content is already in the capture, hidden)'
      // A panel that is in the build's markup, hidden, is to be shown, not built again.
      const there = c.links?.length ? c.links.filter(l => mineHrefs.has(bare(l.split(' -> ')[1]))).length : 0
      const hint = !c.links?.length ? '' : there >= Math.ceil(c.links.length / 2) ? `; ${there} of these links are already in the build's markup, hidden: show that panel, or reuse those links, instead of typing them again` : '; the panel is not in the capture: build it from the record'
      dead.push(`"${c.text || '(icon)'}" (${why}${b ? `on ${c.how}, the live page ${what}` : `not in the build as ${missingMarkup[kind]}; on ${c.how}, the live page ${what}`}${hint})`)
    }
    check('works', dead.length > 0, `${String(order).padStart(2, '0')}: ${dead.length} of ${items.length} ${plural[kind]} do not open as on the live page: ${dead.slice(0, 4).join('; ')}${dead.length > 4 ? `; and ${dead.length - 4} more` : ''}`)
  }
  const checks = tally.works.checks + tally.presence.checks + tally.effects.checks
  const gaps = [...tally.works.gaps, ...tally.presence.gaps, ...tally.effects.gaps]
  await writeFile(`${outBase}.gaps.json`, JSON.stringify({ against: flags.against, checks, gaps, works: tally.works, presence: tally.presence, effects: tally.effects }, null, 2))
  const said = (label, part, parts, todo) => part.checks === 0 ? [] : [
    '',
    part.gaps.length ? `${label}: ${part.checks - part.gaps.length} of ${part.checks} match the live page (${parts}). ${todo}` : `${label}: all ${part.checks} match the live page (${parts}).`,
    ...part.gaps.map(g => `  - ${g}`)
  ]
  const at = menusOnly ? ` at ${width} px` : ''
  lines.push(
    ...said(`Interactive controls${at}`, tally.works, menusOnly ? 'menus' : 'accordions, tabs, view switches and menus (operated by the check)', 'Wire these:'),
    ...said(`Presence only${at}`, tally.presence, 'carousels, forms, videos and embeds (counted, not operated)', 'Review missing elements; their behavior needs a manual check:'),
    ...said('Effects', tally.effects, 'scroll-in, looping animations, pinned elements, hover', 'Optional, the page is complete without them:')
  )
  if (outside.length) lines.push('', `Not counted: ${outside.length} control${outside.length > 1 ? 's' : ''} outside the captured sections (${outside.slice(0, 3).map(c => `"${c.text || '(icon)'}"`).join(', ')}${outside.length > 3 ? ', ...' : ''}), added by the page around them. Build ${outside.length > 1 ? 'them' : 'it'} only if the user wants ${outside.length > 1 ? 'them' : 'it'}: the record has what ${outside.length > 1 ? 'each' : 'it'} showed.`)
  if (checks === 0) lines.push('', `Nothing to check${at} on the live page.`)
  const liveBase = String(flags.against).replace(/\.json$/i, '')
  if (tally.works.gaps.some(g => / (accordion items|tabs|menus|view switches) do not open/.test(g))) lines.push('', `  What each one shows when opened (text, link lists): ${short(liveBase)}.json`, `  How each one looks open on the live page: ${short(liveBase)}-open/`, `  How yours look open, to compare by eye: ${short(outBase)}-open/`)
}
console.log(lines.join('\n'))
