---
name: clone-website
description: Rebuild a live web page in the user's own stack from its real code, then measure the result against the live page and fix what differs. Use when the user asks to rebuild, recreate, clone, copy, port or migrate a page or a site ("make this page in Next.js", "move our site off WordPress", "recreate this landing page in my project"), and wants a working page rather than one section or a mood. Needs a MiroMiro API key, Node 18 or newer, and Chrome.
---

# Rebuild a page from its real code, then measure it

A page rebuilt from a screenshot is a guess: the model sees a picture and invents the
spacing, the font sizes, the breakpoints and the hover states. This skill does not guess.
The MiroMiro API reads the page in a real browser and returns each section as code with
the values the page really uses. You place that code in the user's project, then scripts
compare your build with the live page, section by section, in how it looks and in what it
does. You fix the worst section and measure again.

Two rules follow from that, and most of this file is their consequences:

- **The captured code is the source of truth.** Move it into the project as files. Do not
  retype it, summarize it or "write something similar": every value you retype is a value
  you can get wrong, and the files are large enough that reading them whole wastes your
  context. The scripts place the files for you.
- **Nothing is done until it is measured.** "Looks right" comes from the compare report,
  not from reading your own code. Report the measured numbers to the user, including the
  sections that did not reach the mark.

The scripts are in `scripts/` next to this file. Below, `<skill>` is this skill's folder
and `<cap>` is the capture folder a run creates. On Windows in Git Bash, write script
paths as `C:/...`.

## Before the first command

Settle three things. Read what you can from the project; ask only what you cannot find.

1. **Whose page it is.** Text, logos, images and font files belong to the site's owner.
   Rebuilding is for a site the user owns or is licensed to use (a migration, a client's
   site), or for study. If it is someone else's site and the user wants to ship the
   result, the layout and code structure are a starting point and the copy, images, logo
   and fonts must be replaced with their own. Say this once, plainly, then carry on.
2. **The key.** The scripts read `MIROMIRO_API_KEY` from the environment, or from the
   project's env file. If the capture script says there is none, tell the user where a
   free key comes from (the script prints the address) and stop until they have set it.
   Never ask them to paste a key into the chat, never print one, never invent one.
3. **The target stack.** Look at the project: `package.json`, the framework, where public
   files live. The capture format does *not* have to match the stack:

   - **`html` (the default) is the complete capture and the one to build from, in every
     stack.** Each section is markup plus its own stylesheet, with class names prefixed
     per section so nothing collides. It needs nothing installed.
   - `jsx`, `vue` and `tailwind` return utility classes, and only make sense in a project
     that already has Tailwind and a user who wants utilities. The classes are the source
     site's, so sizes and colors follow the *project's* Tailwind theme where the two
     differ. Never trust them unmeasured: if the first measured pass is well under the
     `html` capture's, use `html` for the page.

## 1. Capture

```
node <skill>/scripts/capture.mjs <url>
```

It writes `.miromiro/<site>/` in the current folder:

- `page.json`: the manifest. Sections in page order, their files and sizes. Read this.
- `sections/NN-name.html` and `.css`: one section each, exactly as returned.
- `reference.html`: the whole page as MiroMiro assembled it, one self-contained file.
- `design/DESIGN.md`: colors, type, spacing and components, for the project's theme.
- `design/fonts.css`: the page's `@font-face` rules, pointing at the captured font files.
- `assets/files/`: the images, videos and fonts the code uses, and `assets/assets.json`,
  the map from each remote address to its file.
- `shots/live-api.webp`: a picture of the live page.

It prints the sections and what the run cost. `.miromiro/` is working material: keep it
out of version control.

What it costs, so you can tell the user before running it:

- A key with whole-page access (paid plans, credit packs): 30 credits for the page, plus
  20 for DESIGN.md, 5 for fonts and 6 for the live picture (`--skip design,fonts,shot`
  leaves those out). Sections past the 14th cost 10 each.
- A free key has no whole-page access. The script then stops (exit code 4, nothing
  charged) and says so. The same page can be captured one section at a time with
  `--by-section`, at 10 credits per section; a free key has 300 a month. **Ask the user
  before you run `--by-section`**, with the number of credits it may spend
  (`--max-credits`, default 200).
- The same page in the same format again within a day is not charged again. When the site
  has just changed and the user wants a new read, `--by-section --fresh` reads every
  section again at full price.

If the capture fails, the message says why. A site that refuses automated browsers, a page
behind a login, or an address that shows no content cannot be captured: tell the user that
instead of rebuilding from memory.

For a whole site, list its pages first, free: `node <skill>/scripts/capture.mjs <site> --list`.
Pages that share a layout (blog posts, product pages) need one capture, not one each. Agree
on the pages with the user, then run steps 1 to 5 per page; build the header and footer
once and reuse them.

## 2. Shoot and probe the live page

```
node <skill>/scripts/shoot.mjs <url> --sections <cap>/page.json --out <cap>/shots/live-1440
node <skill>/scripts/shoot.mjs <url> --sections <cap>/page.json --width 390 --out <cap>/shots/live-390
node <skill>/scripts/probe.mjs <url> --sections <cap>/page.json --out <cap>/shots/live-probe
```

The shots are the reference for how the page looks: a full-height picture, plus where each
section sits and what it contains (text, images, fonts, heading style). The probe is the
reference for what the page does: what fades in on scroll, which animations loop, what
stays pinned, what each button does on hover, whether accordions and tabs respond. All
three use the Chrome installed on the machine. The first run may say that
`playwright-core` is missing and print the one command that adds it.

Do this before building: the build step reads the live measurements. If a shot reports
sections "still invisible", shoot again with `--wait 2000`. A shot of the live page also
watches each section for a few seconds and names the ones "moved by a script" (a product
demo that plays, a carousel): their picture is one frame of many (`--no-watch` skips
this, saving about three seconds per section). Videos are stopped on their first frame. If the live page cannot be
opened from this machine, use `<cap>/reference.html` as the reference instead (shoot it
without `--sections`) and tell the user the build is being measured against MiroMiro's
copy, not the live page.

## 3. Build

**No project, or a plain HTML site:**

```
node <skill>/scripts/assemble.mjs <cap> --out <folder>
```

It writes `index.html`, one stylesheet per section and the local assets, gives each
section the container width measured on the live page, then shoots its own output and
sets the space between sections to the live page's. Go to step 4.

**A React or Vue project:**

```
node <skill>/scripts/place.mjs <cap> --out <components folder> --as react    (or vue)
```

It writes one component per section that renders the captured markup as it is, next to
its stylesheet, marks each section root, writes `page.css` with the measured containers,
and prints the imports and the page composition. Then:

- copy `<cap>/assets/files/*` into the public folder (say `public/rebuild/`) and run
  `node <skill>/scripts/localize.mjs --map <cap>/assets/assets.json --base rebuild/ <components folder>`.
  Write the base without a leading slash: it is taken from the site root.
- compose the page from the printed lines and serve it.

That first pass is the capture itself in the user's project, nothing retyped. Measure it
(step 4) before you change anything. Making it the user's own code, real JSX or templates
instead of injected markup, shared components, theme tokens, comes after, one section at
a time, measured after each. [references/build.md](references/build.md) covers that, other
frameworks, and what goes wrong.

Every section root carries `data-mm-section="<order>"`. The compare script finds sections
by that attribute: keep it while you work, and remove it at the end if the user does not
want it.

## 4. Measure, fix the worst, measure again

Serve the build the way the project is normally served, then:

```
node <skill>/scripts/shoot.mjs <build url or index.html> --out <cap>/shots/build-1440
node <skill>/scripts/compare.mjs --ref <cap>/shots/live-1440 --build <cap>/shots/build-1440
```

The report gives every section a match score and its height against live. A section the
live shot saw moving, and that is under the mark, is marked `~ moves`: it is left out of
the headline figure and listed apart, to be checked by eye. Under "Whole
page" it lists what no single section shows: sideways scroll, failed requests, a font the
live page loads from a file and the build does not, and the space between two sections
when it differs. For each section under the pass mark (90) it says what is different (a
width, missing text, images that do not load, a heading in another size or color) and
writes a picture, `<cap>/compare/NN-name.png`: live, build, and the differing pixels in
magenta. Under "Over the mark, but look at" it lists sections that pass and still have
text nobody can see (in the build, fully transparent): fix those too, the score does not
show them.

Work like this:

1. Fix the "Whole page" lines first: they lower many sections at once.
2. Take the worst section. Read its issue lines and **look at its picture**. When the
   difference is too small to see there, run the compare again with `--zoom <order>` for
   that part at full size. Find the cause in that section's files by searching for the
   text or class involved, not by reading them top to bottom.
3. Shoot the build and compare again. Check that the section improved and that no other
   section dropped.
4. Repeat until every section is at the mark, or you have made three attempts at a
   section without moving it. Then stop and report that section as it is.

Then the same at phone width: shoot the build with `--width 390 --out <cap>/shots/build-390`
and compare with `--ref <cap>/shots/live-390 --build <cap>/shots/build-390 --out <cap>/compare-390`.
The code carries the page's own breakpoints, so most of it follows; what breaks on a
phone is usually a container or a fixed width you added.

Not every difference is yours to fix. [references/reading-the-report.md](references/reading-the-report.md)
explains the score and lists what makes two correct pages differ: a carousel or animated
demo caught on another frame, a countdown or a date, a cookie banner on the live page, a
canvas. When a section is low for one of those reasons, say which, and do not bend
the build to match one frame of an animation.

## 5. Behavior

The capture is markup and styles. Hover, focus and pressed states and looping CSS
animations come with it. What a script did on the live page does not: fade-ins on scroll,
menus and accordions that open, tabs, carousels, forms, anything fetched after load.

```
node <skill>/scripts/probe.mjs <build url or index.html> --out <cap>/shots/build-probe --against <cap>/shots/live-probe.json
```

It prints what the live page does that the build does not, section by section: "5
elements fade in on scroll on the live page, 0 in the build", "clicking the accordion
does nothing", "hovering 'Get started' does nothing". Go through the list with the user's
needs in mind:

- Wire what matters for the page to work (menus, accordions, tabs, forms) in the
  project's own framework and components.
- Scroll-in effects are decoration. The capture has every element in its final, visible
  state, which is correct without them. Add them back only if the user wants the motion.
- Fix hover states the probe reports as dead; they are usually a class the cleanup pass
  dropped.
- Canvas scenes, videos and embeds are not code: put a stand-in or the original embed and
  say so.

Run the probe again after wiring, and the compare once more: behavior work must not move
the layout. Links point at the original site's addresses: make them the project's routes.
Set the page title and description; they are not part of a section.

## The hand-over

Tell the user, in this order:

- the match at 1440 and at 390 px, and how many sections reached the mark;
- each section that did not, with the reason (yours, or one of the known sources of noise);
- behavior: how many of the probe's checks match, what you wired, and what is left;
- what is not carried over: anything behind a login, canvas and WebGL scenes, sections
  past what was captured;
- what the run spent in credits, and where the capture folder is;
- the reminder from the first step, if the site is not theirs: replace the text, images,
  logo and fonts before publishing.

## When there is no shell

In an app with the MiroMiro tools connected and no way to run scripts, the same capture
works through the tools (`list_site_pages`, `extract_page`, `extract_code` per section,
`extract_design_md`, `extract_assets`), and every result carries a preview link that shows
what was returned. There is no measuring step there: say so, and give the user the page
preview link to compare by eye.

More on the endpoints, their costs and their errors: [references/api.md](references/api.md).
