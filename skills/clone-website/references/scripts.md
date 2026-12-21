# The scripts, one by one

`measure.mjs` and `clone.mjs` run the others with the paths filled in. Use a script by
itself when you need one step: another width, one more section, a reference that is not
the live page. Every script prints its usage with `--help`. `<cap>` is the capture folder.

| Script | What it does | Needs Chrome |
|---|---|---|
| `clone.mjs <url> --out <folder>` | Steps 1 to 4 into a plain HTML and CSS site | yes |
| `fetch-page.mjs <url> --from <link>` | The same folder from a MiroMiro preview link, without a key | no |
| `theme.mjs <url>` | Whether the page has a light and a dark look (`both` or `one`), before the capture | yes |
| `fetch-page.mjs <url>` | The page as code, design file, fonts, assets and media | no |
| `measure.mjs live <cap>` | Live page: shots at 1440 and 390 px, and its behavior | yes |
| `measure.mjs build <cap> <build>` | Build: shots, scores at both widths, behavior against live (`--only behavior` for step 5) | yes |
| `assemble.mjs <cap> --out <folder>` | A plain site from an `html` capture | yes, for the spacing |
| `place.mjs <cap> --out <folder> --as react\|vue` | One component per section | no |
| `localize.mjs --map <cap>/assets/assets.json --base clone/ <folder>` | Points code at the local asset copies | no |
| `shoot.mjs <url or file> --out <name>` | One full-height picture and the section positions | yes |
| `score.mjs --ref <shot> --build <shot>` | One comparison, section by section, with pictures | yes |
| `behavior.mjs <url or file> --out <name>` | What one page does and what each menu, tab and accordion shows; `--against` lists what is missing | yes |

## fetch-page.mjs

```
node fetch-page.mjs <url> [--framework html|tailwind|jsx|vue] [--out <dir>] [--theme dark]
                          [--by-section] [--fresh] [--max-credits 200]
                          [--skip design,fonts,shot,media,assets] [--asset-base clone/]
                          [--tokens css|tailwind|dtcg|json]
node fetch-page.mjs <url> --from <pagePreviewUrl | page.html> [--sections <file.json>] [--out <dir>]
node fetch-page.mjs <site> --list
```

- `--from`: no key. Reads a page that was captured with the MiroMiro tools from its
  `pagePreviewUrl`, or from the file that page's "Download HTML" button saves, and writes
  the same folder: sections, fonts, assets, `reference.html`, and the icons, pictures,
  videos and Lottie files the code names. Always `html`. The design file and the audio
  come from the tools.
- `--sections`: where each section sits on the live page, for a preview that does not say
  so itself. The `sections` list of an `extract_code` result (`order`, `label`,
  `selector`), or just the selectors in page order. An entry whose section is not in the
  preview is reported as `skipped`.

- `--theme dark`: the page's dark look, where it has one (`theme.mjs <url>` says whether
  it does, without a credit). It is written to `page.json`, and `measure.mjs` and
  `assemble.mjs` then open the live page and the build as a visitor who asks for dark.
  With `--from` it only records which look the preview holds.
- `--by-section`: one call per section (10 credits each). The route for a free key.
- `--max-credits`: the most a `--by-section` run, or the sections past the 14th, may spend.
- `--skip`: `design` (DESIGN.md, 20), `fonts` (5), `shot` (the API's picture of the live
  page, 5), `media` (SVG, video, audio and Lottie lists and files, 6), `assets` (do not download
  the files the code uses). The image list costs 1 more unless both `shot` and `media`
  are skipped.
- `--tokens`: every design token of the page (10 credits) as `design/tokens.json`, and
  in the shape named: `css` (variables in `design/tokens.css`), `tailwind` (a theme block
  in `design/tailwind-theme.txt`) or `dtcg` (W3C tokens in `design/tokens.dtcg.json`).
- `--asset-base clone/`: write the section files with their asset addresses already
  pointing at that public path, instead of running `localize.mjs` later.
- Exit codes: 2 no key, 4 the key has no whole-page access, 5 the capture failed.

## measure.mjs

```
node measure.mjs live <cap> [--wait <ms>] [--no-watch] [--no-behavior] [--reference] [--theme dark]
node measure.mjs build <cap> <build url | index.html> [--only 1440|390|behavior] [--zoom <order>] [--pass 90] [--all] [--no-behavior]
```

- `--wait <ms>`: pause after scrolling, for pages whose content appears late.
- `--no-watch`: skip watching each section for movement (about three seconds a section).
- `--reference`: measure `<cap>/reference.html` instead of the live page.
- `--theme dark` (or `light`): the look to measure in, when it should differ from the one
  `page.json` names. Both sides are always measured in the same one.
- `--only 1440` or `390`: one width, no behavior check. For the look loop.
- `--only behavior`: the behavior check alone, at 1440 px and the menus at 390 px. For
  step 5.
- `--zoom <order>`: adds `NN-name.zoom.png` for that section, its most different 400 px
  at full size. Failing sections under 320 px tall and the worst failing section get
  one without asking.
- `--all`: a picture for every section, not only the ones under the mark.

Files: `<cap>/shots/live-1440`, `live-390`, `build-1440`, `build-390` (each a `.png` and a
`.json`), `live-behavior.json`, `build-behavior.json`, `build-behavior.gaps.json` (and the same
three with `-390` for the phone menu), `live-behavior-open/` and `live-behavior-390-open/`
with a picture of each menu, tab and accordion while open, `live-behavior-states.json`
and `live-behavior-390-states.json` (with a folder of pictures each) holding the copy
of what each control showed, for the build to replay, and `build-behavior-open/`,
`build-behavior-390-open/` with the same pictures of the build;
`<cap>/compare/` and `<cap>/compare-390/` with `report.json` and the pictures.

## shoot.mjs, score.mjs, behavior.mjs

```
node shoot.mjs <url | file.html> --out <path without extension> [--width 1440] [--sections <page.json>] [--wait <ms>] [--no-watch]
node score.mjs --ref <shot> --build <shot> [--out <dir>] [--pass 90] [--all] [--zoom <order>]
node behavior.mjs <url | file.html> --out <path without extension> [--sections <page.json>] [--width 1440] [--only menu] [--states] [--against <live result>.json]
```

`shoot.mjs` finds sections by `--sections page.json` (the selectors MiroMiro reported: use
it for the live page), otherwise by `data-mm-section` (the build), otherwise by the
top-level blocks of `reference.html`. A third width works the same way: shoot both sides
with `--width 768` and score the pair.

Both sides are shot without scrollbar room, so a live page that reserves it
(`scrollbar-gutter: stable`) is measured at the full window width like the build, and
known cookie-consent containers are hidden before the picture, with nothing clicked.

A section is measured to the end of its content, not only of its root's box: a root that
is one window tall while its content runs on below it (`spills` in the shot's json) is as
tall as that content, as long as no other section covers that room. Without this a page
whose main block is `height: 100vh` scored as if the build were three times too tall.

`shoot.mjs` and `behavior.mjs` take a file path as well as an address. A file is not
opened from disk: the script serves its folder on `http://127.0.0.1:<port>/` for the
length of the run, the way a real server would. Opened from disk, a page cannot load
CSS mask images, and an address that starts at the root (`/img/x.svg`) points at the
drive. A file that is missing then shows as a failed request with its 404.

`score.mjs` also takes a plain image on either side (for example `shots/live-api.webp`);
the page is then compared in 800 px strips from the top.

`behavior.mjs` only hovers, and clicks what opens something: accordion items, tabs,
view buttons and menu buttons. It never follows a link or submits a form. `--only menu`
reports the menus and nothing else, for the phone width. `--states` (with `--sections`,
on the live page) also copies what each control showed into `<out>-states.json`;
`measure.mjs live` passes it at both widths, and at 390 px the copies cover tabs,
accordion items and view buttons as well as the menus. How the copies are taken and
replayed, and how each part is found and judged, is in [behavior.md](behavior.md).
