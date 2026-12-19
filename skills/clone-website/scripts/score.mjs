#!/usr/bin/env node
// score.mjs - how close is the build to the live page, section by section.
//
//   node score.mjs --ref <shot> --build <shot> [--out <dir>] [--pass 90] [--all] [--zoom <order>]
//
// <shot> is what shoot.mjs wrote, named without its extension (it reads the
// .png and the .json). Sections are paired by their order number and compared
// as full-width strips, so a section that grew 200 px does not push every
// section after it out of line.
//
// Writes <dir>/report.json and one picture per section under the pass mark
// (<dir>/NN-name.png: live | build | where they differ), and prints the
// sections worst first with what to fix. With --all, a picture for every section.
// --zoom <order> adds NN-name.zoom.png for one section: the 400 px where it
// differs most at full size, live above build above the difference.
// A plain image path works too (e.g. the API screenshot): the page is then
// compared in 800 px strips from the top.
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fail, inheritedText, launchBrowser, parseArgs, short, slugify } from './lib.mjs'

const { flags } = parseArgs(process.argv.slice(2), ['help', 'all'])
if (flags.help || !flags.ref || !flags.build) fail('Usage: node score.mjs --ref <shot> --build <shot> [--out <dir>] [--pass 90] [--all] [--zoom <order>]', flags.help ? 0 : 1)
const passMark = Math.max(1, Math.min(100, Number(flags.pass || 90)))
const zoomOrder = flags.zoom !== undefined && flags.zoom !== true ? Number(flags.zoom) : null

async function loadShot (arg) {
  const raw = resolve(String(arg))
  if (/\.(png|webp|jpe?g)$/i.test(raw) && existsSync(raw) && !existsSync(raw.replace(/\.\w+$/, '.json'))) return { image: raw, meta: null }
  const base = raw.replace(/\.(png|json)$/i, '')
  if (!existsSync(`${base}.png`)) fail(`No screenshot at ${base}.png - run shoot.mjs first.`)
  const meta = existsSync(`${base}.json`) ? JSON.parse(await readFile(`${base}.json`, 'utf8')) : null
  return { image: `${base}.png`, meta }
}
const ref = await loadShot(flags.ref)
const build = await loadShot(flags.build)
const outDir = resolve(String(flags.out || join(dirname(build.image), '..', 'compare')))

// Pair sections by order; fall back to plain strips when either side has none.
const located = shot => (shot.meta?.sections || []).filter(s => s.found && s.box?.h > 0)
const refSections = located(ref)
const buildSections = located(build)
const paired = refSections.length > 0 && buildSections.length > 0
const pairs = []
if (paired) {
  const byOrder = new Map(buildSections.map(s => [s.order, s]))
  for (const r of refSections) pairs.push({ order: r.order, label: r.label || byOrder.get(r.order)?.label || `Section ${r.order}`, ref: r, build: byOrder.get(r.order) || null })
}

const type = p => (/\.webp$/i.test(p) ? 'image/webp' : /\.jpe?g$/i.test(p) ? 'image/jpeg' : 'image/png')
const browser = await launchBrowser()
let results
try {
  const page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage()
  // Both pictures are served from one made-up origin, so the canvas can read their pixels.
  await page.route('http://compare.invalid/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/ref') return route.fulfill({ body: await readFile(ref.image), contentType: type(ref.image) })
    if (path === '/build') return route.fulfill({ body: await readFile(build.image), contentType: type(build.image) })
    return route.fulfill({ body: '<!doctype html><title>compare</title>', contentType: 'text/html' })
  })
  await page.goto('http://compare.invalid/')
  results = await page.evaluate(async ({ pairs, paired, passMark, wantAll, zoomOrder }) => {
    const load = src => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('could not read ' + src)); i.src = src })
    const [refImg, buildImg] = await Promise.all([load('/ref'), load('/build')])
    const W = Math.min(refImg.naturalWidth, buildImg.naturalWidth)
    const PREVIEW_H = 5000
    // As tall as the picture limit: a section under 5,000 px is one chunk, so
    // its score does not depend on where a chunk border falls.
    const SCORE_CHUNK_H = 5000
    const strip = (img, y, h, w = W, scale = 1) => {
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale))
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx.imageSmoothingQuality = 'high'
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, y, w, h, 0, 0, c.width, c.height)
      return { c, ctx }
    }
    // The color a strip is mostly made of: its background.
    const backdrop = (d) => {
      const counts = new Map()
      let best = 0; let key = 0
      for (let i = 0; i < d.length; i += 16) {
        const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4)
        const n = (counts.get(k) || 0) + 1
        counts.set(k, n)
        if (n > best) { best = n; key = k }
      }
      return [((key >> 8) & 15) * 17, ((key >> 4) & 15) * 17, (key & 15) * 17]
    }
    // Two shares: of the whole strip, and of its drawn area. "Drawn" is every
    // pixel that is not plain background in either strip, or that differs: an
    // empty white strip against white with a few lines of text is 98% the same
    // by area and 0% the same by content. The score is the mean of the two.
    // A pixel only counts as different when nothing within `reach` pixels of it
    // on the other side has its color either: the same text drawn half a pixel
    // lower is the same text.
    const differing = (a, b, w, limit, reach, onDiff) => {
      const h = a.length / 4 / w
      const ba = backdrop(a); const bb = backdrop(b)
      const near = (src, i, other, x, y) => {
        const r = src[i]; const g = src[i + 1]; const bl = src[i + 2]
        for (let dy = -reach; dy <= reach; dy++) {
          const yy = y + dy
          if (yy < 0 || yy >= h) continue
          for (let dx = -reach; dx <= reach; dx++) {
            const xx = x + dx
            if (xx < 0 || xx >= w) continue
            const j = (yy * w + xx) * 4
            if (Math.abs(r - other[j]) <= limit && Math.abs(g - other[j + 1]) <= limit && Math.abs(bl - other[j + 2]) <= limit) return true
          }
        }
        return false
      }
      let diff = 0; let drawn = 0
      for (let y = 0, i = 0; y < h; y++) {
        for (let x = 0; x < w; x++, i += 4) {
          const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
          const inkA = Math.max(Math.abs(a[i] - ba[0]), Math.abs(a[i + 1] - ba[1]), Math.abs(a[i + 2] - ba[2])) > 24
          const inkB = Math.max(Math.abs(b[i] - bb[0]), Math.abs(b[i + 1] - bb[1]), Math.abs(b[i + 2] - bb[2])) > 24
          if (d > limit && !(near(a, i, b, x, y) && near(b, i, a, x, y))) { diff++; drawn++; if (onDiff) onDiff(i >> 2); continue }
          if (inkA || inkB) drawn++
        }
      }
      const total = w * h
      return { diff, drawn, total }
    }
    const measure = (ry, rh, by, bh, label, order, wantPicture) => {
      const shared = Math.min(rh, bh, refImg.naturalHeight - ry, buildImg.naturalHeight - by)
      // A section that starts below the end of a picture has nothing to compare.
      if (shared <= 0) return { match: 0, layout: 0, pixels: 0, refHeight: rh, buildHeight: bh, worst: null, picture: null }
      const h = Math.max(1, shared)
      const displayH = Math.min(h, PREVIEW_H)
      const rows = new Uint32Array(h)
      const mask = new Uint8Array(W * displayH)
      const fineCounts = { diff: 0, drawn: 0, total: 0 }
      const coarseCounts = { diff: 0, drawn: 0, total: 0 }
      const addCounts = (sum, part) => { sum.diff += part.diff; sum.drawn += part.drawn; sum.total += part.total }
      // Scan the full shared section height without allocating one enormous
      // canvas; accumulate pixel counts before computing whole-section ratios.
      for (let offset = 0; offset < h; offset += SCORE_CHUNK_H) {
        const chunkH = Math.min(SCORE_CHUNK_H, h - offset)
        const A = strip(refImg, ry + offset, chunkH); const B = strip(buildImg, by + offset, chunkH)
        const a = A.ctx.getImageData(0, 0, W, chunkH).data; const b = B.ctx.getImageData(0, 0, W, chunkH).data
        addCounts(fineCounts, differing(a, b, W, 40, 2, p => {
          const row = offset + ((p / W) | 0)
          rows[row]++
          if (row < displayH) mask[row * W + (p % W)] = 1
        }))
        const sA = strip(refImg, ry + offset, chunkH, W, 0.25); const sB = strip(buildImg, by + offset, chunkH, W, 0.25)
        addCounts(coarseCounts, differing(sA.ctx.getImageData(0, 0, sA.c.width, sA.c.height).data, sB.ctx.getImageData(0, 0, sB.c.width, sB.c.height).data, sA.c.width, 26, 1))
      }
      const errorShare = c => (c.diff / c.total + (c.drawn < c.total * 0.001 ? 0 : c.diff / c.drawn)) / 2
      const fine = errorShare(fineCounts)
      const coarse = errorShare(coarseCounts)
      const heightRatio = Math.min(rh, bh) / Math.max(rh, bh)
      const match = Math.round(100 * (1 - (0.6 * coarse + 0.4 * fine)) * heightRatio)
      // The 120 px band with the most differing pixels.
      let worst = null
      if (h > 240) {
        const band = 120
        let sum = 0
        for (let y = 0; y < band; y++) sum += rows[y]
        let best = sum; let at = 0
        for (let y = band; y < h; y++) { sum += rows[y] - rows[y - band]; if (sum > best) { best = sum; at = y - band + 1 } }
        if (best / (band * W) > 0.05) worst = { from: at, to: at + band, differing: Math.round(100 * best / (band * W)) }
      }
      let picture = null
      if (wantPicture) {
        const tall = displayH
        const pw = Math.min(W, 520)
        const scale = Math.min(pw / W, 2000 / tall)
        const cw = Math.round(W * scale); const ch = Math.round(tall * scale)
        const gap = 12; const head = 26
        const c = document.createElement('canvas')
        c.width = cw * 3 + gap * 2; c.height = ch + head
        const ctx = c.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.fillStyle = '#1b1b1f'; ctx.fillRect(0, 0, c.width, c.height)
        ctx.fillStyle = '#fff'; ctx.font = '13px system-ui, sans-serif'; ctx.textBaseline = 'middle'
        const title = `${String(order).padStart(2, '0')} ${label}`.slice(0, 46)
        ctx.fillText(`live - ${title}`, 6, head / 2)
        ctx.fillText(`build (${bh - rh >= 0 ? '+' : ''}${bh - rh} px tall)`, cw + gap + 6, head / 2)
        ctx.fillText(`difference - ${match}% match${displayH < h ? ` (preview: first ${displayH}px)` : ''}`, (cw + gap) * 2 + 6, head / 2)
        ctx.drawImage(refImg, 0, ry, W, Math.min(rh, displayH), 0, head, cw, Math.round(Math.min(rh, displayH) * scale))
        ctx.drawImage(buildImg, 0, by, W, Math.min(bh, displayH), cw + gap, head, cw, Math.round(Math.min(bh, displayH) * scale))
      // The illustration shows the first 5,000 px; score and worst-band search cover all of h.
        const D = strip(buildImg, by, displayH)
        const img = D.ctx.getImageData(0, 0, W, displayH); const d = img.data
        for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
          if (mask[p]) { d[i] = 255; d[i + 1] = 0; d[i + 2] = 190 } else {
            const g = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]
            d[i] = d[i + 1] = d[i + 2] = 255 - (255 - g) * 0.35
          }
        }
        D.ctx.putImageData(img, 0, 0)
        ctx.drawImage(D.c, 0, 0, W, displayH, (cw + gap) * 2, head, cw, Math.round(displayH * scale))
        picture = c.toDataURL('image/png')
      }
      return { match, layout: Math.round(100 * (1 - coarse)), pixels: Math.round(100 * (1 - fine)), refHeight: rh, buildHeight: bh, worst, picture }
    }

    // One section's worst 400 px at full size: live, build, difference, stacked.
    const zoom = (ry, rh, by, bh, worst, title) => {
      const tall = Math.min(400, rh, bh)
      const from = Math.max(0, Math.min((worst ? worst.from : 0) - 140, Math.min(rh, bh) - tall))
      const A = strip(refImg, ry + from, tall); const B = strip(buildImg, by + from, tall)
      const a = A.ctx.getImageData(0, 0, W, tall).data; const b = B.ctx.getImageData(0, 0, W, tall).data
      const mask = new Uint8Array(W * tall)
      differing(a, b, W, 40, 2, (p) => { mask[p] = 1 })
      const D = strip(buildImg, by + from, tall)
      const img = D.ctx.getImageData(0, 0, W, tall); const d = img.data
      for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
        if (mask[p]) { d[i] = 255; d[i + 1] = 0; d[i + 2] = 190 } else { const g = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = 255 - (255 - g) * 0.35 }
      }
      D.ctx.putImageData(img, 0, 0)
      const head = 24
      const c = document.createElement('canvas')
      c.width = W; c.height = (tall + head) * 3
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#1b1b1f'; ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#fff'; ctx.font = '13px system-ui, sans-serif'; ctx.textBaseline = 'middle'
      const rows = [[A.c, `live - ${title} - ${from} to ${from + tall} px from the section's top`], [B.c, 'build'], [D.c, 'difference']]
      rows.forEach(([canvas, text], k) => { ctx.fillText(text, 6, k * (tall + head) + head / 2); ctx.drawImage(canvas, 0, k * (tall + head) + head) })
      return c.toDataURL('image/png')
    }

    const out = []
    if (paired) {
      for (const p of pairs) {
        if (!p.build) { out.push({ order: p.order, label: p.label, missing: true, match: 0, refHeight: p.ref.box.h }); continue }
        const first = measure(p.ref.box.y, p.ref.box.h, p.build.box.y, p.build.box.h, p.label, p.order, false)
        const withPicture = wantAll || first.match < passMark
        const row = { order: p.order, label: p.label, ...(withPicture ? measure(p.ref.box.y, p.ref.box.h, p.build.box.y, p.build.box.h, p.label, p.order, true) : first) }
        row.p = p
        // The side-by-side picture shows a wide section at a third of its size:
        // a short one is unreadable there, so it gets its zoom without being asked.
        if (zoomOrder === p.order || (row.match < passMark && Math.min(p.ref.box.h, p.build.box.h) < 320)) row.zoom = zoom(p.ref.box.y, p.ref.box.h, p.build.box.y, p.build.box.h, row.worst, `${String(p.order).padStart(2, '0')} ${p.label}`.slice(0, 60))
        out.push(row)
      }
      // And the worst section always has one.
      const worstRow = out.filter(r => !r.missing && r.match < passMark).sort((a, b) => a.match - b.match)[0]
      if (worstRow && !worstRow.zoom) worstRow.zoom = zoom(worstRow.p.ref.box.y, worstRow.p.ref.box.h, worstRow.p.build.box.y, worstRow.p.build.box.h, worstRow.worst, `${String(worstRow.order).padStart(2, '0')} ${worstRow.label}`.slice(0, 60))
      for (const r of out) delete r.p
    } else {
      const H = Math.min(refImg.naturalHeight, buildImg.naturalHeight)
      const band = 800
      for (let y = 0, n = 1; y < H; y += band, n++) {
        const h = Math.min(band, H - y)
        if (h < 40) break
        const label = `${y}-${y + h} px from the top`
        const first = measure(y, h, y, h, label, n, false)
        out.push({ order: n, label, ...(wantAll || first.match < passMark ? measure(y, h, y, h, label, n, true) : first) })
      }
    }
    return { width: W, refSize: [refImg.naturalWidth, refImg.naturalHeight], buildSize: [buildImg.naturalWidth, buildImg.naturalHeight], sections: out }
  }, { pairs, paired, passMark, wantAll: !!flags.all, zoomOrder })
} finally {
  await browser.close()
}

// ── What the two pages say about themselves (text, images, fonts) ───────────
const norm = t => String(t || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()
function colorsDiffer (a, b) {
  const pa = /rgb\((\d+), (\d+), (\d+)\)/.exec(a || ''); const pb = /rgb\((\d+), (\d+), (\d+)\)/.exec(b || '')
  if (!pa || !pb) return false
  return Math.max(Math.abs(pa[1] - pb[1]), Math.abs(pa[2] - pb[2]), Math.abs(pa[3] - pb[3])) > 10
}
// The start of an issue that is worth a look even in a section over the mark:
// the score barely moves when one line of text is missing from view.
const UNSEEN = 'cannot be seen:'
// The start of an issue no change to the build wins back: the live page did
// not load a picture in this run, or a script draws the part.
const OUTSIDE = 'not the build:'
const squash = t => norm(t).replace(/\s+/g, '')
const quote = list => `${list.slice(0, 4).map(l => JSON.stringify(l.slice(0, 60))).join(', ')}${list.length > 4 ? ', ...' : ''}`
function facts (r, b, moves) {
  const issues = []
  if (!r || !b) return issues
  const have = new Set((b.text || []).map(norm))
  const blob = norm((b.text || []).join(' '))
  const missing = (r.text || []).filter(l => !have.has(norm(l)) && !blob.includes(norm(l)))
  // A line the build holds and does not show is another fault than a line it lacks.
  const stowedB = squash((b.stowed || []).join(' '))
  const hidden = stowedB ? missing.filter(l => stowedB.includes(squash(l))) : []
  const gone = missing.filter(l => !hidden.includes(l))
  if (gone.length) issues.push(`${gone.length} of ${r.text.length} text lines are not in the build: ${quote(gone)}`)
  if (hidden.length) issues.push(`${hidden.length} of ${r.text.length} text lines are in the build's code but hidden (display: none, or inside a part that is closed): ${quote(hidden)}. The live page shows them at this width: show them in css/fixes.css, or open the part in js/site.js`)
  // The other way round: the build shows what the live page keeps closed.
  const stowedR = squash((r.stowed || []).join(' '))
  const shown = new Set((r.text || []).map(norm))
  const blobR = norm((r.text || []).join(' '))
  const extra = stowedR ? (b.text || []).filter(l => !shown.has(norm(l)) && !blobR.includes(norm(l)) && stowedR.includes(squash(l))) : []
  if (extra.length) issues.push(`${extra.length} text lines show in the build that the live page keeps hidden at this width: ${quote(extra)}. Hide them in css/fixes.css (a panel the capture caught open, or the other width's copy of a block)`)
  const liveUnseen = new Set((r.unseen || []).map(norm))
  const unseen = (b.unseen || []).filter(l => !liveUnseen.has(norm(l)))
  if (unseen.length) issues.push(`${UNSEEN} ${unseen.length} text line${unseen.length > 1 ? 's are' : ' is'} in the build but fully transparent: ${quote(unseen)} (${moves ? 'the live section plays an animation, so the live page may hide the same text at another moment: check it by eye before changing it' : 'a state caught mid-animation: make it visible, or wire the script that shows it'})`)
  if (r.images?.broken?.length) issues.push(`${OUTSIDE} ${r.images.broken.length} image${r.images.broken.length > 1 ? 's' : ''} did not load on the live page in this run (${r.images.broken.slice(0, 2).join(', ')}), so the live picture has a gap there. Run "measure.mjs live" again before trusting this score`)
  const undrawn = (r.canvases || 0) - (b.stills || 0)
  if (undrawn > 0) issues.push(`${OUTSIDE} ${undrawn} of ${r.canvases} canvas scene${r.canvases > 1 ? 's' : ''} here ${undrawn > 1 ? 'have' : 'has'} no still in the build. A script draws them on the live page, so no CSS wins these points: put a picture in its place, or leave it and say so`)
  if (b.images?.broken?.length) issues.push(`${b.images.broken.length} images do not load: ${b.images.broken.slice(0, 3).join(', ')}`)
  if ((r.images?.count || 0) !== (b.images?.count || 0)) issues.push(`${b.images?.count || 0} images, the live section has ${r.images?.count || 0}`)
  if ((r.videos || 0) > (b.videos || 0)) issues.push(`${r.videos - (b.videos || 0)} video(s) missing`)
  const fontsOff = (r.fonts || []).filter(f => !(b.fonts || []).includes(f))
  if (fontsOff.length) issues.push(`font not used in the build: ${fontsOff.join(', ')} (build uses ${(b.fonts || []).join(', ') || 'none'})`)
  if (r.heading && b.heading) {
    for (const k of ['fontSize', 'fontWeight']) if (r.heading[k] !== b.heading[k]) issues.push(`heading ${k}: ${b.heading[k]}, live has ${r.heading[k]}`)
    if (colorsDiffer(r.heading.color, b.heading.color)) issues.push(`heading color: ${b.heading.color}, live has ${r.heading.color}`)
    for (const [k, label] of [['letterSpacing', 'letter-spacing'], ['wordSpacing', 'word-spacing'], ['variantNumeric', 'font-variant-numeric'], ['featureSettings', 'font-feature-settings']]) {
      if (r.heading[k] !== undefined && b.heading[k] !== undefined && r.heading[k] !== b.heading[k]) issues.push(`heading ${label}: ${b.heading[k]}, live has ${r.heading[k]}`)
    }
    // Same words, same size, another width: the letters or the gaps between them are drawn differently.
    if (r.heading.width && b.heading.width && norm(r.heading.text) === norm(b.heading.text) && r.heading.fontSize === b.heading.fontSize && Math.abs(r.heading.width - b.heading.width) >= 3) {
      issues.push(`the heading's words are ${b.heading.width} px wide, ${r.heading.width} px on the live page, at the same size: a text setting differs (see "Whole page" for what the sections inherit), or the font file is another one`)
    }
  }
  // The same words set in another size or line height. Line height is the one
  // that hides: the letters look right and every block is a few px taller.
  if (r.type?.length && b.type?.length) {
    const mine = new Map(b.type.map(x => [norm(x.t), x]))
    const px = v => (/px$/.test(v || '') ? parseFloat(v) : null)
    const off = { size: [], line: [] }
    let both = 0
    for (const x of r.type) {
      const y = mine.get(norm(x.t))
      if (!y) continue
      both++
      if (px(x.s) !== null && px(y.s) !== null && Math.abs(px(x.s) - px(y.s)) >= 0.5) off.size.push(`${JSON.stringify(x.t.slice(0, 30))} ${y.s}, live has ${x.s}`)
      else if (x.l !== y.l && (px(x.l) === null || px(y.l) === null || Math.abs(px(x.l) - px(y.l)) >= 1)) off.line.push(`${JSON.stringify(x.t.slice(0, 30))} ${y.l} at ${y.s}, live has ${x.l}`)
    }
    if (off.size.length) issues.push(`${off.size.length} of ${both} text lines are in another font size: ${off.size.slice(0, 3).join('; ')}`)
    if (off.line.length) issues.push(`${off.line.length} of ${both} text lines have another line height: ${off.line.slice(0, 3).join('; ')}${off.line.length >= 3 ? ' (when it is most lines of a section, the section root carries a line-height in px where the live page inherits a factor such as 1.5: set the factor on the root)' : ''}`)
  }
  // A transparent root on either side says nothing: the color then comes from an ancestor.
  if (colorsDiffer(r.background, b.background)) issues.push(`background: ${b.background}, live has ${r.background}`)
  return issues
}

await mkdir(outDir, { recursive: true })
// Pictures from an earlier run would show sections as they no longer are.
for (const name of await readdir(outDir)) if (/^\d\d-.*\.png$/.test(name)) await unlink(join(outDir, name)).catch(() => {})
const zoomed = []
const refByOrder = new Map(refSections.map(s => [s.order, s]))
const buildByOrder = new Map(buildSections.map(s => [s.order, s]))
const sections = []
for (const s of results.sections) {
  const issues = []
  if (s.missing) issues.push('this section is not in the build (no element carries its data-mm-section number)')
  else {
    const dh = s.buildHeight - s.refHeight
    if (Math.abs(dh) > Math.max(12, s.refHeight * 0.02)) issues.push(`${Math.abs(dh)} px ${dh > 0 ? 'taller' : 'shorter'} than live (${s.buildHeight} vs ${s.refHeight})`)
    if (s.worst) issues.push(`most different between ${s.worst.from} and ${s.worst.to} px from the section's top`)
    if (paired) {
      const r = refByOrder.get(s.order); const b = buildByOrder.get(s.order)
      if (r?.hidden) issues.push('the live section was invisible when it was shot (a fade-in that never ran): shoot the live page again with --wait 2000 before trusting this score')
      if (r && b && (Math.abs(r.box.w - b.box.w) > 8 || Math.abs(r.box.x - b.box.x) > 8)) issues.push(`width: ${b.box.w} px starting ${b.box.x} px from the left, live is ${r.box.w} px starting at ${r.box.x} (a page container or its side padding is missing or different)`)
      issues.push(...facts(r, b, r?.moves || b?.moves))
    }
  }
  let picture
  const stem = join(outDir, `${String(s.order).padStart(2, '0')}-${slugify(s.label, 28) || 'section'}`)
  if (s.picture) {
    picture = `${stem}.png`
    await writeFile(picture, Buffer.from(s.picture.split(',')[1], 'base64'))
  }
  let zoomPicture
  if (s.zoom) {
    zoomPicture = `${stem}.zoom.png`
    await writeFile(zoomPicture, Buffer.from(s.zoom.split(',')[1], 'base64'))
    zoomed.push(zoomPicture)
  }
  // Pages are shot up to a fixed height. A section that reaches past it is only partly in the picture.
  const refBox = refByOrder.get(s.order)?.box
  const inPicture = refBox && refBox.h > 0 ? Math.max(0, Math.min(1, (results.refSize[1] - refBox.y) / refBox.h)) : 1
  const cut = !s.missing && inPicture < 0.98
  if (cut) issues.unshift(`only the first ${Math.round(inPicture * 100)}% of this section is in the picture (it stops at ${results.refSize[1]} px), so the score covers that part`)
  if (!s.missing && s.match < passMark && !issues.filter(i => !i.startsWith('most different')).length) issues.push(`the measured facts agree (size, text, images, fonts, heading), so the cause is visual: open the picture${zoomPicture ? ' and its zoom' : `, or run again with --zoom ${s.order} for that part at full size`}`)
  // A section a script keeps moving on the live page (shoot.mjs watched it
  // change) is one frame of many in each picture: below the mark, it is set
  // aside instead of being called a miss.
  const moving = !s.missing && s.match < passMark && paired && (refByOrder.get(s.order)?.moves || buildByOrder.get(s.order)?.moves) && Math.abs(s.buildHeight - s.refHeight) <= Math.max(4, s.refHeight * 0.01)
  if (moving) issues.unshift('a script keeps this section moving on the live page (a demo that plays, a carousel), so the two pictures show different moments: compare it by eye, and by the facts below if any')
  sections.push({ order: s.order, label: s.label, match: s.match, layout: s.layout, pixels: s.pixels, refHeight: s.refHeight, buildHeight: s.buildHeight, pass: s.match >= passMark, moving: moving || undefined, cut: cut ? Math.round(inPicture * 100) : undefined, issues, picture, zoom: zoomPicture })
}
const weight = s => Math.max(1, s.refHeight || 1)
// Not judged: a section a script keeps moving, and one that is less than half in the picture.
const aside = s => s.moving || (s.cut !== undefined && s.cut < 50)
const judged = sections.filter(s => !aside(s))
const overall = judged.length ? Math.round(judged.reduce((n, s) => n + s.match * weight(s), 0) / judged.reduce((n, s) => n + weight(s), 0)) : null

const pageIssues = []
// Two pages in two languages: every text line is "missing" and every score is
// low, for a reason that is not in the build.
if (paired) {
  const liveLines = refSections.flatMap(s => s.text || [])
  const buildBlob = norm(buildSections.flatMap(s => s.text || []).join(' '))
  const shared = liveLines.filter(l => buildBlob.includes(norm(l))).length
  if (liveLines.length >= 20 && shared / liveLines.length < 0.35) {
    pageIssues.push(`only ${Math.round(shared / liveLines.length * 100)}% of the live page's text is in the build (live starts ${JSON.stringify(String(liveLines[0]).slice(0, 50))}): this machine may be shown another language or version of the page than the API read. Shoot the live page again with --locale set to the capture's language (measure.mjs live <cap> --locale en-US), or measure against the capture itself with --reference`)
  }
}
if (build.meta?.overflowX) pageIssues.push(`the build scrolls sideways: ${build.meta.overflowX} px wider than the window`)
if (build.meta?.failedRequests?.length) pageIssues.push(`${build.meta.failedRequests.length} requests fail in the build: ${build.meta.failedRequests.slice(0, 3).map(f => f.url).join(', ')}`)
if (build.meta?.consoleErrors?.length) pageIssues.push(`${build.meta.consoleErrors.length} script errors in the build: ${build.meta.consoleErrors[0]}`)
if (results.refSize[0] !== results.buildSize[0]) pageIssues.push(`the two pictures are not the same width (${results.refSize[0]} vs ${results.buildSize[0]} px): shoot both with the same --width`)
if (paired && ref.meta && build.meta && Math.abs(ref.meta.height - build.meta.height) > 40) pageIssues.push(`page height: ${build.meta.height} px, live is ${ref.meta.height} px`)
// What the live page sets once, on its root, for all its text. It is in no section's code.
if (paired && ref.meta?.inherits && build.meta?.inherits) {
  const mine = new Map(inheritedText(build.meta.inherits))
  for (const [name, value] of inheritedText(ref.meta.inherits)) {
    if (mine.get(name) !== value) pageIssues.push(`the live page gives all its text ${name}: ${value} from its root; the build's sections get ${mine.get(name) || 'the default'}. Set it on the wrappers (.mm-wrap) or the page root: it changes letter shapes or the gaps between words in every section`)
  }
}
const cutSections = sections.filter(s => s.cut !== undefined)
if (cutSections.length) pageIssues.push(`the picture stops at ${results.refSize[1]} px: ${cutSections.map(s => `section ${String(s.order).padStart(2, '0')} is ${s.cut}% in it`).join(', ')}${cutSections.some(s => s.cut < 50) ? ' (under half: not counted, check it by eye)' : ''}`)
// The space between two sections belongs to the page, not to either section,
// so it does not come with them and no section's score shows it.
if (paired) {
  const gaps = (list) => { const m = new Map(); const sorted = [...list].sort((a, b) => a.order - b.order); for (let i = 1; i < sorted.length; i++) m.set(sorted[i].order, { gap: sorted[i].box.y - (sorted[i - 1].box.y + sorted[i - 1].box.h), after: sorted[i - 1].order }); return m }
  const live = gaps(refSections); const mine = gaps(buildSections)
  for (const [order, l] of live) {
    const b = mine.get(order)
    if (!b || b.after !== l.after || Math.abs(b.gap - l.gap) <= 12 || (l.gap < 0 && b.gap <= 0)) continue
    pageIssues.push(`space between sections ${String(l.after).padStart(2, '0')} and ${String(order).padStart(2, '0')}: ${b.gap} px, live has ${l.gap} px (set it on the wrapper around section ${String(order).padStart(2, '0')})`)
  }
  const liveFonts = ref.meta?.loadedFonts; const myFonts = build.meta?.loadedFonts
  if (liveFonts && myFonts) for (const f of liveFonts) if (!myFonts.includes(f)) pageIssues.push(`the live page loads a font file for "${f}", the build loads none: its text is drawn in a fallback font (add the @font-face rule and the file)`)
}
const unpaired = buildSections.filter(s => !refByOrder.has(s.order)).map(s => s.order)
if (paired && unpaired.length) pageIssues.push(`build sections with no live counterpart: ${unpaired.join(', ')}`)

const report = {
  comparedAt: new Date().toISOString(),
  ref: ref.image,
  build: build.image,
  width: results.width,
  mode: paired ? 'sections' : 'strips',
  passMark,
  overall,
  passed: judged.filter(s => s.pass).length,
  total: judged.length,
  moving: sections.filter(s => s.moving).map(s => s.order),
  pageIssues,
  sections
}
await writeFile(join(outDir, 'report.json'), JSON.stringify(report, null, 2))

const worstFirst = [...sections].sort((a, b) => a.match - b.match)
const lines = [
  `Match ${overall === null ? 'not scoreable' : `${overall}%`} at ${results.width} px wide - ${report.passed} of ${report.total} ${paired ? 'sections' : 'strips'} at or above ${passMark}%`,
  report.moving.length ? `${report.moving.length} more section${report.moving.length > 1 ? 's are' : ' is'} moved by a script on the live page (${report.moving.map(n => String(n).padStart(2, '0')).join(', ')}): two pictures of ${report.moving.length > 1 ? 'them' : 'it'} never agree, so ${report.moving.length > 1 ? 'they are' : 'it is'} left out of the figure above and marked "moves" below` : null,
  paired ? null : '(no section positions on one side, so the page was compared in 800 px strips from the top; one height difference shifts every strip after it)',
  '',
  '  #   match  layout  pixels  height        section',
  ...sections.map(s => s.buildHeight === undefined
    ? `  ${String(s.order).padStart(2, '0')}   --     --      --      missing       ${s.label.slice(0, 44)}`
    : s.cut !== undefined && s.cut < 50
    ? `  ${String(s.order).padStart(2, '0')}   --     --      --      ${`${s.buildHeight - s.refHeight >= 0 ? '+' : ''}${s.buildHeight - s.refHeight} px`.padEnd(12)}  ${s.label.slice(0, 44)}  ~ cut off, not judged`
    : s.buildHeight === undefined
    ? `  ${String(s.order).padStart(2, '0')}   --     --      --      missing       ${s.label.slice(0, 44)}`
    : `  ${String(s.order).padStart(2, '0')}   ${String(s.match).padStart(3)}%   ${String(s.layout).padStart(3)}%    ${String(s.pixels).padStart(3)}%   ${`${s.buildHeight - s.refHeight >= 0 ? '+' : ''}${s.buildHeight - s.refHeight} px`.padEnd(12)}  ${s.label.slice(0, 44)}${s.cut !== undefined && s.cut < 50 ? '  ~ cut off' : s.pass ? '' : s.moving ? '  ~ moves' : '  <- fix'}`),
  ''
]
const failing = worstFirst.filter(s => !s.pass && !aside(s))
if (!judged.length) {
  lines.push('No stable, sufficiently visible sections to score. Compare the moving/cut-off sections by eye; the overall score is not available.')
} else if (failing.length) {
  lines.push('Fix first, worst on top:')
  for (const s of failing.slice(0, 6)) {
    lines.push(`  ${String(s.order).padStart(2, '0')} ${s.label.slice(0, 50)} (${s.match}%)`)
    for (const i of s.issues.slice(0, 6)) lines.push(`       - ${i}`)
    if (s.picture) lines.push(`       picture: ${short(s.picture)}`)
    if (s.zoom) lines.push(`       zoom, full size: ${short(s.zoom)}`)
  }
  if (failing.length > 6) lines.push(`  ...and ${failing.length - 6} more in report.json`)
} else {
  lines.push(`Every ${paired ? 'section' : 'strip'}${report.moving.length ? ' that holds still' : ''} is at or above the pass mark.`)
}
// Small content errors can be hidden by a high pixel score. Surface them as
// well as text that is present but invisible.
const contentMismatch = i => i.startsWith(UNSEEN) || /text lines (?:are not in the build|are in the build's code but hidden|show in the build that the live page keeps hidden)/.test(i)
const quiet = sections.filter(s => s.pass && s.issues.some(contentMismatch))
if (quiet.length) {
  lines.push('', 'Over the mark, but check content and visibility:')
  for (const s of quiet) {
    lines.push(`  ${String(s.order).padStart(2, '0')} ${s.label.slice(0, 50)} (${s.match}%)`)
    for (const i of s.issues.filter(contentMismatch)) lines.push(`       - ${i}`)
  }
}
const movers = sections.filter(s => s.moving)
if (movers.length) {
  lines.push('', 'Moves on the live page (not counted, compare by eye):')
  for (const s of movers) {
    lines.push(`  ${String(s.order).padStart(2, '0')} ${s.label.slice(0, 50)} (${s.match}%)`)
    for (const i of s.issues.slice(1).filter(i => !i.startsWith('most different') && !i.startsWith('the measured facts agree')).slice(0, 4)) lines.push(`       - ${i}`)
    if (s.picture) lines.push(`       picture: ${short(s.picture)}`)
  }
}
if (pageIssues.length) lines.push('', 'Whole page:', ...pageIssues.map(i => `  - ${i}`))
lines.push('', `Report: ${short(join(outDir, 'report.json'))}`)
console.log(lines.filter(l => l !== null).join('\n'))
