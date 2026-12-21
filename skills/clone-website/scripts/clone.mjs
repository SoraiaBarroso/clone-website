#!/usr/bin/env node
// clone.mjs - a page to a measured plain HTML + CSS site, in one command.
//
//   node clone.mjs <url> --out <site folder> [--capture <dir>]
//                  [--from <pagePreviewUrl> --sections <file.json>]   (no key: see preview.mjs)
//                  [--reference] [--by-section] [--max-credits 200] [--allow-partial] [--theme dark] [--skip design,fonts,shot,media] [--tokens css|tailwind]
//
// The four steps a plain site needs, in order, with the paths filled in:
//   fetch-page.mjs   the page as code, design file, fonts, assets and media
//   measure.mjs live the live page as the reference, at 1440 and 390 px
//   assemble.mjs     index.html, one stylesheet per section, local assets
//   measure.mjs build  the score per section at both widths, and the behavior
//
// The whole run takes 3 to 8 minutes, most of it in steps 2 and 4: give the
// command that long, or run it in the background. If it is cut short, carry on
// with the step it was in (the earlier ones are on disk and a repeated capture
// is not charged again).
//
// It stops at the first step that fails and passes its exit code on (4 = this
// key has no whole-page access: run again with --by-section). For a React or
// Vue project use the steps one by one: place.mjs takes assemble's place.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, loadChromium, parseArgs } from './lib.mjs'
import { captureName } from './preview.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'by-section', 'fresh', 'allow-partial', 'reference'])
if (flags.help || !rest[0] || typeof flags.out !== 'string') {
  fail('Usage: node clone.mjs <url> --out <site folder> [--capture <dir>] [--by-section] [--max-credits 200] [--allow-partial] [--theme dark] [--skip design,fonts,shot,media] [--tokens css|tailwind]\n       node clone.mjs <url> --out <site folder> --from <pagePreviewUrl | page.html> --sections <file.json> [--reference]     (no key)', flags.help ? 0 : 1)
}
let pageUrl
try { pageUrl = new URL(/^https?:\/\//i.test(rest[0]) ? rest[0] : `https://${rest[0]}`) } catch { fail(`Not a web address: ${rest[0]}`) }
const site = resolve(flags.out)
const cap = resolve(typeof flags.capture === 'string'
  ? flags.capture
  : join('.miromiro', captureName(pageUrl)))

const step = (title, script, args) => {
  console.log(`\n━━ ${title} ━━`)
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(`./${script}`, import.meta.url)), ...args], { stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
const passed = ['max-credits', 'theme', 'skip', 'tokens', 'from', 'sections'].flatMap(name => (typeof flags[name] === 'string' ? [`--${name}`, flags[name]] : []))

// Checked before the capture, so a first run stops here and not after the page is read.
await loadChromium()

console.log('This takes 3 to 8 minutes. If it is cut short, run the remaining steps one by one: nothing already done is lost.')
step('1 of 4  Capture', 'fetch-page.mjs', [pageUrl.href, '--out', cap, ...passed, ...(flags['by-section'] ? ['--by-section'] : []), ...(flags.fresh ? ['--fresh'] : [])])
const capture = JSON.parse(readFileSync(join(cap, 'page.json'), 'utf8'))
if (capture.status === 'partial' && !flags['allow-partial']) {
  const missing = ['pending', 'skipped', 'failed', 'empty'].filter(k => capture[k]?.length).map(k => `${capture[k].length} ${k}`).join(', ')
  const cut = capture.sections?.filter(s => s.truncated).length || 0
  const detail = [missing, cut ? `${cut} truncated` : '', capture.assets?.failed?.length ? `${capture.assets.failed.length} asset downloads failed` : '', capture.media?.failed?.length ? `${capture.media.failed.length} media downloads failed` : ''].filter(Boolean).join('; ')
  const notes = capture.notes?.length ? ` Notes: ${capture.notes.slice(0, 4).join(' ')}` : ''
  fail(`Capture is partial${detail ? ` (${detail})` : ''}. Review ${join(cap, 'page.json')} and complete or accept the omissions before building.${notes} To proceed knowingly, rerun with --allow-partial.`, 5)
}
step('2 of 4  The live page, as the reference (1 to 3 minutes)', 'measure.mjs', ['live', cap, ...(flags.reference ? ['--reference'] : [])])
step('3 of 4  Build (under a minute)', 'assemble.mjs', [cap, '--out', site])
step('4 of 4  Measure (1 to 3 minutes)', 'measure.mjs', ['build', cap, join(site, 'index.html')])
console.log(`\nSite: ${join(site, 'index.html')}\nCapture, shots and reports: ${cap}`)
