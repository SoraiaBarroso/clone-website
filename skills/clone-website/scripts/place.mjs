#!/usr/bin/env node
// place.mjs - put the captured sections into a framework project as components.
//
//   node place.mjs <capture folder> --out <components folder> [--as react|vue] [--prefix Landing] [--base clone/] [--force]
//
// An html capture (the default, and the complete one) becomes one component per
// section that renders the section's markup exactly as returned, next to its
// stylesheet:
//     Pricing.jsx        the component (React) or Pricing.vue (Vue)
//     pricing.html.js    the markup as a string, untouched
//     pricing.css        the section's stylesheet, each rule limited to this
//                        section's wrapper (two sections can use one class
//                        name for different things)
// Nothing is converted or retyped, so the first measured pass shows the capture
// itself. Turning a section into hand-shaped JSX or a Vue template is the
// cleanup pass, done one section at a time with score.mjs as the check.
//
// A jsx or vue capture is copied as it is: the component is renamed after its
// section and its root gets the marker.
//
// Every section root carries data-mm-section="<order>". page.css gives each
// wrapper (.mm-wrap-<order>) the container width measured on the live page,
// when the live page has been shot, and makes it the container the section's
// @container rules answer to when the live page had one above it. The script prints the imports and the page
// composition. Existing files are left alone unless --force is given.
//
// When the live page's controls were recorded (measure.mjs live), it also
// writes behavior.js: imported once the sections are on the page, it makes the
// menus, tabs, accordion items and view switches answer as on the live page,
// from the copies taken there. --base is the public path the capture's files
// are served from, the same one localize.mjs is given (default clone/).
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, inheritedTextRule, parseArgs, publicBase, scopeCss } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help', 'force'])
if (flags.help || !rest[0] || !flags.out) fail('Usage: node place.mjs <capture folder> --out <components folder> [--as react|vue] [--prefix Landing] [--base clone/] [--force]', flags.help ? 0 : 1)
const capture = resolve(rest[0])
const out = resolve(String(flags.out))
if (!existsSync(join(capture, 'page.json'))) fail(`No page.json in ${capture} - run fetch-page.mjs first.`)
const page = JSON.parse(await readFile(join(capture, 'page.json'), 'utf8'))
const prefix = typeof flags.prefix === 'string' ? flags.prefix : ''
const target = page.framework === 'jsx' ? 'react' : page.framework === 'vue' ? 'vue' : String(flags.as || '').toLowerCase()
if (!['react', 'vue'].includes(target)) fail(`This capture is ${page.framework}: say which components to write with --as react or --as vue.\n(For Astro, Svelte or plain pages, copy the section files yourself: their markup is valid as it is.)`)
await mkdir(out, { recursive: true })

const write = async (name, text) => { if (!existsSync(join(out, name)) || flags.force) await writeFile(join(out, name), text) }
const pascal = (slug) => {
  const name = String(slug).split(/[^a-zA-Z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('')
  return prefix + (/^[A-Za-z]/.test(name) ? name : `Section${name}`)
}
// The root is the first real element: after the <style> block in a jsx file
// (a fragment: <> <style/> <root/> </>), inside <template> in a vue file.
const markRoot = (code, order, from = 0) => code.slice(0, from) + code.slice(from).replace(/<([a-zA-Z][\w.-]*)(?=[\s>/])/, `<$1 data-mm-section="${order}"`)

// Containers, from the live page's measured boxes (same rule as assemble.mjs).
const boxes = async (name) => {
  const file = join(capture, 'shots', `${name}.json`)
  if (!existsSync(file)) return null
  const j = JSON.parse(await readFile(file, 'utf8'))
  return { width: j.width, inner: j.inner || j.width, body: j.bodyBackground, behind: new Map((j.sections || []).filter(x => x.found && !x.hidden && x.backdrop).map(x => [x.order, x.backdrop])), containers: new Map((j.sections || []).filter(x => x.container).map(x => [x.order, x.container])), inherits: j.inherits, head: j.head, title: j.title, byOrder: new Map((j.sections || []).filter(x => x.found && !x.hidden).map(x => [x.order, x.box])) }
}
const wide = await boxes('live-1440')
const phone = await boxes('live-390')
const rules = ['.mm-wrap{display:flow-root}']
// Text settings the live page sets on its root: every section inherits them there, so the wrappers give them here.
const inherited = inheritedTextRule('.mm-wrap', wide?.inherits)
if (inherited) rules.push(inherited)
// The color a wrapper above the section painted behind it on the live page.
const behind = [...(wide?.behind || [])].filter(([, color]) => color !== wide.body)
// One color behind every section is the page's: one rule, and a line in the output to set it on the page too.
const pageColor = behind.length && behind.length === wide.byOrder.size && new Set(behind.map(([, c]) => c)).size === 1 ? behind[0][1] : null
if (pageColor) rules.push(`.mm-wrap{background-color:${pageColor}}`)
else for (const [order, color] of behind) rules.push(`.mm-wrap-${order}{background-color:${color}}`)
let contained = 0
for (const s of page.sections) {
  const box = wide?.byOrder.get(s.order)
  if (!box || wide.inner - box.w <= 16 || Math.abs(box.x - (wide.inner - box.w) / 2) > 4) continue
  const small = phone?.byOrder.get(s.order)
  const pad = small && small.x > 0 && small.x <= 64 && Math.abs(small.x * 2 + small.w - phone.inner) <= 4 ? small.x : 0
  contained++
  rules.push(`.mm-wrap-${s.order}{max-width:${box.w + pad * 2}px;margin-inline:auto;${pad ? `padding-inline:${pad}px;` : ''}box-sizing:border-box}`)
}
const placed = []
const used = new Set()
for (const s of page.sections) {
  let name = pascal(s.slug.split('-').slice(0, 4).join('-'))
  if (used.has(name)) name += s.order
  used.add(name)
  const code = await readFile(join(capture, s.files.code), 'utf8')
  const stem = s.files.code.split('/').pop().replace(/^\d+-/, '').replace(/\.\w+$/, '')
  const css = s.files.css ? `${stem}.css` : null
  if (css) {
    const sheet = await readFile(join(capture, s.files.css), 'utf8')
    // A jsx or vue capture keeps its rules in the component; its .css holds @keyframes only.
    await write(css, page.framework === 'html' ? scopeCss(sheet, `.mm-wrap-${s.order}`) : sheet)
    // @container rules answer to a container above the section on the live page: the wrapper becomes it.
    const above = wide?.containers.get(s.order)
    if (above && /@container\b/.test(sheet)) rules.push(`.mm-wrap-${s.order}{container-type:inline-size${above.name ? `;container-name:${above.name}` : ''}}`)
  }
  const file = `${name}.${target === 'react' ? 'jsx' : 'vue'}`

  if (page.framework === 'jsx') {
    const styleEnd = code.indexOf('</style>')
    const from = styleEnd >= 0 ? styleEnd + 8 : Math.max(0, code.indexOf('return'))
    await write(file, markRoot(code, s.order, from).replace(/export default function \w+\s*\(/, `export default function ${name}(`))
  } else if (page.framework === 'vue') {
    await write(file, markRoot(code, s.order, Math.max(0, code.indexOf('<template>') + 10)))
  } else {
    // html or tailwind markup: kept as a string, rendered as it is.
    await write(`${stem}.html.js`, `// Section ${s.order}: ${s.label.replace(/\*\//g, '')}\n// The markup exactly as captured. Replace this file and the component with real ${target === 'react' ? 'JSX' : 'template'} code in the cleanup pass.\nexport default ${JSON.stringify(markRoot(code, s.order))}\n`)
    if (target === 'react') {
      await write(file, `import html from './${stem}.html.js'\n${css ? `import './${css}'\n` : ''}\nexport default function ${name}() {\n  return <div className="mm-wrap mm-wrap-${s.order}" dangerouslySetInnerHTML={{ __html: html }} />\n}\n`)
    } else {
      await write(file, `<script setup>\nimport html from './${stem}.html.js'\n${css ? `import './${css}'\n` : ''}</script>\n\n<template>\n  <div class="mm-wrap mm-wrap-${s.order}" v-html="html" />\n</template>\n`)
    }
  }
  placed.push({ order: s.order, name, file, css, label: s.label, wrapped: page.framework !== 'jsx' && page.framework !== 'vue' })
}

await write('page.css', rules.join('\n') + '\n')

// What each menu, tab, accordion item and view switch shows once it is used,
// copied on the live page (behavior.mjs --states). Written again on every run.
const base = publicBase(typeof flags.base === 'string' ? flags.base : 'clone/')
const behaviorData = {}
const behaviorFolders = []
let recorded = 0
if (page.framework === 'html') {
  for (const [key, name] of [['wide', 'live-behavior-states'], ['phone', 'live-behavior-390-states']]) {
    const file = join(capture, 'shots', `${name}.json`)
    if (!existsSync(file)) continue
    try {
      behaviorData[key] = JSON.parse((await readFile(file, 'utf8')).split('mm-asset:').join(`${base}behavior/`).split('mm-local:').join(base))
      if (existsSync(join(capture, 'shots', name))) behaviorFolders.push(join(capture, 'shots', name))
      recorded = Math.max(recorded, behaviorData[key].controls.filter(c => c.regions || c.floats).length)
    } catch { delete behaviorData[key] }
  }
}
const wired = Object.keys(behaviorData).length > 0
if (wired) {
  await writeFile(join(out, 'behavior-data.js'), `// Written by place.mjs from the record of the live page, and written again on every run.\nif (typeof window !== 'undefined') window.__mmBehavior = ${JSON.stringify(behaviorData)};\n`)
  await copyFile(fileURLToPath(new URL('./runtime/behavior.js', import.meta.url)), join(out, 'behavior-runtime.js'))
  await writeFile(join(out, 'behavior.js'), `// The menus, tabs, accordion items and view switches of the live page, from the copies taken there.\n// Import this in the browser once the sections are on the page; it is safe to call again after they change.\nimport './behavior-data.js'\nimport './behavior-runtime.js'\n\nexport function startBehavior () {\n  if (typeof window !== 'undefined' && window.__mmBehaviorSetup) window.__mmBehaviorSetup()\n}\nstartBehavior()\n`)
}

const wide2 = Math.max(...placed.map(x => x.file.length))
const attr = target === 'react' ? 'className' : 'class'
const lines = [
  `Placed ${placed.length} sections in ${out}`,
  ...placed.map(p => `  ${String(p.order).padStart(2, '0')}  ${p.file.padEnd(wide2)}  ${p.label.slice(0, 48)}`),
  `  page.css: ${wide ? `${contained} sections given the container width measured on the live page` : 'no live-1440 shot yet, so no container widths (shoot the live page, then run this again with --force)'}`,
  ...(pageColor ? [`  the live page paints ${pageColor} behind every section from a wrapper, not from <body>: set it as the page background too`] : []),
  '',
  'Compose them in page order:',
  '',
  "import './page.css'",
  ...placed.map(p => `import ${p.name} from './${p.file}'`),
  '',
  ...placed.map(p => (p.wrapped ? `<${p.name} />` : `<div ${attr}="mm-wrap mm-wrap-${p.order}"><${p.name} /></div>`)),
  '',
  ...(wired
    ? [
        `Behavior: ${recorded} menus, tabs, accordion items and view switches answer as on the live page once behavior.js runs in the browser, after the sections are on the page:`,
        target === 'react' ? "  useEffect(() => { import('./behavior.js') }, [])      (in a client component of the page)" : "  onMounted(() => import('./behavior.js'))              (in the page's <script setup>)",
        ...(behaviorFolders.length ? [`  its pictures: copy the files in ${behaviorFolders.map(f => f.split(/[\\/]/).slice(-1)[0] + '/').join(' and ')} (under ${join(capture, 'shots')}) to the public folder as ${base}behavior/`] : []),
        ''
      ]
    : []),
  'Next: copy the assets to the public folder, run localize.mjs over this folder, add design/fonts.css to the global styles',
  '(html captures already carry their font rules). The space between sections is not set: the score report lists it.'
]
console.log(lines.join('\n'))
