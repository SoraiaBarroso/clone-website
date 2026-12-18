# clone-website

**Clone a website with your AI agent, then measure how close it is.**

Website cloners guess from a screenshot. This skill builds the page from its real code,
compares the build with the live page section by section, and fixes what differs.

```
npx skills add SoraiaBarroso/clone-website
```

- Works with Claude Code, Cursor, Codex and other agents that read `SKILL.md` skills
- Paste a URL: "Clone https://example.com in this Next.js project"
- The page is captured with the [MiroMiro API](https://miromiro.app/api) in a real browser:
  every section as React, Vue, Tailwind or HTML, with its breakpoints and hover states
- The files come with it: images, videos, fonts, every icon as an SVG file, Lottie
  animations, the favicon, and the site's design as a DESIGN.md
- The build is measured against the live page at desktop and phone width, and the agent
  fixes the sections under the mark
- 90% to 100% match on the first pass on the five pages below, before the agent fixes
  anything
- Free and open source. A free API key runs it

![The live homepage of miromiro.app next to the build the skill made of it](docs/live-vs-build.jpg)

The right-hand page is the clone, not a screenshot of the original. The headline shows a
different word because it rotates.

```
you:    Clone https://example.com/pricing in this Next.js project.

agent:  captures the page         15 sections as code, the design file, 53 images and
                                   fonts, 12 SVG icons, a picture of the live page
        builds it in your project  one component per section, assets served locally
        measures it                97% match at 1440 px, 14 of 15 sections over 90
        fixes the low ones         worst section first, measuring after each change
        reports                    the numbers, what is left, what it cost
```

## How it works

```mermaid
flowchart LR
    A[Paste a URL] --> B[Capture<br>every section as code,<br>images, fonts, icons,<br>videos, design file]
    B --> C[Build<br>one component a section,<br>in your project]
    C --> D[Measure<br>live page vs build,<br>section by section]
    D --> E{Every section<br>at 90 or above?}
    E -- no --> F[Fix the worst section]
    F --> D
    E -- yes --> G[Check behavior<br>hover, click, scroll]
    G --> H[Report the numbers]
```

For every section under the mark, the agent gets a line that says what is off and a
picture: the live section, the build, and the pixels that differ in magenta. This one is a
pricing table that came out 21 px too tall:

![Live section, build and difference picture for a pricing table at 74% match](docs/section-report.png)

and the report that goes with it:

```
Match 93% at 1440 px wide - 13 of 15 sections at or above 90%

  #   match  layout  pixels  height        section
  10    96%    98%     92%   +0 px         Why developers keep it pinned
  11    74%    76%     75%   +21 px        Pay once, ship forever  <- fix
  12    94%    94%     95%   +0 px         Your AI agent can use MiroMiro too

Fix first, worst on top:
  11 Pay once, ship forever (74%)
       - most different between 847 and 967 px from the section's top
       - 1 of 66 text lines are not in the build: "Ends in 14d 6h, then €99"
```

(That one turned out to be a bug in the API, fixed since: the same section now measures
98%.)

## Why this one

Most "clone this site" setups hand the agent a screenshot and let it guess. The agent
invents the spacing, the type scale, the breakpoints and the hover states, and then judges
its own work by eye.

This skill removes the guessing:

1. **Real code in.** MiroMiro opens the page in a real browser and returns every section
   as a component: Tailwind, React, Vue or plain HTML and CSS, with the values the page
   really uses, its own breakpoints, hover and focus states and `@keyframes`. The code
   goes from the API to files on disk. It never passes through the model, so nothing is
   retyped or summarized.
2. **A measurement out.** A script shoots the live page and your build with the same
   Chrome at the same width, cuts both into sections, and scores each pair. For every
   section under the mark it says what is off (a missing container, a font that did not
   load, 40 px of extra height, a line of text that is gone or transparent) and writes a
   side-by-side picture with the differing pixels marked. The agent fixes the worst
   section and measures again.
3. **Behavior checked too.** A second script hovers the buttons, clicks the accordions
   and tabs, and scrolls both pages, then lists what the live page does that the build
   does not: "5 elements fade in on scroll, 0 in the build", "clicking the accordion does
   nothing". The agent wires what the page needs and runs it again.

### What comes with the code

One capture writes all of this to a folder in your project:

| | |
|---|---|
| Sections | One file per section, in page order, as HTML + CSS, React, Vue or Tailwind |
| Images, videos, fonts | Local copies of every file the code uses, and the `@font-face` rules |
| Icons and logos | Each SVG of the page as its own `.svg` file |
| Lottie animations | The animation files the page plays, ready for a Lottie player |
| Page head | The favicon and the social preview image |
| Design | A DESIGN.md with the site's colors, type scale, spacing and components |
| Reference | The whole page as one HTML file, and a full-height picture of the live page |

### Measured, not promised

Five public pages on 2026-12-17. Each one captured as HTML through the API, assembled by
the skill's own script with no hand edits, and compared with the live page. This is the
first pass: where the agent starts, before it fixes anything.

| Page | Sections | Desktop, 1440 px | Phone, 390 px | Behavior checks |
|---|---|---|---|---|
| vuejs.org | 5 | 100%, 5 of 5 at 90+ | 100%, 5 of 5 | 11 of 12 |
| astro.build | 11 | 98%, 9 of 11 | 96%, 9 of 11 | 33 of 38 |
| miromiro.app | 15 | 97%, 14 of 15 | 94%, 14 of 15 | 44 of 60 |
| getbootstrap.com | 3 | 95%, 2 of 3 | 91%, 2 of 3 | 16 of 19 |
| pocketui.app | 12 | 90%, 8 of 10 | 85%, 7 of 11 | 51 of 56 |

- The match is 60% where things sit and 40% how the pixels look, per section, weighted by
  section height. The pass mark is 90.
- Behavior checks are hovers, clicks, scroll effects and looping animations that agree
  with the live page before the agent wires any script.
- On pocketui.app two sections play a product demo (one at phone width). A section that a
  script keeps moving is set aside and compared by eye, so its figures are over the
  sections that hold still. Its weak section is a pricing table over the API's size limit
  for one section.
- The same miromiro.app page captured as React and placed untouched in a React +
  Tailwind 4 project measured 92% (11 of 15) at 1440 px.
- One run takes 2 to 7 minutes: capture, pictures at two widths, both comparisons and the
  behavior check.

Five pages are not a benchmark. Pages with canvas scenes, heavy scripted motion or unusual
layouts start lower, and the report shows exactly where.

## Install

Any agent that reads `SKILL.md` skills (Claude Code, Cursor, Codex and others):

```
npx skills add SoraiaBarroso/clone-website
```

Claude Code, as a plugin:

```
/plugin install clone-website --marketplace SoraiaBarroso/clone-website
```

Or copy the `skills/clone-website` folder into your agent's skills folder
(`.claude/skills/` for Claude Code).

You need:

- **Node 18 or newer** and **Google Chrome** (the scripts drive the Chrome already on
  your machine through `playwright-core`; no browser is fetched).
- **A MiroMiro API key** in `MIROMIRO_API_KEY`. A key is free, 300 credits a month, no
  card: https://miromiro.app/api/onboarding

## Use

Ask your agent, in a project or an empty folder:

- "Clone https://example.com in this Next.js project."
- "We are moving off WordPress. Recreate the homepage and the pricing page here."
- "Recreate this landing page as plain HTML so I can study how it is built."
- "List the pages of our-old-site.com and tell me what a full migration would cost."

The agent picks the capture format from your project (React + Tailwind, Vue + Tailwind,
Tailwind markup, or plain HTML and CSS), builds the page, runs the measure loop at desktop
and phone width, and ends with the measured match and a list of what is left.

### Without an agent

One command clones a page into a plain HTML and CSS site and prints the scores:

```
cd skills/clone-website/scripts && npm install
node clone.mjs https://example.com --out site
```

```
Summary
  1440 px: 97% match, 14 of 15 sections at or above 90
  390 px: 94% match, 14 of 15 sections at or above 90
  behavior: 44 of 60 checks match the live page
```

## What a run costs

In MiroMiro credits, per page:

| | Credits |
|---|---|
| Whole page as code (paid plans and credit packs) | 30 |
| One section at a time (works on a free key) | 10 per section |
| DESIGN.md, fonts, image list and live-page picture (optional) | 20 + 5 + 6 |
| SVG files, videos and Lottie animations (optional) | 5 |
| Listing a site's pages | 0 |

The same page in the same format within a day is not charged twice. On a free key the
agent asks before it spends section by section. Screenshots and comparisons run on your
machine and cost nothing.

## What is in the folder

```
skills/clone-website/
  SKILL.md                      the steps the agent follows
  references/build.md           building in a framework project
  references/reading-the-report.md   the score, and differences that are not defects
  references/api.md             the API calls, costs and errors
  references/scripts.md         every script and its options
  scripts/clone.mjs             all of it in one command, for a plain HTML site
  scripts/fetch-page.mjs        page -> code, design file, fonts, assets and media, on disk
  scripts/measure.mjs           the live page as reference, then the build against it
  scripts/assemble.mjs          a plain HTML + CSS starting build
  scripts/place.mjs             the sections as React or Vue components
  scripts/localize.mjs          point the build at local copies of the assets
  scripts/shoot.mjs             full-height picture + where each section sits
  scripts/score.mjs             live vs build, section by section, with pictures
  scripts/behavior.mjs          what the page does: scroll, hover, click, loops
```

The steps also run one at a time:

```
node scripts/fetch-page.mjs https://example.com
node scripts/measure.mjs live .miromiro/example-com
node scripts/assemble.mjs .miromiro/example-com --out site
node scripts/measure.mjs build .miromiro/example-com site/index.html
```

## Questions

**Is it free?** The skill is free and MIT licensed. It calls the MiroMiro API, which has a
free key with 300 credits a month. A page of 6 to 12 sections fits in that when captured
section by section. Whole-page capture in one call is part of the paid plans and credit
packs.

**Which agents does it work with?** Any agent that reads `SKILL.md` skills and can run
shell commands. The scripts are plain Node with one dependency, so they run the same in
all of them.

**Which stacks can it build in?** Plain HTML and CSS, React and Vue have their own script.
Astro, Svelte and server templates take the same section files by hand; the skill tells
the agent how.

**How is this different from cloning from a screenshot?** A screenshot gives the model a
picture to imitate. This gives it the page's code, then checks the result with a
measurement instead of the model's own opinion.

**Does it copy the JavaScript?** No. You get markup, styles and files. Menus, tabs,
carousels and forms are wired by the agent in your framework, and the behavior check
lists which ones the page needs.

**Can I clone any site?** Sites behind a login and sites that refuse automated browsers
cannot be captured. For a site you do not own, see the last section.

## What it does not do

- **Behavior for free.** You get markup and styles, with hover and focus states. Menus,
  tabs, carousels and forms are wired by the agent afterwards, in your framework; the
  behavior check tells it which ones.
- **Pages behind a login**, and sites that refuse automated browsers.
- **Canvas and WebGL scenes**: they are not code and not files.
- **Animations in motion.** Looping CSS animations come along; entrance and scroll effects
  arrive in their final, visible state. Lottie animations come as files to play.
- **Pixel-identical output.** The score tells you how close a section is; it does not
  promise 100.

## Whose content it is

The layout and the code structure are yours to learn from and build on. The text, logos,
images and font files of a page belong to its owner. Use this for sites you own or are
licensed to use (a migration, a client project), or for study. If you clone someone
else's page to ship your own, replace the copy, the images, the logo and the fonts.

## License

MIT. See [LICENSE](LICENSE).
