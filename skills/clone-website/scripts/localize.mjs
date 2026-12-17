#!/usr/bin/env node
// localize.mjs - point the build at local copies of the captured images, videos and fonts.
//
//   node localize.mjs --map <capture>/assets/assets.json --base rebuild/ <file or folder>...
//
// Every remote address listed in assets.json is replaced, in place, by
// <base><file name>. --base rebuild/ means "/rebuild/ from the site root"
// (written without the first slash, which Git Bash on Windows would turn into
// a Windows path); --base ./assets/ stays relative. Copy
// <capture>/assets/files/* to the folder the base is served from first
// (public/rebuild/ in Next, Vite, Nuxt and Astro). It only touches addresses
// that are still remote, so it is safe to run again after adding sections;
// it cannot undo a wrong base, so check the first run's output.
import { readFile, writeFile, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fail, parseArgs, publicBase, rewriteAssets } from './lib.mjs'

const { flags, rest } = parseArgs(process.argv.slice(2), ['help'])
if (flags.help || !flags.map || !flags.base || !rest.length) fail('Usage: node localize.mjs --map <capture>/assets/assets.json --base rebuild/ <file or folder>...', flags.help ? 0 : 1)

const map = JSON.parse(await readFile(String(flags.map), 'utf8'))
const base = publicBase(flags.base)
const TEXT = /\.(html?|css|scss|less|jsx?|tsx?|mjs|vue|svelte|astro|liquid|php|mdx?)$/i
const SKIP = new Set(['node_modules', '.git', '.next', '.nuxt', '.output', 'dist', 'build', '.miromiro'])

async function walk (path, out = []) {
  const info = await stat(path).catch(() => null)
  if (!info) fail(`Not found: ${path}`)
  if (info.isFile()) { if (TEXT.test(path)) out.push(path); return out }
  for (const name of await readdir(path)) {
    if (SKIP.has(name)) continue
    await walk(join(path, name), out)
  }
  return out
}

let files = 0
let total = 0
for (const target of rest) {
  for (const file of await walk(resolve(target))) {
    const before = await readFile(file, 'utf8')
    const { text, count } = rewriteAssets(before, map, base)
    if (!count) continue
    await writeFile(file, text)
    files++
    total += count
    console.log(`  ${String(count).padStart(3)}  ${file}`)
  }
}
console.log(total ? `${total} addresses in ${files} files now point at ${base}` : 'No remote asset addresses left to replace.')
