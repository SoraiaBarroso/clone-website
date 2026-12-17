#!/usr/bin/env node
// assemble.mjs - a plain HTML + CSS site from a capture, as the starting build.
//
//   node assemble.mjs <capture folder> --out <site folder> [--title "..."]
//
// For a project with no framework: index.html with every section in page
// order (each root marked data-mm-section for compare.mjs), one stylesheet per
// section under css/, and the captured images, videos and fonts under assets/.
// The capture must be --framework html (the default).
//
// A section comes back without the page container it sat in, so by itself it
// would span the whole window. When the live page has been shot first
// (<capture>/shots/live-1440, and live-390 for the side padding), each section
// that sits centered and narrower than the window gets a container of the
// width measured there. It then shoots its own output once per width and
// sets the space between sections to the live page's (--no-tune skips that).
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { fail, parseArgs, rewriteAssets } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'no-tune'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node assemble.mjs <capture folder> --out <site folder> [--title "..."]', flags.help ? 0 : 1)
const capture = resolve(rest[0])
const out = resolve(String(flags.out))
if (!existsSync(join(capture, 'page.json'))) fail(`No page.json in ${capture} - run capture.mjs first.`)
const page = JSON.parse(await readFile(join(capture, 'page.json'), 'utf8'))
if (page.framework !== 'html') fail(`This capture is ${page.framework}. A plain site needs the html one: run capture.mjs again without --framework (a page already captured today is not charged twice for the same framework, but html is a new extraction).`)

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
  return { width: j.width, byOrder: new Map(found.map(x => [x.order, x.box])), gaps }
}
const wide = await shot('live-1440')
const phone = await shot('live-390')
let contained = 0
let spaced = 0
const pageRules = []
const phoneRules = []
function wrapperRules (order) {
  const cls = `.mm-wrap-${order}`
  const box = wide?.byOrder.get(order)
  // A section that sits centered and narrower than the window was inside a container.
  if (box && wide.width - box.w > 16 && Math.abs(box.x - (wide.width - box.w) / 2) <= 4) {
    const small = phone?.byOrder.get(order)
    const pad = small && small.x > 0 && small.x <= 64 && Math.abs(small.x * 2 + small.w - phone.width) <= 4 ? small.x : 0
    contained++
    pageRules.push(`${cls}{max-width:${box.w + pad * 2}px;margin-inline:auto;${pad ? `padding-inline:${pad}px;` : ''}box-sizing:border-box}`)
  }
}

const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const links = []
const blocks = []
for (const s of page.sections) {
  const name = s.files.code.split('/').pop().replace(/\.html$/, '')
  let code = await readFile(join(capture, s.files.code), 'utf8')
  if (!page.assets?.base) code = rewriteAssets(code, map, 'assets/').text
  if (s.files.css) {
    let css = await readFile(join(capture, s.files.css), 'utf8')
    if (!page.assets?.base) css = rewriteAssets(css, map, '../assets/').text
    await writeFile(join(out, 'css', `${name}.css`), css)
    links.push(`  <link rel="stylesheet" href="css/${name}.css">`)
  }
  // The marker goes on the section's own root, so its measured box is the section's, not the wrapper's.
  const rooted = /^\s*<[a-zA-Z][\w-]*(?=[\s>])/.test(code)
  if (rooted) code = code.replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 data-mm-section="${s.order}"`)
  wrapperRules(s.order)
  blocks.push(`<!-- ${String(s.order).padStart(2, '0')} ${esc(s.label)} -->\n<div class="mm-wrap mm-wrap-${s.order}"${rooted ? '' : ` data-mm-section="${s.order}"`}>\n${code}\n</div>`)
}
// Measured on the live page at 1440 px and, below 700 px, at 390 px.
const writePageCss = () => writeFile(join(out, 'css', 'page.css'), `.mm-wrap{display:flow-root}\n${pageRules.join('\n')}\n${phoneRules.length ? `@media (max-width:700px){\n${phoneRules.join('\n')}\n}\n` : ''}`)
await writePageCss()
links.push('  <link rel="stylesheet" href="css/page.css">')
const host = new URL(page.url).hostname.replace(/^www\./, '')
const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(typeof flags.title === 'string' ? flags.title : host)}</title>
${links.join('\n')}
</head>
<body style="${esc(bodyStyle)}">
${blocks.join('\n\n')}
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
    execFileSync(process.execPath, [fileURLToPath(new URL('./shoot.mjs', import.meta.url)), join(out, 'index.html'), '--width', String(w), '--out', base], { stdio: 'pipe' })
    return shot(`build-${w}`)
  }
  try {
    const big = await measure(1440)
    const small = phone ? await measure(390) : null
    for (const [order, liveGap] of wide.gaps) {
      const d = liveGap - (big.gaps.get(order) ?? liveGap)
      const dSmall = small && phone.gaps.has(order) ? phone.gaps.get(order) - (small.gaps.get(order) ?? phone.gaps.get(order)) : null
      if (Math.abs(d) > 4) { spaced++; pageRules.push(`.mm-wrap-${order}{margin-top:${d}px}`) }
      if (dSmall !== null && Math.abs(dSmall - (Math.abs(d) > 4 ? d : 0)) > 4) phoneRules.push(`.mm-wrap-${order}{margin-top:${dSmall}px}`)
    }
    await writePageCss()
    tuned = `${spaced} gaps between sections set to the live page's`
  } catch (e) {
    tuned = `space between sections not checked (${String(e?.stderr || e?.message || e).split('\n').find(Boolean)?.slice(0, 120)})`
  }
}
console.log(`Assembled ${page.sections.length} sections  ->  ${join(out, 'index.html')}\n  ${links.length} stylesheets in css/, ${Object.keys(map).length} asset files in assets/\n  ${wide ? `${contained} sections given the container width measured on the live page${tuned ? `; ${tuned}` : ''} (css/page.css)${phone ? '' : '; no live-390 shot, so nothing set for small screens'}` : 'no live-1440 shot yet: sections span the whole window (shoot the live page first, then run this again)'}\nShoot it:  node shoot.mjs "${join(out, 'index.html')}" --out <capture>/shots/build-1440`)
