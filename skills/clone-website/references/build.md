# Building in a framework project

Read `page.json` first. It lists the sections in page order with their label, the file
each one is in, and its size. Do not read the section files from top to bottom: a section
can be 100 KB, and its root tag can sit on one line of 60 KB. Let `place.mjs` put them in
place, then open only the parts you need to change (search for a class name or a line of
text).

## First pass: the capture, in place, measured

`place.mjs <cap> --out <folder> --as react|vue` writes, per section:

- `Name.jsx` or `Name.vue`: a component that renders the captured markup as it is
  (`dangerouslySetInnerHTML` / `v-html`) inside a wrapper with the class
  `mm-wrap mm-wrap-<order>`;
- `name.html.js`: the markup as a string, untouched, its root marked `data-mm-section`;
- `name.css`: the section's stylesheet, with each rule limited to that section's
  wrapper (`:where(.mm-wrap-4) .card { ... }`). Two sections of one page can use the
  same class name for different things (generated names such as `.mm-div-3` start again
  in every section), so without this one section restyles another. `:where()` adds no
  weight to the selector: your own rule for `.card`, loaded later, still wins. Start it
  with the wrapper (`.mm-wrap-4 .card`) when it is meant for one section only.

and once: `page.css`, which gives each wrapper the container width measured on the live
page (and, with a `live-390` shot, its side padding on a phone), and `container-type` where the section's `@container` rules answered to a container
above it on the live page.

Then copy the assets to the public folder and run `localize.mjs` over the components
folder. The html capture's stylesheets already carry the `@font-face` rules; `localize`
points them at the local font files.

Compose the page from the lines `place.mjs` printed, serve it, and measure it
(`measure.mjs build`). On the
page this was tested on, that first pass in a React project measured 93% against the live
page before any hand edit. If yours is far below that, something whole-page is wrong
(assets not served, a global stylesheet of the project overriding the sections): fix that
before touching any section.

**Other frameworks.** The section files are plain HTML and CSS. In Astro, paste the markup
into a component and import the stylesheet; in Svelte use `{@html}`; in a server-rendered
template include the file. Put `class="mm-wrap mm-wrap-<order>"` around each and load
`page.css` (run `place.mjs` once with `--as react` into a scratch folder to get it, or
write the rules from `shots/live-1440.json`: see "The container" below).

## The container, and the space between sections

A section is returned as its own root element. Two things around it belonged to the page
and do not come with it:

- **The container.** Some sections bring their own (`max-width` and auto margins inside
  the root) and some sat in a parent's. `<cap>/shots/live-1440.json` has each section's
  real left edge and width (`box.x`, `box.w`). A section with `x` near `(1440 - w) / 2`
  and `w` under 1440 sits centered at that width; `live-390.json` gives its side padding
  on a phone the same way. `page.css` holds exactly these rules, one per section; a
  section that already brings its container is unaffected by a wrapper of the same width.
  A section with `x: 0, w: 1440` is full-bleed. `assemble.mjs` goes one step further:
  it shoots its own first build and writes a container only for the sections whose box
  there differs from the live one, centered or, on a page with a side column, off center
  by the measured share. A section whose root is sized against its parent
  (`width: calc(100% - 48px)`) would come out too narrow inside a container it never had.
- **The space between sections.** Some sections bring their margin, some do not. The
  score report lists each gap that differs under "Whole page" ("space between sections
  03 and 04: 0 px, live has 128 px"). Put the difference as `margin-top` on that
  section's wrapper. Check it at 390 px too: the gap is often smaller there.

Three more things belonged to the page, and the wrappers stand in for them:

- **The query container.** A section's `@container` rules answer to the nearest
  container above the element. When that container was above the section, the rules
  never apply in the build: desktop paddings and font sizes stay at their phone values
  while the phone build matches. `live-1440.json` records it per section (`container`),
  and `page.css` gives that wrapper `container-type: inline-size`.
- **The color behind the sections.** A dark page often keeps its color on a wrapper
  between `<body>` and the sections, so no section carries it and the build shows white
  bands beside or between them. `live-1440.json` records it per section (`backdrop`).
  `assemble.mjs` makes the color behind most of the page the page background and puts
  any other on that section's wrapper; `place.mjs` puts each on its wrapper, and the
  page background of the project is yours to set.
- **The anchor of absolutely placed parts.** A part placed with `position: absolute`
  whose positioned parent was above the section answers to the page in the build and
  lands at its top. `assemble.mjs` finds those parts in its first build shot (`adrift`
  in `build-1440.json`) and makes only their wrappers `position: relative`. With
  `place.mjs` it is yours to add: the build shot's json names the sections.

When several sections share one width, one container component used around each of them
is tidier than a rule per section: that is cleanup, do it after the first measure.

## Cleanup pass: make it the user's code, measuring as you go

The first pass is correct and not yet idiomatic. Now, one section at a time:

1. Turn the injected markup into real JSX or a template. HTML to JSX is mechanical
   (`class` to `className`, `for` to `htmlFor`, self-closing tags, `style` strings to
   objects, SVG attributes to camelCase, comments): use the project's tooling or a small
   script, not your own retyping. Keep the section's stylesheet as it is.
2. Measure (`measure.mjs build <cap> <url> --only 1440`). The section's score must not
   drop.
3. Then, if the user wants it: split repeated cards into components, move colors and
   type to theme tokens from `design/DESIGN.md`, use the project's `Image` and `Link`
   components, apply its naming, swap inline icons for the files in `media/svg/` or the
   project's icon set. Measure after each round. The score is your regression
   test, and a cleanup that lowers it has changed how the page looks.

Things the source framework left in the markup, safe to remove once the section is
measured: `data-v-…` attributes, state classes of its transitions (`…-enter-active`,
`…-visible`), empty `style` attributes. Remove them in a separate step and measure: a
stylesheet rule occasionally still depends on one.

## The Tailwind formats (`jsx`, `vue`, `tailwind`)

`fetch-page.mjs --framework jsx|vue|tailwind` returns utility classes instead of a
stylesheet: a React component per section (all named `ExtractedComponent`; `place.mjs`
renames them), a Vue single-file component, or plain markup. Repeated structures may come
as a data array rendered with `.map()` or `v-for`. A `<style>` block carries rules with no
utility; a companion `.css` holds `@keyframes`.

Use them only when the project already has Tailwind and the user wants utilities, and
measure the first pass before believing them:

- On a page that is itself built with Tailwind, the site's own classes come back, with
  the rules of its non-utility classes in the `<style>` block. In a test on such a page
  (15 sections, placed untouched in a React + Tailwind 4 project) the first pass measured
  92%, against 93% from the `html` capture: the difference is the project's Tailwind
  theme, which gives a few utilities another size than the source site's.
  If blocks come out with no background, size or position, a rule is missing: capture
  `html` and use it for that page.
- These captures declare no `@font-face`. Add `<cap>/design/fonts.css` to the project's
  global styles and run `localize.mjs` over it.
- The classes assume the Tailwind version the source site used. If a class has no effect
  in the user's version, replace that one class with its plain CSS value rather than
  upgrading the user's Tailwind.

## Things that go wrong, and where to look

- **Everything is a little too wide, cards reflow.** The container is missing or `page.css`
  is not loaded.
- **Text is the right size but wraps differently, and "Whole page" says a font file is
  not loaded.** Add the `@font-face` rules (`design/fonts.css`) and check the font paths.
- **Blocks with no background, size or position.** A Tailwind-format capture without one
  of its custom rules (above). Switch to `html`.
- **A section is much shorter than live and whole lines of its text are missing.** The
  capture asks for every section whole (`full=true`), which holds up to 1,500 elements.
  A section over that comes back cut, and `page.json` marks it `truncated`. Capture the
  missing part by itself: `/v1/code` with `full=true` and the selector of the block that
  holds the missing text (the live page's own id or class for it), and place it after
  the section.
- **A section is much taller and its content is stacked.** A grid or flex parent was lost
  when a section made of several sibling blocks was returned as a group. Look at the
  picture, restore the columns on the wrapper.
- **A small decorative shape covers the section.** An absolutely positioned child lost
  the positioned parent it was sized against. Give the parent `position: relative` and
  its size back, or remove the decoration and say so.
- **A section wears another section's styles** (a card in the wrong color, a button
  drawn as a big box). Its stylesheet is loaded without the wrapper scope, or the
  wrapper is missing: two sections use the same class name. Keep the `mm-wrap-<order>`
  wrapper around each section and the stylesheets as `place.mjs` wrote them.
- **Right on a phone, wrong on a desktop: paddings and type too small.** The section's
  `@container` rules have no container (above). Check that `page.css` is loaded.
- **The project's own global CSS restyles the sections** (a reset, base heading styles).
  The section stylesheets set what they need on their own classes; load them after the
  project's base styles.
- **Sideways scroll.** One element is wider than the window, often a row that scrolled
  horizontally on the live page or a decoration placed with a negative offset. The live
  page cut it off at the window's edge. `assemble.mjs` does the same when it sees it
  (`html,body{overflow-x:clip}` in `page.css`); in a framework project add that rule to
  the page, or clip the one parent.
- **Images do not load.** Check that the files are where the base says, then run
  `localize.mjs` again. It cannot undo a wrong base: if the first run wrote a bad path,
  place the sections again with `--force`.
- **A background image is missing altogether.** Not every image the page shows is in the
  section's code. `media/media.json` lists every image of the page with its address, and
  its local file when one was saved.
- **An animation is a still picture or an empty box.** A script was playing it. If
  `media/media.json` lists a Lottie file for the page, play that file with a Lottie
  player in the element that held it.
