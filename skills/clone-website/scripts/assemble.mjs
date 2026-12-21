#!/usr/bin/env node
// assemble.mjs - a plain HTML + CSS site from a capture, as the starting build.
//
//   node assemble.mjs <capture folder> --out <site folder> [--title "..."]
//
// For a project with no framework: index.html with every section in page
// order (each root marked data-mm-section for score.mjs), one stylesheet per
// section under css/, and the captured images, videos and fonts under assets/.
// The capture must be --framework html (the default).
//
// A section comes back without the page container it sat in, so by itself it
// would span the whole window. When the live page has been shot first
// (<capture>/shots/live-1440, and live-390 for the side padding), it shoots
// its own output and compares the two: a section that already sits where the
// live one does brought its own container and is left alone, the others get
// the box measured on the live page. It shoots again and sets the space
// between sections to the live page's (--no-tune skips both and places every
// narrower section from the live boxes alone).
//
// Three more things a section loses when it leaves its page, put back here:
// its stylesheet is limited to its own wrapper (two sections can use one class
// name for different things), a wrapper stands in for the container its
// @container rules were measured against, and what the live page cut off at
// the window's edge is cut off again.
import { readFile, writeFile, mkdir, cp, copyFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fail, inheritedTextRule, parseArgs, readLimited, rewriteAssets, safeRequest, scopeCss, short } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'no-tune'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node assemble.mjs <capture folder> --out <site folder> [--title "..."]', flags.help ? 0 : 1)
const capture = resolve(rest[0])
const out = resolve(String(flags.out))
if (!existsSync(join(capture, 'page.json'))) fail(`No page.json in ${capture} - run fetch-page.mjs first.`)
const page = JSON.parse(await readFile(join(capture, 'page.json'), 'utf8'))
if (page.framework !== 'html') fail(`This capture is ${page.framework}. A plain site needs the html one: run fetch-page.mjs again without --framework (a page already captured today is not charged twice for the same framework, but html is a new extraction).`)

const map = JSON.parse(await readFile(join(capture, 'assets', 'assets.json'), 'utf8').catch(() => '{}'))
await mkdir(join(out, 'css'), { recursive: true })
if (Object.keys(map).length) await cp(join(capture, 'assets', 'files'), join(out, 'assets'), { recursive: true })

// The page's own background, as the assembled reference carries it.
let bodyStyle = 'margin:0'
if (page.reference && existsSync(join(capture, page.reference))) {
  const m = /<body[^>]*\sstyle="([^"]*)"/.exec((await readFile(join(capture, page.reference), 'utf8')).slice(0, 4_000_000))
  if (m) bodyStyle = m[1]
}

// Container and spacing per section, from the live page's measured boxes.
const shot = async (name) => {
  const file = join(capture, 'shots', `${name}.json`)
  if (!existsSync(file)) return null
  const j = JSON.parse(await readFile(file, 'utf8'))
  const found = (j.sections || []).filter(x => x.found && !x.hidden).sort((a, b) => a.order - b.order)
  const gaps = new Map()
  for (let i = 1; i < found.length; i++) if (found[i].order === found[i - 1].order + 1) gaps.set(found[i].order, found[i].box.y - (found[i - 1].box.y + found[i - 1].box.h))
  return { width: j.width, inner: j.inner || j.width, byOrder: new Map(found.map(x => [x.order, x.box])), adrift: new Set(found.filter(x => x.adrift).map(x => x.order)), pins: new Map(found.filter(x => x.pin).map(x => [x.order, x.pin])), gaps, overflowX: j.overflowX || 0 }
}
const wide = await shot('live-1440')
const phone = await shot('live-390')
// The whole record of the live shot: the page head and the text settings every section inherits.
const liveShot = existsSync(join(capture, 'shots', 'live-1440.json')) ? JSON.parse(await readFile(join(capture, 'shots', 'live-1440.json'), 'utf8')) : null
const inherited = inheritedTextRule('.mm-wrap', liveShot?.inherits)
// The color behind each section on the live page: its own page background, or
// one a wrapper above the sections painted. The one behind most of the page
// becomes the build's page background, the others go on their wrappers.
const liveBody = liveShot?.bodyBackground && liveShot.bodyBackground !== 'transparent' ? liveShot.bodyBackground : null
const behind = new Map()
const share = new Map()
for (const x of liveShot?.sections || []) {
  if (!x.found || x.hidden) continue
  const color = x.backdrop || liveBody
  if (!color) continue
  behind.set(x.order, color)
  share.set(color, (share.get(color) || 0) + (x.box?.h || 0))
}
const pageColor = [...share].sort((a, b) => b[1] - a[1])[0]?.[0] || null
if (pageColor && pageColor !== liveBody) bodyStyle = `${bodyStyle.replace(/;?\s*background(-color)?:[^;]*/g, '')};background:${pageColor}`
let backed = 0
let contained = 0
let spaced = 0
let queried = 0
let clipped = false
const pageRules = []
const phoneRules = []
function wrapperRules (order, css) {
  const cls = `.mm-wrap-${order}`
  // @container rules answer to a container above the section on the live page.
  // Without one they never apply, so the wrapper becomes that container.
  const above = liveShot?.sections?.find(x => x.order === order)?.container
  if (above && /@container\b/.test(css || '')) {
    queried++
    pageRules.push(`${cls}{container-type:inline-size${above.name ? `;container-name:${above.name}` : ''}}`)
  }
  if (pageColor && behind.has(order) && behind.get(order) !== pageColor) { backed++; pageRules.push(`${cls}{background-color:${behind.get(order)}}`) }
}

// Where a section sits across the window. Some sections bring their own
// container (a max-width and auto margins on the root) and some sat in the
// page's. Only this build can tell which: a section whose box here already
// equals the live one is left alone, the others get the live box. `big` and
// `small` are this build's own shots; without them (--no-tune) every section
// narrower than the window is taken to have sat in a container.
function placement (order, big, small) {
  const cls = `.mm-wrap-${order}`
  const live = wide?.byOrder.get(order)
  if (!live) return false
  const near = (a, b, by) => a && b && Math.abs(a.x - b.x) <= by && Math.abs(a.w - b.w) <= by
  const livePhone = phone?.byOrder.get(order)
  // Side padding on a phone: the live section stops short of both edges by the same small amount.
  const padded = livePhone && livePhone.x > 0 && livePhone.x <= 64 && Math.abs(livePhone.x * 2 + livePhone.w - phone.inner) <= 4
  const pad = padded && !near(small?.byOrder.get(order), livePhone, 2) ? livePhone.x : 0
  const narrower = wide.inner - live.w > 16 && !near(big?.byOrder.get(order), live, 4)
  if (narrower) {
    const outer = live.w + pad * 2
    const left = Math.max(0, live.x - pad)
    const spare = wide.inner - outer
    // Centered: auto margins. Off center (a page with a side column, or its own scrollbar): the spare room is shared in the measured proportion.
    const centered = Math.abs(left - spare / 2) <= 2
    const share = spare > 0 ? Math.min(1, left / spare).toFixed(3) : '0.5'
    contained++
    pageRules.push(`${cls}{max-width:${outer}px;${centered ? 'margin-inline:auto' : `margin-left:calc((100% - min(100%, ${outer}px)) * ${share})`};${pad ? `padding-inline:${pad}px;` : ''}box-sizing:border-box}`)
    return true
  }
  if (pad) { phoneRules.push(`${cls}{padding-inline:${pad}px;box-sizing:border-box}`); return true }
  return false
}

// A still of each canvas scene, taken from the live page (behavior.mjs): the
// script that drew it does not come with the code, so the picture stands in.
const stills = existsSync(join(capture, 'shots', 'live-behavior.json')) ? (JSON.parse(await readFile(join(capture, 'shots', 'live-behavior.json'), 'utf8')).canvases || []) : []
let stood = 0
let anchored = 0
let pinned = 0
const pinnedWide = new Set()
// Sections whose own root carries the marker (the wrapper holds one element).
const rootedOrders = new Set()
// Phone gutters set on the section's root, and wrapper paddings taken back.
let regut = 0
let unpadded = 0
const loose = []
// The API hands a canvas back as an <img> holding what the canvas showed in its
// own browser (often nothing: a scene drawn by WebGL reads back empty), with
// the canvas's attributes kept. A still goes onto the stand-in with the same
// class, or the one in the same place when the section has as many as the live
// page had canvases.
const STANDIN = /<canvas(?=[\s>])[^>]*>|<img\b[^>]*\bsrc="data:image\/png;base64,[^"]*"[^>]*>/g
const attrOf = (tag, name) => (new RegExp(`\\b${name}="([^"]*)"`).exec(tag.replace(/\bsrc="data:[^"]*"/, '')) || [])[1]
const standIn = async (code, order) => {
  const mine = stills.filter(x => x.order === order && x.picture && !x.empty).map(x => ({ ...x, file: isAbsolute(x.picture) ? x.picture : join(capture, 'shots', x.picture) })).filter(x => existsSync(x.file))
  if (!mine.length) return code
  const spots = [...code.matchAll(STANDIN)].map(m => ({ at: m.index, tag: m[0], cls: attrOf(m[0], 'class'), label: attrOf(m[0], 'aria-label') }))
  // By its label, then its class (the API may rename classes), then by place:
  // either the section has a stand-in for every canvas the live page had, or
  // what is left over on both sides is the same number.
  const pair = new Map()
  const free = () => spots.map((s, k) => k).filter(k => ![...pair.values()].includes(k))
  for (const key of ['label', 'cls']) {
    for (const c of mine) {
      if (pair.has(c) || !c[key]) continue
      const k = free().find(k => spots[k][key] === c[key])
      if (k !== undefined) pair.set(c, k)
    }
  }
  for (const c of mine) if (!pair.has(c) && spots.length === c.of && free().includes(c.index - 1)) pair.set(c, c.index - 1)
  const rest = mine.filter(c => !pair.has(c))
  if (rest.length && rest.length === free().length) free().forEach((k, n) => pair.set(rest[n], k))
  const swaps = []
  for (const c of mine) {
    const name = `canvas-${order}-${c.index}.png`
    await mkdir(join(out, 'assets'), { recursive: true })
    await copyFile(c.file, join(out, 'assets', name))
    if (!pair.has(c)) { loose.push(`assets/${name} (section ${order}, ${c.w} x ${c.h} px)`); continue }
    stood++
    const spot = spots[pair.get(c)]
    if (spot.tag.startsWith('<canvas')) {
      swaps.push([spot, spot.tag.replace('<canvas', `<canvas data-mm-still="${order}-${c.index}"`)])
      pageRules.push(`canvas[data-mm-still="${order}-${c.index}"]{background:url(../assets/${name}) center / 100% 100% no-repeat}`)
    } else swaps.push([spot, spot.tag.replace(/\bsrc="data:image\/png;base64,[^"]*"/, `src="assets/${name}" data-mm-still="${order}-${c.index}"`)])
  }
  for (const [spot, tag] of swaps.sort((x, y) => y[0].at - x[0].at)) code = code.slice(0, spot.at) + tag + code.slice(spot.at + spot.tag.length)
  return code
}

const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const links = []
const blocks = []
for (const s of page.sections) {
  const name = s.files.code.split('/').pop().replace(/\.html$/, '')
  let code = await readFile(join(capture, s.files.code), 'utf8')
  if (!page.assets?.base) code = rewriteAssets(code, map, 'assets/').text
  let css = ''
  if (s.files.css) {
    css = await readFile(join(capture, s.files.css), 'utf8')
    if (!page.assets?.base) css = rewriteAssets(css, map, '../assets/').text
    await writeFile(join(out, 'css', `${name}.css`), scopeCss(css, `.mm-wrap-${s.order}`))
    links.push(`  <link rel="stylesheet" href="css/${name}.css">`)
  }
  // The marker goes on the section's own root, so its measured box is the section's, not the wrapper's.
  const rooted = /^\s*<[a-zA-Z][\w-]*(?=[\s>])/.test(code)
  if (rooted) rootedOrders.add(s.order)
  if (rooted) code = code.replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 data-mm-section="${s.order}"`)
  wrapperRules(s.order, css)
  if (flags['no-tune']) placement(s.order, null, null)
  code = await standIn(code, s.order)
  blocks.push(`<!-- ${String(s.order).padStart(2, '0')} ${esc(s.label)} -->\n<div class="mm-wrap mm-wrap-${s.order}"${rooted ? '' : ` data-mm-section="${s.order}"`}>\n${code}\n</div>`)
}
// Measured on the live page at 1440 px and, below 700 px, at 390 px.
const writePageCss = () => writeFile(join(out, 'css', 'page.css'), `.mm-wrap{display:flow-root}\n${inherited ? inherited + '\n' : ''}${pageRules.join('\n')}\n${phoneRules.length ? `@media (max-width:700px){\n${phoneRules.join('\n')}\n}\n` : ''}`)
await writePageCss()
links.push('  <link rel="stylesheet" href="css/page.css">')
// Your own changes go in these two files. They load last, and running this
// script again rewrites index.html and the section stylesheets but not them.
await mkdir(join(out, 'js'), { recursive: true })
if (!existsSync(join(out, 'css', 'fixes.css'))) await writeFile(join(out, 'css', 'fixes.css'), '/* Fixes to the captured styles, and the styles of what you add. Kept when assemble.mjs runs again. */\n')
if (!existsSync(join(out, 'js', 'site.js'))) await writeFile(join(out, 'js', 'site.js'), '// Behavior you add: forms, carousels, whatever js/behavior.js does not cover. Kept when assemble.mjs runs again.\n')
// What each menu, tab, accordion item and view switch shows once it is used:
// copied on the live page (behavior.mjs --states) and shown in the build by
// js/behavior.js on the same click or hover. Both files are written again on
// every run, from the record.
const behaviorData = {}
let recorded = 0
for (const [key, name] of [['wide', 'live-behavior-states'], ['phone', 'live-behavior-390-states']]) {
  const file = join(capture, 'shots', `${name}.json`)
  if (!existsSync(file)) continue
  try {
    behaviorData[key] = JSON.parse((await readFile(file, 'utf8')).split('mm-asset:').join('assets/behavior/').split('mm-local:').join('assets/'))
    if (existsSync(join(capture, 'shots', name))) await cp(join(capture, 'shots', name), join(out, 'assets', 'behavior'), { recursive: true })
    recorded = Math.max(recorded, behaviorData[key].controls.filter(c => c.regions || c.floats).length)
  } catch { delete behaviorData[key] }
}
const wired = Object.keys(behaviorData).length > 0
if (wired) {
  await writeFile(join(out, 'js', 'behavior-data.js'), `// Written by assemble.mjs from the record of the live page, and written again on every run.\nwindow.__mmBehavior = ${JSON.stringify(behaviorData)};\n`)
  await copyFile(fileURLToPath(new URL('./runtime/behavior.js', import.meta.url)), join(out, 'js', 'behavior.js'))
} else for (const name of ['behavior-data.js', 'behavior.js']) await rm(join(out, 'js', name), { force: true })
links.push('  <link rel="stylesheet" href="css/fixes.css">')
const host = new URL(page.url).hostname.replace(/^www\./, '')
// The page head, from the live page: title, description, language, icon, social image.
const head = liveShot?.head || {}
const mediaIndex = existsSync(join(capture, 'media', 'media.json')) ? JSON.parse(await readFile(join(capture, 'media', 'media.json'), 'utf8')) : null
// The icon and the social image sit in no section. When the capture ran
// without the media step they are fetched here, from the address the live
// page's head gave.
const fetched = async (url) => {
  try {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) return null
    // The address comes from the captured page: the guarded request (lib.mjs).
    const res = await safeRequest(u.href, { timeoutMs: 8000 })
    const kind = String(res.headers['content-type'] || '')
    if (res.statusCode < 200 || res.statusCode >= 300 || !/^image\//i.test(kind)) { res.resume(); return null }
    const bytes = await readLimited(res, 3_000_000)
    if (!bytes.length) return null
    const name = `head-${basename(u.pathname).replace(/[^\w.-]/g, '').slice(-48) || 'image'}`
    await mkdir(join(out, 'assets'), { recursive: true })
    await writeFile(join(out, 'assets', name), bytes)
    return `assets/${name}`
  } catch { return null }
}
const localOf = async (url) => {
  if (!url) return null
  if (map[url]) return `assets/${map[url]}`
  const hit = (mediaIndex?.images || []).find(i => i.url === url && i.file)
  if (!hit) return fetched(url)
  const name = basename(hit.file)
  await mkdir(join(out, 'assets'), { recursive: true })
  await copyFile(join(capture, hit.file), join(out, 'assets', name)).catch(() => {})
  return `assets/${name}`
}
const headTags = []
if (head.description) headTags.push(`  <meta name="description" content="${esc(head.description)}">`)
if (head.themeColor) headTags.push(`  <meta name="theme-color" content="${esc(head.themeColor)}">`)
// No icon named in the head: browsers then ask the site's root for favicon.ico.
const icons = head.icons?.length ? head.icons : [{ rel: 'icon', href: new URL('/favicon.ico', page.url).href }]
for (const icon of icons) {
  const file = await localOf(icon.href)
  if (file) headTags.push(`  <link rel="${esc(icon.rel)}" href="${file}"${icon.sizes ? ` sizes="${esc(icon.sizes)}"` : ''}${icon.type ? ` type="${esc(icon.type)}"` : ''}>`)
}
const social = await localOf(head.ogImage)
if (social) headTags.push(`  <meta property="og:image" content="${social}">`)
const html = `<!doctype html>
<html lang="${esc(head.lang || 'en')}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(typeof flags.title === 'string' ? flags.title : liveShot?.title || host)}</title>
${[...headTags, ...links].join('\n')}
</head>
<body style="${esc(bodyStyle)}">
${blocks.join('\n\n')}
${wired ? '<script src="js/behavior-data.js" defer></script>\n<script src="js/behavior.js" defer></script>\n' : ''}<script src="js/site.js" defer></script>
</body>
</html>
`
await writeFile(join(out, 'index.html'), html)

// The space between two sections belonged to the page. Some sections bring
// their own margin and some do not, so the only way to know what is missing is
// to measure this build: shoot it, compare each gap with the live one, and put
// the difference on the wrapper. The shots it takes are the first build shots.
let tuned = ''
if (wide && !flags['no-tune']) {
  const measure = (w) => {
    const base = join(capture, 'shots', `build-${w}`)
    execFileSync(process.execPath, [fileURLToPath(new URL('./shoot.mjs', import.meta.url)), join(out, 'index.html'), '--width', String(w), '--out', base, ...(page.theme === 'dark' ? ['--theme', 'dark'] : [])], { stdio: 'pipe' })
    return shot(`build-${w}`)
  }
  try {
    let big = await measure(1440)
    let small = phone ? await measure(390) : null
    // A carousel or a wide picture that the live page cuts off at the window's edge.
    if ((big.overflowX && !wide.overflowX) || (small?.overflowX && !phone.overflowX)) { clipped = true; pageRules.unshift('html,body{overflow-x:clip}') }
    // Containers first: they change heights, and so the gaps measured after them.
    let moved = 0
    for (const s of page.sections) if (placement(s.order, big, small)) moved++
    // An absolutely placed part whose anchor sat above the section on the live
    // page: here it would answer to the page and land at its top. Only those
    // wrappers become the anchor, the others stay as the live page had them.
    // A sticky root holds on only as far as its wrapper reaches, and the
    // wrapper ends where the section does: the wrapper takes the pin instead.
    const pinRule = p => `position:sticky;top:${/^-?[\d.]+px$/.test(p.top) ? p.top : '0px'};z-index:${/^-?\d+$/.test(p.z) ? p.z : 10}`
    for (const s of page.sections) {
      const p = wide?.pins.get(s.order)
      const q = phone?.pins.get(s.order)
      if (!rootedOrders.has(s.order) || (!p && !q)) continue
      pinned++
      if (p) pinnedWide.add(s.order)
      if (p) pageRules.push(`.mm-wrap-${s.order}{${pinRule(p)}}`)
      if (phone && !q) phoneRules.push(`.mm-wrap-${s.order}{position:static}`)
      else if (q && (!p || pinRule(p) !== pinRule(q))) phoneRules.push(`.mm-wrap-${s.order}{${pinRule(q)}}`)
    }
    for (const s of page.sections) {
      if (!big.adrift.has(s.order) && !small?.adrift.has(s.order)) continue
      anchored++; moved++
      if (!pinnedWide.has(s.order)) pageRules.push(`.mm-wrap-${s.order}{position:relative}`)
    }
    const firstSmall = small
    if (moved || clipped) {
      await writePageCss()
      big = await measure(1440)
      small = phone ? await measure(390) : null
    }
    // Check the phone width against that second shot. A wrapper padding that
    // left its section further from the live box is taken back. A section whose
    // own gutter is wrong at this width (written for the desktop: 24 px a side
    // where the live phone page has 8) gets the live box on its root instead.
    // A third shot decides: of "no rule", "padding" and "root", the nearest stays.
    if (phone && small && firstSmall) {
      const dist = (a, b) => (a && b ? Math.abs(a.x - b.x) + Math.abs(a.w - b.w) : Infinity)
      const tries = []
      for (const s of page.sections) {
        const live = phone.byOrder.get(s.order)
        const now = dist(small.byOrder.get(s.order), live)
        if (!live || now <= 4 || now === Infinity) continue
        const cls = `.mm-wrap-${s.order}`
        const right = phone.inner - live.x - live.w
        const fits = live.x >= 0 && right >= -1
        const root = rootedOrders.has(s.order) && fits ? `${cls}{padding-inline:0}${cls} > [data-mm-section="${s.order}"]{margin-inline:${live.x}px ${Math.max(0, right)}px;width:auto;max-width:none}` : null
        const padAt = phoneRules.findIndex(r => r.startsWith(`${cls}{padding-inline:`))
        const t = { order: s.order, cls, live, root, pad: padAt >= 0 ? phoneRules[padAt] : null, before: dist(firstSmall.byOrder.get(s.order), live), now }
        if (!t.root && t.before >= t.now) continue
        if (padAt >= 0) phoneRules.splice(padAt, 1)
        if (t.root) phoneRules.push(t.root)
        // The desktop container rule can carry the padding too: off for this try.
        else if (pageRules.some(r => r.startsWith(`${cls}{max-width:`) && r.includes('padding-inline:'))) { t.zero = `${cls}{padding-inline:0}`; phoneRules.push(t.zero) }
        tries.push(t)
      }
      if (tries.length) {
        await writePageCss()
        const third = await measure(390)
        for (const t of tries) {
          const after = dist(third.byOrder.get(t.order), t.live)
          // Nearer than what the second shot had: the try stays.
          if (after < t.now) { if (t.root) regut++; else unpadded++; continue }
          const added = t.root || t.zero
          if (added) phoneRules.splice(phoneRules.indexOf(added), 1)
          if (t.pad) phoneRules.push(t.pad)
        }
        await writePageCss()
        small = await measure(390)
      }
    }
    for (const [order, liveGap] of wide.gaps) {
      const d = liveGap - (big.gaps.get(order) ?? liveGap)
      const dSmall = small && phone.gaps.has(order) ? phone.gaps.get(order) - (small.gaps.get(order) ?? phone.gaps.get(order)) : null
      if (Math.abs(d) > 4) { spaced++; pageRules.push(`.mm-wrap-${order}{margin-top:${d}px}`) }
      if (dSmall !== null && Math.abs(dSmall - (Math.abs(d) > 4 ? d : 0)) > 4) phoneRules.push(`.mm-wrap-${order}{margin-top:${dSmall}px}`)
    }
    await writePageCss()
    tuned = `${spaced} gaps between sections set to the live page's${clipped ? '; sideways overflow cut off at the window, as on the live page' : ''}`
  } catch (e) {
    tuned = `space between sections not checked (${String(e?.stderr || e?.message || e).split('\n').find(Boolean)?.slice(0, 120)})`
  }
}
// What the build's own script found, read from the shots just taken of it: a recorded control whose button is
// not in the build (the live page showed other words than the capture: another language, another version) is said here.
let behaviorLine = `${recorded} menus, tabs, accordion items and view switches answer as on the live page: js/behavior.js shows the copy of each one taken there`
if (wired) {
  const seen = []
  for (const [w, label] of [[1440, '1440 px'], [390, '390 px']]) {
    try {
      const b = JSON.parse(await readFile(join(capture, 'shots', `build-${w}.json`), 'utf8')).behavior
      if (b) seen.push({ label, ...b })
    } catch {}
  }
  const lost = seen.flatMap(s => s.missing.map(m => ({ ...m, at: s.label })))
  if (seen.length && !lost.length) behaviorLine = `menus, tabs, accordion items and view switches answer as on the live page (${seen.map(s => `${s.wired} at ${s.label}`).join(', ')}): js/behavior.js shows the copy of each one taken there`
  else if (lost.length) {
    const names = [...new Set(lost.map(m => `"${String(m.text || '(icon)').slice(0, 30)}"`))]
    behaviorLine = `menus, tabs, accordion items and view switches: ${seen.map(s => `${s.wired} of ${s.wired + s.missing.length} found in the build at ${s.label}`).join(', ')} (js/behavior.js).\n  Not found: ${names.slice(0, 5).join(', ')}${names.length > 5 ? `, and ${names.length - 5} more` : ''}. The record names a button that is not in the captured markup with those words. That happens when the live page showed this machine another language or version than the one captured (a site that picks it from the visitor's country; --locale on measure.mjs live changes the language the browser asks for). Wire those by hand (step 5).`
  }
}
console.log(`Assembled ${page.sections.length} sections  ->  ${short(join(out, 'index.html'))}\n  ${links.length} stylesheets in css/, ${Object.keys(map).length} asset files in assets/\n  your changes go in css/fixes.css and js/site.js (kept when this runs again)${wired ? `\n  ${behaviorLine}` : ''}${inherited ? `\n  text settings the live page sets on its root, given to every section: ${inherited}` : ''}\n  ${wide ? `each section's styles limited to its own wrapper (.mm-wrap-N)${pageColor && pageColor !== liveBody ? `; page background ${pageColor}, painted by a wrapper on the live page` : ''}${backed ? `; ${backed} wrappers given the color behind them` : ''}${queried ? `; ${queried} wrappers stand in for the container their @container rules answer to` : ''}${stood || loose.length ? `\n  ${stood ? `${stood} canvas ${stood === 1 ? 'scene shows' : 'scenes show'} a still of the live one (the drawing is a script and is not rebuilt)` : ''}${loose.length ? `${stood ? '; ' : ''}no place in the code for ${loose.join(', ')}: put the picture where the scene was` : ''}` : ''}\n  ${contained} sections placed in the container measured on the live page (the others bring their own)${tuned ? `; ${tuned}` : ''}${anchored ? `; ${anchored} wrapper${anchored > 1 ? 's' : ''} made the anchor of an absolutely placed part` : ''}${pinned ? `; ${pinned} wrapper${pinned > 1 ? 's' : ''} pinned like the sticky section inside (it follows the page down)` : ''}${regut ? `; ${regut} section${regut > 1 ? 's' : ''} given the live page's side margins at 390 px (the captured ones were the desktop's)` : ''}${unpadded ? `; ${unpadded} phone padding${unpadded > 1 ? 's' : ''} taken back after a second look` : ''} (css/page.css)${phone ? '' : '; no live-390 shot, so nothing set for small screens'}` : 'no live-1440 shot yet: sections span the whole window (shoot the live page first, then run this again)'}\nMeasure it:  node measure.mjs build "${short(capture)}" "${short(join(out, 'index.html'))}"`)
