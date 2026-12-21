#!/usr/bin/env node
// measure.mjs - the measuring steps in one command each.
//
//   node measure.mjs live <capture folder> [--wait <ms>] [--no-watch] [--no-behavior] [--reference] [--locale en-US] [--theme dark]
//       The live page, as the reference: a picture and the section positions at
//       1440 and 390 px, and what the page does (scroll, hover, loops, what
//       accordions, tabs and menus show when opened, the phone menu included).
//       --reference measures <capture>/reference.html instead, for a live page
//       this machine cannot open.
//
//   node measure.mjs build <capture folder> <build url | index.html>
//                    [--only 1440|390|behavior] [--zoom <order>] [--pass 90] [--all] [--no-behavior]
//       The build against that reference: both widths shot and scored section
//       by section, then the behavior the build is missing. --only measures one
//       width, or only the behavior: all a fix needs while you are working on it.
//
// It runs shoot.mjs, score.mjs and behavior.mjs with the paths filled in.
// Everything lands in <capture>/shots, <capture>/compare and <capture>/compare-390.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, loadChromium, parseArgs, short } from './lib.mjs'

const USAGE = 'Usage: node measure.mjs live <capture folder> [--wait <ms>] [--no-watch] [--no-behavior] [--reference] [--locale en-US] [--theme dark]\n       node measure.mjs build <capture folder> <build url | index.html> [--only 1440|390|behavior] [--zoom <order>] [--pass 90] [--all] [--no-behavior]'
const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'no-watch', 'no-behavior', 'reference', 'all'])
const [mode, capArg, buildTarget] = rest
if (flags.help || !['live', 'build'].includes(mode) || !capArg) fail(USAGE, flags.help ? 0 : 1)
const cap = resolve(capArg)
const manifestPath = join(cap, 'page.json')
if (!existsSync(manifestPath)) fail(`No page.json in ${cap} - run fetch-page.mjs first.`)
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const shots = name => join(cap, 'shots', name)
// The language asked of the live page; the build is shot the same way.
const lang = typeof flags.locale === 'string' ? ['--locale', flags.locale] : []
// The color scheme the capture was read in: the live page and the build are both measured in it.
const dark = (typeof flags.theme === 'string' ? flags.theme : manifest.theme) === 'dark'
if (dark) lang.push('--theme', 'dark')
const scheme = dark ? ['--theme', 'dark'] : []
const WIDTHS = [1440, 390]

const run = (script, args) => new Promise(done => {
  execFile(process.execPath, [fileURLToPath(new URL(`./${script}`, import.meta.url)), ...args.map(String)], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
    done({ ok: !err, code: typeof err?.code === 'number' ? err.code : err ? 1 : 0, out: String(stdout).trimEnd(), err: String(stderr).trim() })
  })
})
let failed = 0
const show = (r) => {
  if (r.out) console.log(r.out + '\n')
  if (!r.ok) { failed = Math.max(failed, r.code || 1); console.log((r.err || 'failed with no message') + '\n') }
  return r.ok
}
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
const pass = (name, value) => (value !== undefined && value !== true ? [`--${name}`, value] : [])

// Once, here: each width runs its own script, and every one of them would say it again.
await loadChromium()

if (mode === 'live') {
  const useReference = !!flags.reference
  if (useReference && !existsSync(join(cap, 'reference.html'))) fail(`No reference.html in ${cap}.`)
  if (!useReference && !manifest.sections?.some(s => s.selector)) fail('This capture has no selectors, so its sections cannot be found on the live page. Run fetch-page.mjs again with --sections <file.json> (the `sections` list of the MiroMiro result), or add --reference to measure against MiroMiro\'s copy of the page.')
  const target = useReference ? join(cap, 'reference.html') : manifest.url
  const common = [...(useReference ? [] : ['--sections', manifestPath]), ...pass('wait', flags.wait), ...(flags['no-watch'] ? ['--no-watch'] : [])]
  const shoot = w => run('shoot.mjs', [target, '--width', w, '--out', shots(`live-${w}`), ...common, ...lang])
  let results = await Promise.all(WIDTHS.map(shoot))
  // A section whose fade-in never ran shows nothing in the reference. One more
  // try with a longer pause, unless the caller already chose one.
  for (const [i, w] of WIDTHS.entries()) {
    const hidden = (readJson(`${shots(`live-${w}`)}.json`)?.sections || []).filter(s => s.hidden).length
    if (results[i].ok && hidden && flags.wait === undefined) {
      console.log(`${hidden} section${hidden > 1 ? 's' : ''} still invisible at ${w} px: shooting again with a 2 second pause.\n`)
      results[i] = await run('shoot.mjs', [target, '--width', w, '--out', shots(`live-${w}`), ...common, ...lang, '--wait', 2000])
    }
  }
  const shotOk = results.map(show)
  if (!shotOk[0]) fail(`The live page could not be shot at 1440 px, so there is no reference yet.${useReference ? '' : `\nIf this machine cannot open the page, measure MiroMiro's copy instead: node measure.mjs live "${capArg}" --reference`}`, failed || 1)
  if (!flags['no-behavior']) {
    // The live page's controls are also copied in their open state, for the build to show (states.mjs).
    const from = useReference ? [] : ['--sections', manifestPath, '--states']
    const both = await Promise.all([
      run('behavior.mjs', [target, '--out', shots('live-behavior'), ...from, ...lang]),
      run('behavior.mjs', [target, '--width', 390, '--only', 'menu', '--out', shots('live-behavior-390'), ...from, ...lang])
    ])
    both.forEach(show)
  }
  if (useReference) console.log("Reference: MiroMiro's copy of the page (reference.html), not the live page. Say so when you report the match.\n")
  console.log(`Reference ready in ${short(join(cap, 'shots'))}. Build the page, then:\n  node measure.mjs build "${capArg}" <build url or index.html>`)
  process.exit(failed)
}

// ── build ────────────────────────────────────────────────────────────────────
if (!buildTarget) fail(USAGE)
const behaviorOnly = flags.only === 'behavior'
const only = flags.only !== undefined && !behaviorOnly ? Number(flags.only) : null
if (only !== null && !WIDTHS.includes(only)) fail('--only takes 1440, 390 or behavior.')
const widths = behaviorOnly ? [] : WIDTHS.filter(w => (only === null || only === w) && existsSync(`${shots(`live-${w}`)}.png`))
if (!widths.length && !behaviorOnly) fail(`No live reference in ${join(cap, 'shots')}${only ? ` at ${only} px` : ''}. Run first:  node measure.mjs live "${capArg}"`)
const compareDir = w => join(cap, w === 1440 ? 'compare' : `compare-${w}`)
// A reference from another day compares against a page that may have changed.
const shotAt = Date.parse(readJson(`${shots('live-1440')}.json`)?.shotAt || '')
const ageHours = Number.isFinite(shotAt) ? (Date.now() - shotAt) / 3600000 : 0
if (ageHours > 12) console.log(`Note: the live reference is ${Math.round(ageHours)} hours old. If the live page has changed since, run "measure.mjs live" again before trusting small differences.\n`)

// A failed shot or score must not leave an older report eligible for this run's summary.
for (const w of widths) {
  try {
    for (const name of readdirSync(compareDir(w))) if (/^\d\d-.*\.png$/.test(name)) unlinkSync(join(compareDir(w), name))
  } catch {}
  try { unlinkSync(join(compareDir(w), 'report.json')) } catch {}
}
const currentScores = new Map()
const built = await Promise.all(widths.map(w => run('shoot.mjs', [buildTarget, '--width', w, '--out', shots(`build-${w}`), ...scheme])))
for (const [i, w] of widths.entries()) {
  if (!built[i].ok) { show(built[i]); continue }
  // The shot's own warnings (sideways scroll, failed requests) are repeated by the score report.
  const scored = await run('score.mjs', ['--ref', shots(`live-${w}`), '--build', shots(`build-${w}`), '--out', compareDir(w), ...pass('pass', flags.pass), ...pass('zoom', flags.zoom), ...(flags.all ? ['--all'] : [])])
  console.log(`──────── ${w} px ────────`)
  if (show(scored)) currentScores.set(w, readJson(join(compareDir(w), 'report.json')))
}
const liveBehavior = `${shots('live-behavior')}.json`
const withBehavior = !flags['no-behavior'] && only === null && existsSync(liveBehavior)
if (behaviorOnly && !withBehavior) fail(`No live behavior record in ${join(cap, 'shots')}. Run first:  node measure.mjs live "${capArg}"`)
const livePhoneMenus = `${shots('live-behavior-390')}.json`
if (withBehavior) {
  for (const name of ['build-behavior.gaps.json', 'build-behavior-390.gaps.json']) {
    try { unlinkSync(shots(name)) } catch {}
  }
  console.log('──────── behavior ────────')
  const both = await Promise.all([
    run('behavior.mjs', [buildTarget, '--out', shots('build-behavior'), '--against', liveBehavior, ...scheme]),
    existsSync(livePhoneMenus) ? run('behavior.mjs', [buildTarget, '--width', 390, '--only', 'menu', '--out', shots('build-behavior-390'), '--against', livePhoneMenus, ...scheme]) : null
  ])
  both.filter(Boolean).forEach(show)
}

// The three figures the hand-over needs, in one place.
const summary = []
for (const w of widths) {
  const r = currentScores.get(w)
  if (r) summary.push(`${w} px: ${Number.isFinite(r.overall) ? `${r.overall}% match` : 'not scoreable (no stable, sufficiently visible sections)'}, ${r.passed} of ${r.total} sections at or above ${r.passMark}${r.moving?.length ? ` (${r.moving.length} moving, set aside)` : ''}`)
}
if (withBehavior) {
  const parts = [readJson(`${shots('build-behavior')}.gaps.json`), readJson(`${shots('build-behavior-390')}.gaps.json`)].filter(Boolean)
  const total = key => parts.reduce((n, g) => n + (g[key]?.checks || 0), 0)
  const left = key => parts.reduce((n, g) => n + (g[key]?.gaps.length || 0), 0)
  if (parts.length) {
    summary.push(`interactive controls (accordions, tabs, view switches, menus): ${total('works') - left('works')} of ${total('works')} passed the interaction check${left('works') ? '  <- wire the rest' : ''}`)
    if (total('presence')) summary.push(`feature presence only (carousels, forms, videos, embeds): ${total('presence') - left('presence')} of ${total('presence')} present; behavior not tested`)
    summary.push(`effects (scroll-in, loops, hover): ${total('effects') - left('effects')} of ${total('effects')} match${left('effects') ? ' (optional)' : ''}`)
  }
}
if (summary.length) console.log(`Summary\n${summary.map(s => `  ${s}`).join('\n')}`)
process.exit(failed)
