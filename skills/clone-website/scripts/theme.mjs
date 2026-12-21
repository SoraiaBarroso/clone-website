#!/usr/bin/env node
// Whether a page has a light and a dark look, before anything is captured.
//
//   node theme.mjs <url> [--locale en-US]
//
// It opens the page twice in a real browser, once as a visitor whose system
// asks for light and once as one whose system asks for dark, and compares
// the colors both got. No API call, no credits, about ten seconds.
//
//   both     the page follows the visitor's setting: ask the user which one
//            to clone, and capture the dark one with --theme dark.
//   one      the page looks the same to both visitors: capture it as it is.
//
// A page whose dark look is only behind a button of its own (no answer to the
// system setting) reads as "one": the capture then holds the look it loads in.
// Exit codes: 0 answered, 1 bad usage, 3 the page could not be opened.
import { fail, launchBrowser, parseArgs, pageLocale } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help'])
const target = rest[0]
if (flags.help || !target) fail('Usage: node theme.mjs <url> [--locale en-US]', flags.help ? 0 : 1)
let url
try { url = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`) } catch { fail(`Not an address: ${target}`) }

// The colors a visitor meets: the page's own ground, then the large blocks and the text of the first screens.
const read = () => {
  const rgb = (text) => { const m = /rgba?\(([^)]+)\)/.exec(text || ''); if (!m) return null; const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number); return p.length >= 3 && (p[3] === undefined || p[3] > 0.5) ? p.slice(0, 3) : null }
  const lum = c => Math.round(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
  const ground = rgb(getComputedStyle(document.body).backgroundColor) || rgb(getComputedStyle(document.documentElement).backgroundColor)
  const blocks = []
  const texts = []
  let n = 0
  for (const el of document.body.querySelectorAll('*')) {
    if (++n > 6000 || blocks.length + texts.length > 400) break
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2 || r.top > innerHeight * 4) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    const bg = rgb(cs.backgroundColor)
    if (bg && r.width * r.height > 40000) blocks.push(lum(bg))
    if ([...el.childNodes].some(c => c.nodeType === 3 && c.nodeValue.trim().length > 2)) { const fg = rgb(cs.color); if (fg) texts.push(lum(fg)) }
  }
  const mean = list => list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null
  return { ground: ground ? lum(ground) : null, blocks: mean(blocks), text: mean(texts), counted: blocks.length + texts.length }
}

const browser = await launchBrowser()
const looks = {}
try {
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...pageLocale({ ...flags, theme: scheme }) })
    const page = await context.newPage()
    try {
      await page.goto(url.href, { waitUntil: 'load', timeout: 45000 })
      await page.waitForTimeout(1500)
      looks[scheme] = await page.evaluate(read)
    } finally { await context.close() }
  }
} catch (e) {
  await browser.close()
  fail(`The page could not be opened: ${String(e?.message || e).split('\n')[0]}`, 3)
}
await browser.close()

const { light, dark } = looks
// The text says most about a look: a dark page has light text, whatever color its body carries
// (many paint the ground on a wrapper and leave the body white). The ground is the second witness.
const groundOf = l => l.ground ?? l.blocks
const describe = l => l.text !== null ? (l.text >= 140 ? 'dark' : 'light') : groundOf(l) === null ? 'unknown' : groundOf(l) < 110 ? 'dark' : 'light'
const differ = (a, b, by) => a !== null && b !== null && Math.abs(a - b) >= by
const both = differ(light.text, dark.text, 50) || (differ(groundOf(light), groundOf(dark), 40) && differ(light.blocks, dark.blocks, 25))
const out = { url: url.href, schemes: both ? 'both' : 'one', light: describe(light), dark: describe(dark) }
console.log(both
  ? `both: ${url.host} has a light and a dark look, and follows the visitor's system setting.\n  Ask the user which one to clone. Light is the default; for the dark one add --theme dark to fetch-page.mjs or clone.mjs\n  (with the MiroMiro tools: theme "dark" on extract_page, and --theme dark on fetch-page.mjs --from).`
  : `one: ${url.host} looks the same to a visitor who asks for light and to one who asks for dark (a ${describe(light)} page).\n  Capture it as it is; no need to ask.`)
console.log(JSON.stringify(out))
