/* behavior.js - menus, tabs, accordion items and view switches that answer as on the live page.
 *
 * Written into the build by the clone-website skill (assemble.mjs). The record
 * in behavior-data.js holds, for each control found on the live page, a copy of
 * what the page showed once it was used. This file finds the same control in
 * the build and shows that copy on the same click or hover, and puts the page
 * back when it is closed.
 *
 * Both files are written again each time assemble.mjs (or place.mjs) runs. Your
 * own code goes in site.js, which loads after this one. To take a control over
 * yourself, put data-mm-own on its button, or on a parent to take over all the
 * controls inside (window.__mmBehaviorState lists what was wired, what was not
 * found and what is yours), or leave this script out.
 * In a framework the sections reach the page after this file has run: call
 * window.__mmBehaviorSetup() once they are there (place.mjs writes the call).
 */
(function () {
  'use strict'
  if (typeof document === 'undefined') return
  var DATA = window.__mmBehavior
  if (!DATA || window.__mmBehaviorSetup) return
  var SVG = 'http://www.w3.org/2000/svg'
  var XLINK = 'http://www.w3.org/1999/xlink'
  var SKIP = { script: 1, style: 1, link: 1, template: 1, noscript: 1, meta: 1, title: 1, base: 1, head: 1 }
  var rec = null
  var controls = {}
  var marked = []
  var sheet = null
  var timer = 0

  function kids (el) { var out = []; for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (!SKIP[c.localName]) out.push(c); return out }
  function clean (t) { return String(t || '').replace(/\s+/g, ' ').trim() }
  function near (el, sel) { return el && el.closest ? el.closest(sel) : null }

  // ── Finding in the build what was recorded on the live page ────────────────
  function roots (order) {
    var wrap = document.querySelector('.mm-wrap-' + order)
    if (wrap) return kids(wrap)
    return [].slice.call(document.querySelectorAll('[data-mm-section="' + order + '"]'))
  }
  // A canvas comes back from the capture as a picture of itself.
  function isTag (el, tag) { return el.localName === tag || (tag === 'canvas' && el.localName === 'img') }
  function walk (from, steps) {
    var n = from
    for (var i = 0; n && i < steps.length; i++) { var k = kids(n)[steps[i][1]]; n = k && isTag(k, steps[i][0]) ? k : null }
    return n
  }
  function inSection (el, order) { return roots(order).some(function (r) { return r === el || r.contains(el) }) }
  function fits (el, at, loose) { return !!el && isTag(el, at.tag) && (loose || at.k === undefined || at.k === null || kids(el).length === at.k) }
  function find (at, trigger, loose) {
    var el = null
    // From the control: up to what the two share, then down. Then from the section's root.
    if (at.rel && trigger) {
      var a = trigger
      for (var i = 0; a && i < at.rel.up; i++) a = a.parentElement
      el = a ? walk(a, at.rel.steps) : null
      if (fits(el, at, loose)) return el
    }
    var root = roots(at.order)[at.root]
    el = root ? walk(root, at.steps) : null
    if (fits(el, at, loose)) return el
    if (at.id) { el = document.getElementById(at.id); if (fits(el, at, loose) && inSection(el, at.order)) return el }
    if (at.sig) {
      var sel = at.tag + at.sig.map(function (p) { return '[' + p[0] + '="' + String(p[1]).replace(/["\\]/g, '\\$&') + '"]' }).join('')
      var hits = []
      try { roots(at.order).forEach(function (r) { if (r.matches(sel)) hits.push(r); hits.push.apply(hits, r.querySelectorAll(sel)) }) } catch (e) {}
      if (hits.length === 1 && fits(hits[0], at, loose)) return hits[0]
    }
    return null
  }
  function sameWords (el, c) {
    if (!c.text && !c.tc) return true
    var shown = clean(el.innerText || el.getAttribute('aria-label') || '').slice(0, 50).toLowerCase()
    if (c.text && shown === c.text.toLowerCase()) return true
    return !!c.tc && clean(el.textContent).slice(0, 50).toLowerCase() === c.tc.toLowerCase()
  }
  function findTrigger (c) {
    var at = c.trigger
    if (!at) return null
    var el = find(at, null, true)
    if (el && sameWords(el, c)) return el
    if (!c.text && !c.tc) return null
    // By its words, among the same kind of element in its section.
    var hits = []
    roots(at.order).forEach(function (r) { [].forEach.call(r.querySelectorAll(at.tag), function (x) { if (sameWords(x, c)) hits.push(x) }) })
    return hits.length === 1 ? hits[0] : null
  }

  // ── A copy, back into elements ─────────────────────────────────────────────
  function build (n) {
    if (typeof n === 'string') return document.createTextNode(n)
    // The copies hold markup and styles only: nothing that runs is built from them.
    if (/^script$/i.test(n[0])) return document.createTextNode('')
    var el = n[1] ? document.createElementNS(SVG, n[0]) : document.createElement(n[0])
    var attrs = n[2]
    if (attrs) {
      for (var k in attrs) {
        var v = attrs[k]
        if (v && typeof v === 'object') v = (rec.long && rec.long[v.$]) || '' // a long value, kept once in the record
        if (/^on/i.test(k) || k === 'srcdoc' || /^(javascript|vbscript|data:text\/html)/i.test(String(v).slice(0, 400).replace(/[\s\u0000-\u001f]+/g, ''))) continue
        try { if (k.indexOf('xlink:') === 0) el.setAttributeNS(XLINK, k, v); else el.setAttribute(k, v) } catch (e) {}
      }
    }
    if (n[3] >= 0 && rec.styles[n[3]]) el.setAttribute('style', rec.styles[n[3]])
    var inside = n[4]
    if (inside) for (var i = 0; i < inside.length; i++) el.appendChild(build(inside[i]))
    if (n[0] === 'video' && attrs && 'muted' in attrs) { el.muted = true; if ('autoplay' in attrs) { try { var p = el.play(); if (p && p.catch) p.catch(function () {}) } catch (e) {} } }
    return el
  }
  // Marks other scripts left on the part that goes out (the skill's own check does) move to its copy.
  function carry (from, to) {
    var olds = [from].concat([].slice.call(from.querySelectorAll('[data-mm-ctl]')))
    olds.forEach(function (old) {
      var id = old.getAttribute && old.getAttribute('data-mm-ctl')
      if (!id) return
      to.forEach(function (root) {
        if (root.nodeType !== 1) return
        var twin = root.getAttribute('data-mm-ctl') === id ? root : root.querySelector('[data-mm-ctl="' + id + '"]')
        if (!twin) return
        ;['data-mm-click', 'data-mm-hover'].forEach(function (name) { if (old.hasAttribute(name)) twin.setAttribute(name, old.getAttribute(name)) })
        if (document.activeElement === old) { try { twin.focus({ preventScroll: true }) } catch (e) {} }
      })
    })
  }
  function triggerNow (o) {
    var el = document.querySelector('[data-mm-ctl="' + o.c.id + '"]')
    return el || o.el
  }

  // A panel that was new on the live page: laid over the build where it stood, measured from its button.
  function dress (inner, f, loose) {
    if (!inner.style) return inner
    if (loose) { inner.style.position = 'relative'; inner.style.top = inner.style.left = inner.style.right = inner.style.bottom = 'auto'; inner.style.transform = inner.style.translate = 'none'; inner.style.margin = '0'; inner.style.opacity = '1'; inner.style.visibility = 'visible' }
    if (f.full || f.rect[3] >= f.vh * 0.85) inner.style.minHeight = '100%'
    return inner
  }
  function lay (node, f, o, undo, loose, key) {
    var box = document.createElement('div')
    var inner = dress(build(node), f, loose)
    box.className = 'mm-b-float'
    box.setAttribute('data-mm-part', o.c.id)
    box.appendChild(inner)
    // What a button inside the panel swaps: the panel's content, in the same box.
    o.parts[key] = { swap: function (n) { var next = dress(build(n), f, loose); box.replaceChild(next, box.firstChild); return next }, back: function () { box.replaceChild(inner, box.firstChild) } }
    var s = box.style
    var vw = document.documentElement.clientWidth
    var trig = triggerNow(o)
    var t = trig && trig.isConnected ? trig.getBoundingClientRect() : null
    s.zIndex = String(Math.max(f.z || 0, 1000))
    s.boxSizing = 'border-box'
    if (f.full) {
      s.position = 'fixed'; s.left = '0'; s.top = '0'; s.width = '100%'; s.height = '100%'; s.overflow = 'auto'
      var was = document.documentElement.style.overflow
      document.documentElement.style.overflow = 'hidden'
      undo.push(function () { document.documentElement.style.overflow = was })
    } else {
      var wide = f.rect[2] >= f.vw * 0.9
      var w = wide ? Math.max(0, vw - (f.vw - f.rect[2])) : Math.min(f.rect[2], vw - 16)
      var fromLeft = f.rect[0] - f.trig[0]
      var fromRight = (f.rect[0] + f.rect[2]) - (f.trig[0] + f.trig[2])
      var left
      if (Math.abs(f.rect[0] + f.rect[2] / 2 - f.vw / 2) <= 6) left = (vw - w) / 2
      else if (f.rect[0] <= 2) left = 0
      else if (f.vw - f.rect[0] - f.rect[2] <= 2) left = vw - w
      else if (t && Math.abs(fromRight) < Math.abs(fromLeft)) left = t.right + fromRight - w
      else if (t) left = t.left + fromLeft
      else left = f.rect[0]
      left = Math.max(0, Math.min(left, vw - w))
      var top = t ? t.top + (f.rect[1] - f.trig[1]) : f.rect[1]
      var tall = f.rect[3] >= f.vh * 0.85
      if (f.fixed || tall) {
        s.position = 'fixed'; s.left = left + 'px'; s.top = Math.max(0, top) + 'px'
        s.maxHeight = 'calc(100% - ' + Math.max(0, top) + 'px)'; s.overflow = 'auto'
        if (tall) s.height = s.maxHeight
      } else { s.position = 'absolute'; s.left = (left + window.scrollX) + 'px'; s.top = (top + window.scrollY) + 'px' }
      s.width = w + 'px'
    }
    document.body.appendChild(box)
    undo.push(function () { box.remove() })
  }

  // ── Showing a copy, and putting the page back ──────────────────────────────
  function apply (o) {
    var c = o.c
    if (o.on || (!c.regions && !c.floats && !c.tweaks)) return
    var undo = []
    var trig = triggerNow(o)
    o.parts = {}
    o.sub = null
    ;(c.tweaks || []).forEach(function (w) {
      var el = trig
      for (var i = 0; el && i < w.path.length; i++) el = kids(el)[w.path[i]]
      if (!el) return
      var style = el.getAttribute('style')
      var before = {}
      var k
      for (k in w.set) el.style.setProperty(k, w.set[k])
      for (k in w.attrs) { before[k] = el.getAttribute(k); if (w.attrs[k] === null) el.removeAttribute(k); else el.setAttribute(k, w.attrs[k]) }
      undo.push(function () {
        if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style)
        for (var name in before) { if (before[name] === null) el.removeAttribute(name); else el.setAttribute(name, before[name]) }
      })
    })
    ;(c.regions || []).forEach(function (r, i) {
      var t = o.targets[i]
      if (!t || !t.isConnected || !t.parentNode) { if (r.fb && r.node) lay(r.node, r.fb, o, undo, true, 'region:' + i); return }
      if (r.mode === 'remove') {
        var gap = document.createComment('mm')
        t.parentNode.replaceChild(gap, t)
        undo.push(function () { if (gap.parentNode) gap.parentNode.replaceChild(t, gap) })
        return
      }
      if (r.mode === 'insert') {
        var added = build(r.node)
        t.insertBefore(added, kids(t)[r.index] || null)
        undo.push(function () { added.remove() })
        return
      }
      var fresh = (r.nodes || [r.node]).map(build)
      if (c.kind === 'menu') fresh.forEach(function (x) { if (x.nodeType === 1) x.setAttribute('data-mm-part', c.id) })
      carry(t, fresh)
      var parent = t.parentNode
      fresh.forEach(function (x) { parent.insertBefore(x, t) })
      parent.removeChild(t)
      if (r.fb && fresh.length === 1) {
        var shownNow = fresh[0]
        o.parts['region:' + i] = {
          swap: function (n) { var next = build(n); next.setAttribute('data-mm-part', c.id); shownNow.parentNode.replaceChild(next, shownNow); shownNow = next; return next },
          back: function () { if (shownNow !== fresh[0]) { shownNow.parentNode.replaceChild(fresh[0], shownNow); shownNow = fresh[0] } }
        }
      }
      undo.push(function () {
        if (fresh[0].parentNode) fresh[0].parentNode.insertBefore(t, fresh[0])
        fresh.forEach(function (x) { x.remove() })
      })
    })
    ;(c.floats || []).forEach(function (f, i) { lay(f.node, f, o, undo, false, 'float:' + i) })
    o.undo = undo
    o.on = true
    o.at = Date.now()
  }
  // A button inside an open panel: the panel as it was on the live page after that button, and back.
  function subOf (o, k) { return (o.c.subs || []).filter(function (s) { return s.k === k })[0] }
  function backSub (o) {
    if (o.sub === null || o.sub === undefined) return
    for (var key in o.parts) o.parts[key].back()
    o.sub = null
  }
  function showSub (o, k) {
    var s = subOf(o, k)
    if (!s) return
    backSub(o)
    s.parts.forEach(function (p) { var part = o.parts[p.kind + ':' + p.index]; if (part) part.swap(p.node) })
    o.sub = k
  }
  function undo (o) {
    if (!o.on) return
    backSub(o)
    for (var i = o.undo.length - 1; i >= 0; i--) { try { o.undo[i]() } catch (e) {} }
    o.undo = null
    o.on = false
  }
  function all () { return Object.keys(controls).map(function (id) { return controls[id] }) }
  function groupOf (o) { return o.c.group ? all().filter(function (x) { return x.c.kind === o.c.kind && x.c.group === o.c.group }) : [o] }
  function menus () { return all().filter(function (x) { return x.c.kind === 'menu' }) }
  function closeMenus (except) { menus().forEach(function (m) { if (m !== except) undo(m) }) }

  // An accordion item opens and closes. A tab or a view button shows its view, and the first one brings the first view back.
  function press (o) {
    var c = o.c
    var group = groupOf(o)
    var others = group.filter(function (x) { return x !== o && x.on })
    var toggles = c.kind === 'accordion' || (c.kind === 'switch' && group.length === 1)
    if (o.on) { if (toggles) undo(o); return }
    var oneAtATime = c.kind !== 'accordion' || group.some(function (x) { return x.c.exclusive })
    if (oneAtATime && others.length) {
      others.forEach(undo)
      if (c.initial || c.open0) return
    }
    apply(o)
  }
  // What closes an open panel from inside it: a link, a close button, or the spot where its button was.
  function closes (e, part, m) {
    if (near(e.target, 'a[href]')) return true
    var b = near(e.target, 'button, [role="button"]')
    if (b && /close|dismiss|schlie|cerrar|fermer|chiudi|sluit|fechar|×|✕/i.test((b.getAttribute('aria-label') || '') + ' ' + clean(b.textContent))) return true
    // A sheet laid behind a panel, with nothing in it to use: a click on it closes the panel.
    if (part.className === 'mm-b-float' && part.querySelectorAll('*').length <= 2 && !near(e.target, 'a, button, input, select, textarea')) return true
    var f = (m.c.floats || [])[0]
    if (f && part.className === 'mm-b-float') {
      var scale = document.documentElement.clientWidth - f.vw
      var x = f.trig[0] + (f.trig[0] > f.vw / 2 ? scale : 0)
      if (e.clientX >= x - 6 && e.clientX <= x + f.trig[2] + 6 && e.clientY >= f.trig[1] - 6 && e.clientY <= f.trig[1] + f.trig[3] + 6) return true
    }
    return false
  }

  document.addEventListener('click', function (e) {
    var t = near(e.target, '[data-mm-ctl]')
    var o = t && controls[t.getAttribute('data-mm-ctl')]
    if (o && o.el) {
      if (o.c.kind !== 'menu') { press(o); return }
      var href = t.localName === 'a' ? t.getAttribute('href') || '' : ''
      if (href && href.charAt(0) !== '#') return // a link that also opens a menu on hover: the click follows the link
      if (href) e.preventDefault()
      if (o.on) { if (o.c.how === 'hover' && Date.now() - o.at < 350) return; undo(o) } else { closeMenus(o); apply(o) }
      return
    }
    var part = near(e.target, '[data-mm-part]')
    if (part) {
      var m = controls[part.getAttribute('data-mm-part')]
      if (!m) return
      if (closes(e, part, m)) { undo(m); return }
      var s = near(e.target, '[data-mm-sub]')
      var k = s && s.getAttribute('data-mm-sub')
      if (k && subOf(m, k)) { if (m.sub === k) backSub(m); else showSub(m, k); return }
      // Any other button in a panel a button has changed (a back arrow) brings the first panel back.
      if (m.sub && near(e.target, 'button, [role="button"], summary')) backSub(m)
      return
    }
    closeMenus()
  })
  document.addEventListener('mouseover', function (e) {
    var t = near(e.target, '[data-mm-ctl]')
    var o = t && controls[t.getAttribute('data-mm-ctl')]
    if (o && o.el && o.c.kind === 'menu' && o.c.how === 'hover') { clearTimeout(timer); if (!o.on) { closeMenus(o); apply(o) } return }
    if (near(e.target, '[data-mm-part]')) { clearTimeout(timer); return }
    if (menus().some(function (m) { return m.on && m.c.how === 'hover' })) {
      clearTimeout(timer)
      timer = setTimeout(function () { menus().forEach(function (m) { if (m.c.how === 'hover') undo(m) }) }, 180)
    }
  })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenus() })

  // ── Start, and again when the window crosses from desktop to phone width ───
  function pick () {
    if (DATA.phone && DATA.wide) return window.innerWidth <= 700 ? DATA.phone : DATA.wide
    return DATA.wide || DATA.phone || null
  }
  function setup () {
    all().forEach(undo)
    marked.forEach(function (el) { el.removeAttribute('data-mm-ctl'); el.removeAttribute('data-mm-kind') })
    marked = []
    controls = {}
    rec = pick()
    if (!sheet) { sheet = document.createElement('style'); sheet.id = 'mm-behavior'; document.head.appendChild(sheet) }
    sheet.textContent = '.mm-b-float{animation:mm-b-in .14s ease-out}@keyframes mm-b-in{from{opacity:0}to{opacity:1}}@media (prefers-reduced-motion:reduce){.mm-b-float{animation:none}}\n' + ((rec && rec.css) || '')
    var wired = []
    var missing = []
    var own = []
    ;((rec && rec.controls) || []).forEach(function (c) {
      var el = findTrigger(c)
      var o = { c: c, el: el, on: false, undo: null, at: 0, targets: [], parts: {}, sub: null }
      controls[c.id] = o
      if (!el) { missing.push({ id: c.id, section: c.order, kind: c.kind, text: c.text }); return }
      if (el.closest('[data-mm-own]')) { o.el = null; own.push({ id: c.id, section: c.order, kind: c.kind, text: c.text }); return }
      el.setAttribute('data-mm-ctl', c.id)
      if (!c.initial && (c.regions || c.floats)) el.setAttribute('data-mm-kind', c.kind)
      marked.push(el)
      o.targets = (c.regions || []).map(function (r) { return find(r.at, el, false) || find(r.at, el, true) })
      wired.push({ id: c.id, section: c.order, kind: c.kind, text: c.text, parts: (c.regions || []).length + (c.floats || []).length, found: o.targets.filter(Boolean).length + (c.floats || []).length })
    })
    window.__mmBehaviorState = { width: rec ? rec.width : 0, wired: wired, missing: missing, own: own }
  }
  var resizing = 0
  window.addEventListener('resize', function () {
    clearTimeout(resizing)
    resizing = setTimeout(function () { if (pick() !== rec) setup(); else closeMenus() }, 150)
  })
  window.__mmBehaviorSetup = setup
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup)
  else setup()
})()
