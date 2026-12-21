// states.mjs - what each menu, tab, accordion item and view switch looks like once it is used.
//
// behavior.mjs opens every one of them on the live page. While one is open, the
// parts of the page that changed are copied out with their styles written in
// place, so a copy depends on no stylesheet and no script of the page.
// assemble.mjs puts the copies next to the build, and runtime/behavior.js shows
// them when the same control is used there: the first pass answers to clicks
// and hovers with nothing wired by hand.
//
// A copy is a still of one width: what was on screen when it was taken. A
// control inside a copy that was itself recorded keeps working; the rest of it
// is markup.
import { createHash } from 'node:crypto'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readLimited, safeRequest } from './lib.mjs'

// Runs in the page. Needs window.__mmProbe (the sections) from behavior.mjs.
export function installStates (prefix) {
  const SKIP = new Set(['script', 'style', 'link', 'template', 'noscript', 'meta', 'title', 'base', 'head'])
  const SVGNS = 'http://www.w3.org/2000/svg'
  const XHTML = 'http://www.w3.org/1999/xhtml'
  const { groups } = window.__mmProbe
  const kids = el => [...el.children].filter(c => !SKIP.has(c.localName) && !c.hasAttribute('data-mm-def'))
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const rootMap = new Map()
  for (const g of groups) g.els.forEach((el, k) => { if (!rootMap.has(el)) rootMap.set(el, [g.order, k]) })

  // What a tag looks like with no styles of the page: only what differs is written.
  const frame = document.createElement('iframe')
  frame.setAttribute('data-mm-def', '')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:20px;height:20px;border:0;visibility:hidden;pointer-events:none'
  document.body.append(frame)
  const fdoc = frame.contentDocument
  const fsvg = fdoc.createElementNS(SVGNS, 'svg')
  fdoc.body.append(fsvg)
  const mapOf = (el) => {
    const m = new Map()
    try { for (const [k, v] of el.computedStyleMap()) m.set(k, Array.isArray(v) ? v.map(String).join(', ') : String(v)) } catch {}
    return m
  }
  const DEF = new Map()
  const defaultsFor = (el) => {
    const svg = el.namespaceURI === SVGNS
    const tag = el.localName
    // A link is styled as one only with an address, an input by its type, a summary inside its details.
    const link = !svg && (tag === 'a' || tag === 'area') && el.hasAttribute('href')
    const type = !svg && tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : ''
    const key = (svg ? 'svg:' : '') + tag + (link ? ':link' : '') + (type ? ':' + type : '')
    if (!DEF.has(key)) {
      try {
        const x = svg ? fdoc.createElementNS(SVGNS, tag) : fdoc.createElement(tag)
        if (link) x.setAttribute('href', '#')
        if (type) x.setAttribute('type', type)
        let top = x
        if (!svg && tag === 'summary') { top = fdoc.createElement('details'); top.append(x) }
        ;(svg && tag !== 'svg' ? fsvg : fdoc.body).append(top)
        DEF.set(key, mapOf(x))
        top.remove()
      } catch { DEF.set(key, new Map()) }
    }
    return DEF.get(key)
  }
  const spanDef = (() => { const x = fdoc.createElement('span'); fdoc.body.append(x); const m = mapOf(x); x.remove(); return m })()
  const INHERITED = new Set(('color font-family font-size font-style font-weight font-stretch font-variant-caps font-variant-ligatures font-variant-numeric font-variant-east-asian font-variant-alternates font-variant-position font-variant-emoji font-feature-settings font-variation-settings font-kerning font-optical-sizing font-synthesis-weight font-synthesis-style font-synthesis-small-caps font-size-adjust line-height letter-spacing word-spacing text-align text-align-last text-indent text-transform white-space-collapse text-wrap-mode text-wrap-style visibility cursor list-style-type list-style-position list-style-image direction writing-mode word-break overflow-wrap hyphens tab-size text-shadow -webkit-text-fill-color -webkit-text-stroke-color -webkit-text-stroke-width fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity text-rendering -webkit-font-smoothing quotes caret-color accent-color color-scheme pointer-events border-collapse border-spacing caption-side empty-cells orphans widows text-decoration-skip-ink text-underline-offset text-underline-position paint-order clip-rule shape-rendering text-anchor dominant-baseline image-rendering text-size-adjust -webkit-tap-highlight-color text-emphasis-color text-emphasis-style text-emphasis-position line-break hanging-punctuation text-justify text-spacing-trim text-autospace font-palette math-style math-depth math-shift print-color-adjust color-interpolation color-interpolation-filters color-rendering marker-start marker-mid marker-end user-select speak interpolate-size').split(' '))
  // Left out: one of each pair of names for the same side, motion (a copy is a still), and geometry that is an attribute.
  const DROP = /(^|-)(block|inline)(-|$)|^transition|^animation|^view-timeline|^scroll-timeline|^timeline-scope|^d$|^will-change$|^-webkit-locale$|^app-region$|^anchor-|^position-(anchor|try|visibility|area)|^view-transition|^border-(start|end)-(start|end)-radius$|^--/
  const FLOAT_STRIP = new Set(['position', 'top', 'left', 'right', 'bottom', 'transform', 'translate', 'margin-top', 'margin-left', 'margin-right', 'margin-bottom', 'z-index', 'opacity', 'visibility', 'scale'])
  // Inside a drawing only what paints it: its geometry is in its attributes.
  const SVG_PROPS = ['display', 'visibility', 'opacity', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'color', 'transform', 'transform-origin', 'transform-box', 'clip-path', 'clip-rule', 'mask', 'filter', 'mix-blend-mode', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'stop-color', 'stop-opacity', 'vector-effect', 'paint-order']
  const PSEUDO_PROPS = 'content display position top right bottom left width height min-width min-height max-width max-height margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left background-color background-image background-size background-position background-repeat background-clip border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius box-shadow opacity transform translate rotate scale color font-family font-size font-weight line-height letter-spacing z-index mask-image mask-size mask-position mask-repeat filter backdrop-filter flex-grow flex-shrink flex-basis align-self pointer-events clip-path vertical-align white-space text-transform text-decoration-line float object-fit overflow-x overflow-y box-sizing aspect-ratio outline-style outline-width outline-color mix-blend-mode'.split(' ')
  const TWEAK = /^(color|background-color|background-image|opacity|transform|rotate|scale|translate|box-shadow|fill|stroke|border-(top|right|bottom|left)-color|text-decoration-line|text-decoration-color|filter|outline-color|outline-style|outline-width)$/
  const LIMIT = 1400
  let pseudoN = 0
  let canvasN = 0

  // One element and what is inside it, as [tag, svg?, attributes, style, children]: markup that carries its own styles.
  function snap (root, opts = {}) {
    const css = []
    const canvases = []
    const uses = new Set()
    let count = 0
    let over = false
    const walk = (el, parentMap, isRoot) => {
      const tag = el.localName
      if (SKIP.has(tag) || el.hasAttribute('data-mm-def')) return null
      if (el.namespaceURI !== SVGNS && el.namespaceURI !== XHTML) return null
      if (tag === 'source' && el.parentElement?.localName === 'picture') return null
      if (++count > LIMIT) { over = true; return null }
      const svg = el.namespaceURI === SVGNS
      const inner = svg && tag !== 'svg'
      const map = mapOf(el)
      const def = defaultsFor(el)
      const hidden = !inner && map.get('display') === 'none'
      const decl = []
      if (hidden) decl.push('display:none')
      else if (inner) {
        for (const k of SVG_PROPS) {
          const v = map.get(k)
          if (v === undefined || (k === 'transform' && el.hasAttribute('transform'))) continue
          if (INHERITED.has(k) ? v !== parentMap.get(k) : v !== def.get(k)) decl.push(`${k}:${v}`)
        }
      } else {
        // A height a script wrote in pixels to fit the content: written as "auto", so the copy fits its text at any width.
        let autoHeight = false
        const inline = el.getAttribute('style') || ''
        if (/height/i.test(inline) && /px$/.test(map.get('height') || '') && el.childNodes.length) {
          const was = el.getBoundingClientRect().height
          const keep = [el.style.getPropertyValue('height'), el.style.getPropertyPriority('height')]
          el.style.setProperty('height', 'auto', 'important')
          autoHeight = Math.abs(el.getBoundingClientRect().height - was) <= 1
          if (keep[0]) el.style.setProperty('height', keep[0], keep[1])
          else el.style.removeProperty('height')
        }
        for (const [k, v] of map) {
          if (DROP.test(k)) continue
          if (isRoot && opts.float && FLOAT_STRIP.has(k)) continue
          if (autoHeight && k === 'height') continue
          const d = def.get(k)
          if (INHERITED.has(k)) {
            // Written when it differs from its parent, and always where the tag has a look of its own (a link's color, a button's font).
            const own = d !== undefined && d !== spanDef.get(k)
            if (isRoot ? v !== d || own : v !== parentMap.get(k) || own) decl.push(`${k}:${v}`)
          } else if (v !== d) decl.push(`${k}:${v}`)
        }
        // A line style with no width written falls back to the browser's 3 px: the width goes with it.
        for (const side of ['top', 'right', 'bottom', 'left']) if (decl.some(d => d.startsWith(`border-${side}-style:`)) && !decl.some(d => d.startsWith(`border-${side}-width:`))) decl.push(`border-${side}-width:${map.get(`border-${side}-width`) || '0px'}`)
        if (decl.some(d => d.startsWith('outline-style:')) && !decl.some(d => d.startsWith('outline-width:'))) decl.push(`outline-width:${map.get('outline-width') || '0px'}`)
        if (isRoot && opts.float) decl.push('position:relative')
      }
      const attrs = {}
      for (const a of el.attributes) {
        const n = a.name
        if (n === 'class' || n === 'style' || n === 'srcset' || n === 'sizes' || n === 'loading' || n === 'nonce' || n === 'integrity' || n === 'hidden' || n === 'action' || n === 'formaction' || n === 'autofocus' || n === 'inert' || n === 'popover' || n === 'srcdoc' || n.startsWith('on') || n.startsWith('xmlns')) continue
        // No address that runs code comes along, whatever attribute it sits in.
        if (/^(javascript|vbscript|data:text\/html)/i.test(a.value.replace(/[\s\u0000-\u001f]+/g, ''))) continue
        if (n === 'value' && tag === 'input' && el.type === 'hidden') continue
        if (n.startsWith('data-mm-')) { if (n === 'data-mm-ctlid') attrs['data-mm-ctl'] = a.value; else if (n === 'data-mm-subid') attrs['data-mm-sub'] = a.value; continue }
        let v = a.value
        if (n === 'href' && (tag === 'a' || tag === 'area') && !svg) { if (!v.startsWith('#') && typeof el.href === 'string' && el.href) v = el.href } else if (n === 'src' && !svg) v = el.currentSrc || el.src || v
        else if (n === 'poster' && v) { try { v = new URL(v, location.href).href } catch {} } else if ((n === 'href' || n === 'xlink:href') && svg) {
          if (tag === 'use' && v.startsWith('#')) uses.add(v.slice(1))
          else if (tag === 'image' && v) { try { v = new URL(v, location.href).href } catch {} }
        }
        attrs[n] = v
      }
      if (tag === 'input') {
        if (!el.hasAttribute('value') && el.value && el.type !== 'password') attrs.value = el.value
        if (el.checked) attrs.checked = ''
      }
      if (tag === 'img' && !attrs.src && el.currentSrc) attrs.src = el.currentSrc
      if (!hidden && !svg) {
        for (const ps of ['::before', '::after']) {
          const cs = getComputedStyle(el, ps)
          if (!cs.content || cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') continue
          const base = getComputedStyle(fdoc.body, ps)
          const rules = []
          for (const p of PSEUDO_PROPS) { const v = cs.getPropertyValue(p); if (v && v !== base.getPropertyValue(p)) rules.push(`${p}:${v}`) }
          for (const side of ['top', 'right', 'bottom', 'left']) if (rules.some(d => d.startsWith(`border-${side}-style:`)) && !rules.some(d => d.startsWith(`border-${side}-width:`))) rules.push(`border-${side}-width:${cs.getPropertyValue(`border-${side}-width`) || '0px'}`)
          if (rules.some(d => d.startsWith('outline-style:')) && !rules.some(d => d.startsWith('outline-width:'))) rules.push(`outline-width:${cs.getPropertyValue('outline-width') || '0px'}`)
          if (!attrs['data-mm-ps']) attrs['data-mm-ps'] = `${prefix}${++pseudoN}`
          css.push(`[data-mm-ps="${attrs['data-mm-ps']}"]${ps}{${rules.join(';')}}`)
        }
      }
      if (tag === 'canvas' && !hidden) {
        const id = ++canvasN
        el.setAttribute('data-mm-snapcv', String(id))
        canvases.push(id)
        const r = el.getBoundingClientRect()
        return ['img', 0, { 'data-mm-still': '', alt: '', width: String(Math.round(r.width)), height: String(Math.round(r.height)), src: `mm-canvas:${id}` }, decl.join(';'), 0]
      }
      const out = [tag, svg ? 1 : 0, Object.keys(attrs).length ? attrs : 0, decl.join(';'), 0]
      if (hidden) return out
      const inside = []
      if (tag === 'textarea') { if (el.value) inside.push(el.value) } else {
        for (const n of el.childNodes) {
          if (n.nodeType === 3) { if (typeof inside[inside.length - 1] === 'string') inside[inside.length - 1] += n.nodeValue; else inside.push(n.nodeValue) } else if (n.nodeType === 1) { const c = walk(n, map, false); if (c) inside.push(c) }
          if (over) break
        }
      }
      if (inside.length) out[4] = inside
      return out
    }
    const node = walk(root, new Map(), true)
    // A drawing that points at a symbol kept elsewhere on the page: the symbol comes along.
    if (node && !over && root.namespaceURI === XHTML) {
      const extra = []
      for (const id of uses) {
        const target = document.getElementById(id)
        if (!target || target.namespaceURI !== SVGNS || root.contains(target) || extra.length >= 24) continue
        const c = walk(target, new Map(), false)
        if (c) extra.push(c)
      }
      if (extra.length) (node[4] || (node[4] = [])).push(['svg', 1, { 'aria-hidden': 'true', width: '0', height: '0' }, 'position:absolute;width:0;height:0;overflow:hidden', extra])
    }
    return { node, css: css.join('\n'), canvases, count, over }
  }

  // Where an element is: counted from its section's root, and from the control, the two ways the build finds the same one.
  let round = 0
  let stamped = []
  const pre = el => !!el && !!el.__mmB && el.__mmB.r === round
  const shown = (el) => {
    if (!el.isConnected) return false
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  }
  function stamp (vis) {
    round++
    stamped = []
    const visit = (el, parent, index) => {
      el.__mmB = { r: round, p: parent, i: index, s: vis ? shown(el) : true, c: 0 }
      stamped.push(el)
      if (el.namespaceURI === SVGNS) return
      const list = kids(el)
      el.__mmB.c = list.length
      for (let k = 0; k < list.length; k++) visit(list[k], el, k)
    }
    visit(document.body, null, 0)
  }
  const STATEFUL = /^(aria-(expanded|selected|hidden|current|pressed|checked|activedescendant|controls|labelledby|describedby)|data-(state|open|closed|hidden|active|selected|starting-style|ending-style|panel-open|index|orientation|highlighted|pressed|popup-open|mm-.*)|tabindex|style|class|hidden|inert)$/
  function chain (el) {
    const steps = []
    let n = el
    while (n && !rootMap.has(n)) {
      if (!pre(n) || n === document.body) return null
      steps.unshift([n.localName, n.__mmB.i])
      n = n.__mmB.p
    }
    return n ? { root: n, steps } : null
  }
  function locate (el, trigger) {
    if (!pre(el)) return null
    const c = chain(el)
    if (!c) return null
    const [order, root] = rootMap.get(c.root)
    const out = { order, root, steps: c.steps, tag: el.localName, k: el.namespaceURI === SVGNS ? undefined : el.__mmB.c }
    if (el.id) out.id = el.id
    const sig = []
    for (const a of el.attributes) if (!STATEFUL.test(a.name) && a.name !== 'id' && a.value.length <= 60 && /^(role|name|aria-|data-)/.test(a.name)) sig.push([a.name, a.value])
    if (sig.length) out.sig = sig.slice(0, 4)
    if (trigger && pre(trigger)) {
      const up = []
      for (let p = trigger; p && pre(p); p = p.__mmB.p) up.push(p)
      const down = []
      let n = el
      let hop = -1
      while (n && pre(n)) { hop = up.indexOf(n); if (hop >= 0) break; down.unshift([n.localName, n.__mmB.i]); n = n.__mmB.p }
      if (hop >= 0 && hop <= 14) out.rel = { up: hop, steps: down }
    }
    return out
  }
  const depth = (el) => { let d = 0; for (let p = el; p; p = p.parentElement) d++; return d }
  const sizeOf = el => el.getElementsByTagName('*').length + 1
  const openFlag = t => t.getAttribute('aria-expanded') === 'true' || (t.localName === 'summary' && !!t.closest('details')?.open)

  // The item an accordion button belongs to: as far up as no other item's button is inside.
  function accGroup (t) {
    if (t.localName === 'summary' && t.parentElement?.localName === 'details') return t.parentElement
    const section = chain(t)?.root
    const lone = !section || section.querySelectorAll('[data-mm-acc]').length <= 1
    if (lone) {
      const panel = t.getAttribute('aria-controls') ? document.getElementById(t.getAttribute('aria-controls')) : null
      if (!panel) return t
      let a = t
      while (a && !a.contains(panel)) a = a.parentElement
      return a && a !== document.body && !rootMap.has(a) && sizeOf(a) <= 500 ? a : t
    }
    let g = t
    while (g.parentElement && g.parentElement !== document.body && !rootMap.has(g.parentElement) && g.parentElement.querySelectorAll('[data-mm-acc]').length <= 1 && sizeOf(g.parentElement) <= 500) g = g.parentElement
    return g
  }

  // Parts of the page that change by themselves (a clock, a rotating word) are not what a click did.
  const noisy = new WeakMap()
  async function idle (ms) {
    const seen = []
    const o = new MutationObserver(list => seen.push(...list))
    o.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    await sleep(ms)
    o.disconnect()
    for (const m of seen) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement
      if (t && !/^data-mm-/.test(m.attributeName || '')) noisy.set(t, (noisy.get(t) || 0) + 1)
    }
  }
  const SIG = ['opacity', 'color', 'backgroundColor', 'transform', 'translate', 'scale', 'rotate', 'filter', 'visibility', 'display', 'borderTopColor', 'boxShadow', 'clipPath']
  const sigOf = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); let s = `${Math.round(r.width)}x${Math.round(r.height)}`; for (const p of SIG) s += '|' + cs[p]; return s }
  const scan = (scope) => {
    const out = new Map()
    if (!scope) return out
    let n = 0
    for (const el of scope.querySelectorAll('*')) { if (++n > 4000) break; if (pre(el) && !SKIP.has(el.localName)) out.set(el, sigOf(el)) }
    return out
  }
  const place = (el, trigger) => {
    const r = el.getBoundingClientRect()
    const t = trigger.getBoundingClientRect()
    let fixed = false
    for (let p = el; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') fixed = true
    for (let p = trigger; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') fixed = true }
    return { rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], trig: [Math.round(t.left), Math.round(t.top), Math.round(t.width), Math.round(t.height)], vw: innerWidth, vh: innerHeight, fixed, full: r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.85, z: Number(getComputedStyle(el).zIndex) || 0 }
  }

  let cur = null
  async function begin (id, kind) {
    stamp(true)
    const trigger = document.querySelector(`[data-mm-ctlid="${id}"]`)
    const section = trigger ? chain(trigger)?.root || null : null
    const scope = !trigger ? null : kind === 'menu' ? trigger.closest('header, nav, [role="banner"], [role="navigation"]') || trigger.parentElement : section
    cur = { id, kind, trigger, scope, watch: null, acc: new Map(), muts: [], drift: new Set(), base: new Map(), noise: new Set() }
    // First let the page come to rest after the last control was put back.
    const gate = []
    const og = new MutationObserver((list) => { for (const m of list) if (!/^data-mm-/.test(m.attributeName || '')) gate.push(m) })
    og.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    const g0 = performance.now()
    let seen = -1
    let rest = 0
    while (performance.now() - g0 < 1500) {
      await sleep(100)
      if (gate.length === seen) { rest += 100; if (rest >= 300) break } else { rest = 0; seen = gate.length }
    }
    og.disconnect()
    if (trigger && kind === 'menu') cur.watch = [trigger, ...trigger.querySelectorAll('*')].slice(0, 30).map(el => ({ el, map: mapOf(el), attrs: Object.fromEntries([...el.attributes].map(a => [a.name, a.value])) }))
    if (kind === 'accordion') for (const t of document.querySelectorAll('[data-mm-acc]')) cur.acc.set(t, openFlag(t))
    // Looked at twice: what differs with nothing done to the page moves by itself.
    const first = scan(scope)
    await sleep(140)
    cur.base = scan(scope)
    for (const [el, s] of cur.base) if (first.get(el) !== s) cur.drift.add(el)
    const state = cur
    cur.obs = new MutationObserver((list) => { for (const m of list) state.muts.push(m) })
    cur.obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
  }
  function cancel () { try { cur?.obs?.disconnect() } catch {} cur = null }

  // Whether a tab or a view button is the chosen one: said on itself or on the item around it.
  const chosen = (node) => {
    const has = (el, name) => el.hasAttribute(name) && el.getAttribute(name) !== 'false'
    for (let p = node, hop = 0; p && hop < 3; p = p.parentElement, hop++) {
      if (has(p, 'aria-current') || p.getAttribute('aria-pressed') === 'true' || p.getAttribute('aria-selected') === 'true' || p.getAttribute('aria-checked') === 'true' || /^(active|on|checked|selected|current)$/i.test(p.getAttribute('data-state') || '') || has(p, 'data-active') || has(p, 'data-selected') || has(p, 'data-current')) return true
      if (hop < 2 && /(^|[\s_-])(is-)?(active|selected|current)([\s_-]|$)/i.test(typeof p.className === 'string' ? p.className : '')) return true
    }
    return false
  }
  // cap: the longest this may wait, for a row that moves on by itself.
  async function end (cap) {
    if (!cur) return null
    const state = cur
    const { kind, trigger, scope, muts } = state
    // Wait until the page stops changing: a panel that types its text out is copied once it is done.
    const isNoisy = (el) => { for (let p = el; p; p = p.parentElement) if ((noisy.get(p) || 0) >= 2 || state.noise.has(p)) return true; return false }
    const own = (m) => { const t = m.target.nodeType === 1 ? m.target : m.target.parentElement; return !!t && !isNoisy(t) }
    // A tab or a view often plays a short scene when it is chosen: its copy is taken once the scene has run.
    const max = Math.min(cap || 1e9, kind === 'menu' ? 1600 : kind === 'accordion' ? 3500 : 6500)
    const calm = kind === 'tab' || kind === 'switch' ? 1400 : 600
    const t0 = performance.now()
    // A row of tabs or views that moves on by itself (a demo that plays its steps): once the mark has left
    // the one that was chosen, the page shows another view, and a copy now would be of that one.
    const held = (kind === 'tab' || kind === 'switch') && !!trigger && chosen(trigger)
    let last = -1
    let still = 0
    while (performance.now() - t0 < max) {
      await sleep(150)
      if (held && trigger.isConnected && !chosen(trigger)) {
        state.obs.disconnect()
        cur = null
        return { moved: Math.round(performance.now() - t0) }
      }
      const n = muts.filter(own).length
      if (n === last) { still += 150; if (still >= calm) break } else { still = 0; last = n }
    }
    muts.push(...state.obs.takeRecords())
    state.obs.disconnect()
    cur = null
    if (!trigger || !trigger.isConnected || !pre(trigger)) return null
    // The same test at the moment of the copy, for a row whose clock does not start at the click: when another
    // button of the row is the chosen one and this one is not, the page is not showing this one's view.
    if ((kind === 'tab' || kind === 'switch') && !chosen(trigger)) {
      let box = trigger.parentElement
      for (let hop = 0; box && box !== document.body && hop < 5; hop++, box = box.parentElement) {
        const others = [...box.querySelectorAll('[data-mm-ctlid]')].filter(x => x !== trigger)
        if (!others.length) continue
        if (others.some(chosen)) return { moved: 0 }
        break
      }
    }
    // A color theme, a language: it changes the page itself, and a copy of one section cannot.
    if (kind !== 'menu' && muts.some(m => m.type === 'attributes' && (m.target === document.documentElement || m.target === document.body) && !/^data-mm-/.test(m.attributeName || ''))) return { global: true }
    const holds = el => el === trigger || el.contains(trigger)
    const inScope = el => !!scope && (scope === el || scope.contains(el))
    const svgRoot = (t) => { let e = t; while (e && !pre(e)) e = e.parentElement; return e && e.namespaceURI === SVGNS ? e : null }

    const changed = new Set() // what a script touched, or what came into or went out of view
    const styled = new Set() // what only looks different
    const added = new Set()
    const removed = []
    for (const m of muts) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement
      if (!t || (t.closest && t.closest('[data-mm-def]'))) continue
      if (m.type !== 'childList') {
        if (/^data-mm-/.test(m.attributeName || '')) continue
        if (pre(t)) { if (t.isConnected) changed.add(t) } else if (t.namespaceURI === SVGNS) { const s = svgRoot(t); if (s && s.isConnected) changed.add(s) }
        continue
      }
      if (t.namespaceURI === SVGNS) { const s = pre(t) ? t : svgRoot(t); if (s && s.isConnected) changed.add(s); continue }
      let text = false
      for (const n of m.addedNodes) {
        if (n.nodeType === 3) text = true
        else if (n.nodeType === 1 && !SKIP.has(n.localName) && n.isConnected) { if (pre(n)) { if (pre(t)) changed.add(t) } else added.add(n) }
      }
      for (const n of m.removedNodes) {
        if (n.nodeType === 3) text = true
        else if (n.nodeType === 1 && pre(n) && !n.isConnected) removed.push({ node: n, parent: t })
      }
      if (text && pre(t) && t.isConnected) changed.add(t)
    }
    for (const el of stamped) if (el.isConnected && shown(el) !== el.__mmB.s) changed.add(el)
    for (const [el, s] of state.base) if (el.isConnected && !state.drift.has(el) && !changed.has(el) && sigOf(el) !== s) styled.add(el)

    // Buttons inside what a menu opened (a group that unfolds, a list that slides in) are tried
    // afterwards, one by one. Marked here, so every copy of the panel carries the mark.
    const subs = []
    const parts = []
    for (const old of document.querySelectorAll('[data-mm-subid]')) old.removeAttribute('data-mm-subid')
    if (kind === 'menu') {
      const panels = [...changed].filter(el => pre(el) && !el.__mmB.s && shown(el) && !holds(el))
      for (const a of added) if (a.isConnected && !a.contains(trigger)) panels.push(a)
      const CLOSE = /close|dismiss|schlie|cerrar|fermer|chiudi|sluit|fechar|×|✕/i
      for (const root of panels) {
        for (const b of root.querySelectorAll('button, [role="button"], summary')) {
          if (subs.length >= 10) break
          if (b.hasAttribute('data-mm-subid') || b.hasAttribute('data-mm-ctlid') || b.closest('form') || b.disabled || b.getAttribute('type') === 'submit' || !shown(b)) continue
          if (b.localName === 'a' && b.getAttribute('href') && !b.getAttribute('href').startsWith('#')) continue
          const label = String(b.innerText || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
          if (CLOSE.test(`${label} ${b.getAttribute('aria-label') || ''}`)) continue
          b.setAttribute('data-mm-subid', `${state.id}-${subs.length}`)
          subs.push({ k: `${state.id}-${subs.length}`, text: label.slice(0, 50) })
        }
      }
    }

    // The control's own group: the accordion item, the row of tabs, the row of buttons.
    let group = null
    if (kind === 'accordion') group = accGroup(trigger)
    else if (kind === 'tab') group = trigger.closest('[role="tablist"]') || trigger
    else if (kind === 'switch') group = trigger.closest('[data-mm-swg]') || trigger
    if (group && (rootMap.has(group) || !pre(group) || sizeOf(group) > 900)) group = trigger

    const regions = []
    const taken = []
    const sheet = []
    const canvases = []
    let total = 0
    const keep = (s) => { if (s.css) sheet.push(s.css); canvases.push(...s.canvases); total += s.count }
    const take = (el, extra) => {
      if (taken.includes(el)) return true
      const at = locate(el, trigger)
      if (!at || !at.order) return false
      const s = snap(el)
      if (!s.node || s.over) return false
      keep(s)
      regions.push({ mode: 'replace', at, node: s.node, ...extra })
      if (extra?.fb) parts.push({ kind: 'region', index: regions.length - 1, el })
      taken.push(el)
      return true
    }
    if (group) take(group)
    let exclusive = false
    for (const [t, was] of state.acc) {
      if (t === trigger || !t.isConnected || openFlag(t) === was) continue
      exclusive = true
      const g = accGroup(t)
      if (g && pre(g) && !holds(g) && !rootMap.has(g)) take(g)
    }
    const usable = (el) => {
      if (el === document.body || el === document.documentElement || !el.isConnected || rootMap.has(el) || holds(el) || isNoisy(el)) return false
      if (kind === 'menu') return inScope(el) || (!el.__mmB.s && shown(el))
      return inScope(el) && !(kind === 'accordion' && el.querySelector('[data-mm-acc]'))
    }
    // Outermost first. One that holds a part already copied is passed over, and what is inside it gets its turn.
    for (const set of [changed, styled]) {
      for (const el of [...set].filter(usable).sort((a, b) => depth(a) - depth(b))) {
        if (regions.length >= 12 || total > 2600) break
        if (taken.some(t => t === el || t.contains(el) || el.contains(t)) || sizeOf(el) > 900) continue
        take(el, kind === 'menu' && !el.__mmB.s && shown(el) ? { fb: place(el, trigger) } : undefined)
      }
    }
    const within = el => taken.some(t => t === el || t.contains(el))
    // A part that was taken out and another put in its place: the build has the first one.
    const used = new Set()
    const gone = new Set()
    for (const r of removed) {
      if (gone.has(r.node) || !pre(r.parent) || within(r.parent) || holds(r.node) || isNoisy(r.parent)) continue
      gone.add(r.node)
      if (!inScope(r.parent)) continue
      const at = locate(r.node, trigger)
      if (!at || !at.order || regions.length >= 14) continue
      const fresh = [...added].filter(a => a.parentElement === r.parent && !used.has(a) && a.isConnected)
      if (!fresh.length) { regions.push({ mode: 'remove', at }); continue }
      const nodes = []
      for (const a of fresh) { used.add(a); const s = snap(a); if (s.node && !s.over) { nodes.push(s.node); keep(s) } }
      if (nodes.length) regions.push({ mode: 'replace', at, nodes })
    }
    // What is new on the page: put in where it was added or, for a menu, laid over the page where it stood.
    const floats = []
    const fresh = [...added].filter(a => a.isConnected && !used.has(a) && !within(a) && !a.contains(trigger) && ![...added].some(b => b !== a && b.contains(a)))
    for (const a of fresh) {
      const parent = a.parentElement
      if (kind !== 'menu') {
        if (!pre(parent) || parent === document.body || !inScope(parent) || regions.length >= 14) continue
        if (!shown(a) && !a.querySelector('*')) continue
        const at = locate(parent, trigger)
        const s = snap(a)
        if (!at || !at.order || !s.node || s.over) continue
        keep(s)
        regions.push({ mode: 'insert', at, index: kids(parent).filter(k => pre(k) && (k.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)).length, node: s.node })
        continue
      }
      // The first thing inside it that can be seen: a new node is often an empty holder.
      let roots = [a]
      for (let hop = 0; hop < 6 && roots.length && !roots.some(shown); hop++) roots = roots.flatMap(r => kids(r))
      for (const root of roots.filter(shown).slice(0, 3)) {
        const r = root.getBoundingClientRect()
        if (r.width < 24 || r.height < 24 || floats.length >= 4) continue
        const s = snap(root, { float: true })
        if (!s.node || s.over) continue
        keep(s)
        floats.push({ node: s.node, ...place(root, trigger) })
        parts.push({ kind: 'float', index: floats.length - 1, el: root })
      }
    }
    // The button itself: what changed on it while its menu was open.
    const tweaks = []
    for (const w of state.watch || []) {
      if (!w.el.isConnected) continue
      const now = mapOf(w.el)
      const set = {}
      for (const [k, v] of now) if (TWEAK.test(k) && w.map.get(k) !== v) set[k] = v
      const attrs = {}
      for (const a of w.el.attributes) if (!/^(style|class|data-mm-)/.test(a.name) && w.attrs[a.name] !== a.value) attrs[a.name] = a.value
      for (const name of Object.keys(w.attrs)) if (!/^(style|class|data-mm-)/.test(name) && !w.el.hasAttribute(name)) attrs[name] = null
      if (!Object.keys(set).length && !Object.keys(attrs).length) continue
      const path = []
      let ok = true
      for (let p = w.el; p !== trigger; p = p.parentElement) { if (!p || !p.parentElement) { ok = false; break } path.unshift(kids(p.parentElement).indexOf(p)) }
      if (ok) tweaks.push({ path, set, attrs })
    }
    if (!regions.length && !floats.length && !tweaks.length) return null
    openParts = parts
    return { regions, floats, tweaks, css: sheet.join('\n'), canvases, exclusive, elements: total, subs: subs.length && parts.length ? subs : undefined }
  }
  // The open panels of the last menu once more, after one of the buttons inside was used.
  let openParts = []
  const subOpen = () => openParts.some(p => shown(p.el))
  async function subSnap () {
    // Until the panel has stopped changing.
    let n = 0
    const o = new MutationObserver((list) => { n += list.length })
    o.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
    const t0 = performance.now()
    let seen = -1
    let rest = 0
    while (performance.now() - t0 < 2500) { await sleep(100); if (n === seen) { rest += 100; if (rest >= 500) break } else { rest = 0; seen = n } }
    o.disconnect()
    const out = []
    const sheet = []
    const canvases = []
    for (const p of openParts) {
      if (!p.el.isConnected || !shown(p.el)) continue
      const s = snap(p.el, { float: p.kind === 'float' })
      if (!s.node || s.over) continue
      if (s.css) sheet.push(s.css)
      canvases.push(...s.canvases)
      out.push({ kind: p.kind, index: p.index, node: s.node })
    }
    return out.length ? { parts: out, css: sheet.join('\n'), canvases } : null
  }

  window.__mmS = { stamp, locate, begin, end, cancel, idle, openFlag, subSnap, subOpen }
}

// ── Node side ────────────────────────────────────────────────────────────────
const each = (node, fn) => {
  if (!Array.isArray(node)) return
  fn(node)
  for (const c of node[4] || []) each(c, fn)
}
const nodesOf = (state) => {
  const out = []
  for (const r of state.regions || []) { if (r.node) out.push(r.node); for (const n of r.nodes || []) out.push(n) }
  for (const f of state.floats || []) if (f.node) out.push(f.node)
  for (const p of state.parts || []) if (p.node) out.push(p.node)
  for (const s of state.subStates || []) for (const p of s.parts) out.push(p.node)
  return out
}

// A canvas inside a copy: a picture of it, taken while its panel is open.
export async function shootCanvases (page, state) {
  if (!state?.canvases?.length) return
  const urls = new Map()
  for (const id of state.canvases) {
    let url = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
    try {
      const node = page.locator(`[data-mm-snapcv="${id}"]`).first()
      // The canvas's own pixels, read in the frame the page has just drawn: nothing that lies over it is in them.
      const own = await node.evaluate(el => new Promise((resolve) => {
        requestAnimationFrame(() => { try { resolve({ url: el.toDataURL('image/png'), w: el.width, h: el.height }) } catch { resolve(null) } })
        setTimeout(() => resolve(null), 1200)
      })).catch(() => null)
      const bytes = own?.url?.startsWith('data:image/png;base64,') ? Buffer.from(own.url.slice(22), 'base64') : null
      // One flat color packs to almost nothing: then a picture of that spot of the page, moved clear of a pinned header.
      if (bytes && bytes.length >= (own.w * own.h) / 150 + 400) url = own.url
      else {
        await node.evaluate(el => el.scrollIntoView({ block: 'center' })).catch(() => {})
        await page.waitForTimeout(150)
        const png = await node.screenshot({ timeout: 2500 })
        url = `data:image/png;base64,${png.toString('base64')}`
      }
    } catch {}
    urls.set(`mm-canvas:${id}`, url)
  }
  for (const root of nodesOf(state)) each(root, (n) => { if (n[2] && urls.has(n[2].src)) n[2].src = urls.get(n[2].src) })
  delete state.canvases
}

// Pictures a copy points to are saved next to it, so the build does not load them from the original site.
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', 'image/svg+xml': 'svg' }
const FILE_LIMIT = 6 * 1024 * 1024
export async function saveStates ({ outBase, width, prefix, controls, assetMap = {} }) {
  const dir = `${outBase}-states`
  const file = `${outBase}-states.json`
  await rm(dir, { recursive: true, force: true })
  await rm(file, { force: true })
  const kept = controls.filter(c => c.trigger && (c.state || c.initial))
  if (!kept.some(c => c.state)) return null
  const names = new Map()
  let files = 0
  let bytes = 0
  const store = async (key, read) => {
    if (names.has(key)) return names.get(key)
    let token = null
    try {
      if (files < 160 && bytes < 30 * 1024 * 1024) {
        const got = await read()
        if (got?.body?.length) {
          const name = `${createHash('sha1').update(got.body).digest('hex').slice(0, 16)}.${got.ext}`
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, name), got.body)
          files++
          bytes += got.body.length
          token = `mm-asset:${name}`
        }
      }
    } catch {}
    names.set(key, token)
    return token
  }
  // An address the capture already holds a file for is pointed at that file.
  const known = (url) => {
    const hit = assetMap[url] || assetMap[url.replace(/&amp;/g, '&')]
    return hit ? `mm-local:${hit}` : null
  }
  const remote = async url => known(url) || store(url, async () => {
    // The address comes from the live page: the guarded request (lib.mjs).
    const res = await safeRequest(url, { timeoutMs: 12000 })
    const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
    if (res.statusCode < 200 || res.statusCode >= 300 || !EXT[type]) { res.resume(); return null }
    return { body: await readLimited(res, FILE_LIMIT), ext: EXT[type] }
  })
  const inline = text => store(`${text.length}:${text.slice(0, 96)}:${text.slice(-48)}`, async () => {
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(text)
    if (!m || !EXT[m[1]]) return null
    return { body: Buffer.from(m[2], 'base64'), ext: EXT[m[1]] }
  })
  const inCss = async (text) => {
    if (!text || !text.includes('url(')) return text
    const found = new Set()
    for (const m of text.matchAll(/url\(\s*(["']?)(https?:\/\/[^)"']+)\1\s*\)/g)) found.add(m[2])
    for (const url of found) { const token = await remote(url); if (token) text = text.split(url).join(token) }
    return text
  }
  const styles = []
  const styleIndex = new Map()
  const long = []
  const longIndex = new Map()
  const localize = async (root) => {
    const list = []
    each(root, n => list.push(n))
    for (const n of list) {
      const a = n[2]
      if (a) {
        for (const key of ['src', 'poster']) {
          const v = a[key]
          if (typeof v !== 'string' || (n[0] !== 'img' && key === 'src')) continue
          if (/^https?:\/\//i.test(v)) { const token = await remote(v); if (token) a[key] = token } else if (v.startsWith('data:') && v.length > 3000) { const token = await inline(v); if (token) a[key] = token }
        }
        // A picture inside a drawing: fetched like any other, and one written into the markup itself becomes a file.
        if (n[0] === 'image') for (const key of ['href', 'xlink:href']) {
          const v = a[key]
          if (typeof v !== 'string') continue
          if (/^https?:\/\//i.test(v)) { const token = await remote(v); if (token) a[key] = token } else if (v.startsWith('data:') && v.length > 3000) { const token = await inline(v); if (token) a[key] = token }
        }
        // A long value (the outline of a drawing) is kept once, however many copies hold it.
        for (const key in a) {
          const v = a[key]
          if (typeof v !== 'string' || v.length <= 160) continue
          if (!longIndex.has(v)) { longIndex.set(v, long.length); long.push(v) }
          a[key] = { $: longIndex.get(v) }
        }
      }
      const style = await inCss(n[3])
      if (!style) { n[3] = -1; continue }
      if (!styleIndex.has(style)) { styleIndex.set(style, styles.length); styles.push(style) }
      n[3] = styleIndex.get(style)
    }
  }
  const out = []
  const sheet = []
  for (const c of kept) {
    const item = { id: c.id, order: c.order, kind: c.kind, text: c.text, tc: c.tc || undefined, how: c.how, group: c.group || undefined, open0: c.open0 || undefined, initial: c.initial || undefined, exclusive: c.exclusive || undefined, trigger: c.trigger }
    if (c.state) {
      for (const root of nodesOf(c.state)) await localize(root)
      item.regions = c.state.regions
      item.floats = c.state.floats
      item.tweaks = c.state.tweaks
      if (c.state.subStates?.length) item.subs = c.state.subStates.map(s => ({ k: s.k, text: s.text, parts: s.parts }))
      if (c.state.css) sheet.push(await inCss(c.state.css))
      for (const s of c.state.subStates || []) if (s.css) sheet.push(await inCss(s.css))
    }
    out.push(item)
  }
  const record = { v: 1, width, prefix, recordedAt: new Date().toISOString(), styles, long, css: sheet.join('\n'), controls: out }
  const text = JSON.stringify(record)
  await writeFile(file, text)
  return { controls: out.filter(c => c.regions || c.floats).length, files, size: text.length, file, dir }
}
