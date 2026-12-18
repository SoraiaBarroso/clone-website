# The scripts, one by one

`measure.mjs` and `clone.mjs` run the others with the paths filled in. Use a script by
itself when you need one step: another width, one more section, a reference that is not
the live page. Every script prints its usage with `--help`. `<cap>` is the capture folder.

| Script | What it does | Needs Chrome |
|---|---|---|
| `clone.mjs <url> --out <folder>` | Steps 1 to 4 into a plain HTML and CSS site | yes |
| `fetch-page.mjs <url>` | The page as code, design file, fonts, assets and media | no |
| `measure.mjs live <cap>` | Live page: shots at 1440 and 390 px, and its behavior | yes |
| `measure.mjs build <cap> <build>` | Build: shots, scores at both widths, behavior against live | yes |
| `assemble.mjs <cap> --out <folder>` | A plain site from an `html` capture | yes, for the spacing |
| `place.mjs <cap> --out <folder> --as react\|vue` | One component per section | no |
| `localize.mjs --map <cap>/assets/assets.json --base clone/ <folder>` | Points code at the local asset copies | no |
| `shoot.mjs <url or file> --out <name>` | One full-height picture and the section positions | yes |
| `score.mjs --ref <shot> --build <shot>` | One comparison, section by section, with pictures | yes |
| `behavior.mjs <url or file> --out <name>` | What one page does; `--against` lists what is missing | yes |

## fetch-page.mjs

```
node fetch-page.mjs <url> [--framework html|tailwind|jsx|vue] [--out <dir>] [--theme dark]
                          [--by-section] [--fresh] [--max-credits 200]
                          [--skip design,fonts,shot,media,assets] [--asset-base clone/]
node fetch-page.mjs <site> --list
```

- `--by-section`: one call per section (10 credits each). The route for a free key.
- `--max-credits`: the most a `--by-section` run, or the sections past the 14th, may spend.
- `--skip`: `design` (DESIGN.md, 20), `fonts` (5), `shot` (the API's picture of the live
  page, 5), `media` (SVG, video and Lottie lists and files, 5), `assets` (do not download
  the files the code uses). The image list costs 1 more unless both `shot` and `media`
  are skipped.
- `--asset-base clone/`: write the section files with their asset addresses already
  pointing at that public path, instead of running `localize.mjs` later.
- Exit codes: 2 no key, 4 the key has no whole-page access, 5 the capture failed.

## measure.mjs

```
node measure.mjs live <cap> [--wait <ms>] [--no-watch] [--no-behavior] [--reference]
node measure.mjs build <cap> <build url | index.html> [--only 1440|390] [--zoom <order>] [--pass 90] [--all] [--no-behavior]
```

- `--wait <ms>`: pause after scrolling, for pages whose content appears late.
- `--no-watch`: skip watching each section for movement (about three seconds a section).
- `--reference`: measure `<cap>/reference.html` instead of the live page.
- `--only`: one width, no behavior check. For the fix loop.
- `--zoom <order>`: adds `NN-name.zoom.png` for that section, its most different 400 px
  at full size.
- `--all`: a picture for every section, not only the ones under the mark.

Files: `<cap>/shots/live-1440`, `live-390`, `build-1440`, `build-390` (each a `.png` and a
`.json`), `live-behavior.json`, `build-behavior.json`, `build-behavior.gaps.json`;
`<cap>/compare/` and `<cap>/compare-390/` with `report.json` and the pictures.

## shoot.mjs, score.mjs, behavior.mjs

```
node shoot.mjs <url | file.html> --out <path without extension> [--width 1440] [--sections <page.json>] [--wait <ms>] [--no-watch]
node score.mjs --ref <shot> --build <shot> [--out <dir>] [--pass 90] [--all] [--zoom <order>]
node behavior.mjs <url | file.html> --out <path without extension> [--sections <page.json>] [--width 1440] [--against <live result>.json]
```

`shoot.mjs` finds sections by `--sections page.json` (the selectors MiroMiro reported: use
it for the live page), otherwise by `data-mm-section` (the build), otherwise by the
top-level blocks of `reference.html`. A third width works the same way: shoot both sides
with `--width 768` and score the pair.

`score.mjs` also takes a plain image on either side (for example `shots/live-api.webp`);
the page is then compared in 800 px strips from the top.

`behavior.mjs` only hovers, and clicks accordion and tab buttons. It never follows a link
or submits a form.
