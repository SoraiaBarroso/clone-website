# rebuild-website

An agent skill that rebuilds a live web page in your own stack **from the page's real
code**, then **measures the result against the live page** and fixes what differs.

Works with Claude Code, Codex, Cursor and other agents that read `SKILL.md` skills and can
run Node scripts. Built on the [MiroMiro API](https://miromiro.app/api).

```
you:    Rebuild https://example.com/pricing in this Next.js project.

agent:  captures the page         15 sections as React components, the design file,
                                   42 images and fonts, a picture of the live page
        builds it in your project  one component per section, assets served locally
        measures it                93% match at 1440 px, 13 of 15 sections over 90
        fixes the low ones         worst section first, measuring after each change
        reports                    the numbers, what is left, what it cost
```

## Why this one

Most "clone this site" setups hand the agent a screenshot and let it guess. The agent
invents the spacing, the type scale, the breakpoints and the hover states, and then judges
its own work by eye.

This skill removes the guessing:

1. **Real code in.** MiroMiro opens the page in a real browser and returns every section
   as a component: Tailwind, React, Vue or plain HTML and CSS, with the values the page
   really uses, its own breakpoints, hover and focus states, `@keyframes`, and the image
   and font files. The code goes from the API to files on disk. It never passes through
   the model, so nothing is retyped or summarized.
2. **A measurement out.** A script shoots the live page and your build with the same
   Chrome at the same width, cuts both into sections, and scores each pair. For every
   section under the mark it says what is off (a missing container, a font that did not
   load, 40 px of extra height, a line of text that is gone) and writes a side-by-side
   picture with the differing pixels marked. The agent fixes the worst section and
   measures again.
3. **Behavior checked too.** A second script hovers the buttons, clicks the accordions
   and tabs, and scrolls both pages, then lists what the live page does that the build
   does not: "5 elements fade in on scroll, 0 in the build", "clicking the accordion does
   nothing". The agent wires what the page needs and runs it again.

### One measured run

The homepage of miromiro.app, 15 sections, captured as HTML and assembled by the skill's
own script with no hand edits, measured on 2026-12-17 at 1440 px wide:

| | |
|---|---|
| Overall match against the live page | 93% |
| Sections at 90% or above | 13 of 15 |
| The two below | a pricing table 21 px too tall (74%), one heading block (86%) |
| The same build at 390 px wide | 85%, 9 of 15 sections at 90% or above |
| The same capture placed in a React + Tailwind project, no hand edits | 93%, 13 of 15 |
| Behavior checks matching the live page before any wiring | 44 of 60 |
| Time for capture, two shots and the compare | about 3 minutes |

That is the starting point the agent gets before it changes anything. It is one page, not
a benchmark: pages with canvas scenes, heavy scripted motion or unusual layouts start
lower, and the report shows exactly where.

## Install

```
npx skills add SoraiaBarroso/rebuild-website-skill
```

or copy the `skills/rebuild-website` folder into your agent's skills folder
(`.claude/skills/` for Claude Code).

You need:

- **Node 18 or newer** and **Google Chrome** (the scripts drive the Chrome already on
  your machine through `playwright-core`; no browser is fetched).
- **A MiroMiro API key** in `MIROMIRO_API_KEY`. A key is free, 300 credits a month, no
  card: https://miromiro.app/api/onboarding

## Use

Ask your agent, in a project or an empty folder:

- "Rebuild https://our-old-site.com in this Next.js project."
- "We are moving off WordPress. Recreate the homepage and the pricing page here."
- "Recreate this landing page as plain HTML so I can study how it is built."
- "List the pages of our-old-site.com and tell me what a full migration would cost."

The agent picks the capture format from your project (React + Tailwind, Vue + Tailwind,
Tailwind markup, or plain HTML and CSS), builds the page, runs the compare loop at desktop
and phone width, and ends with the measured match and a list of what is left.

## What a run costs

In MiroMiro credits, per page:

| | Credits |
|---|---|
| Whole page as code (paid plans and credit packs) | 30 |
| One section at a time (works on a free key) | 10 per section |
| DESIGN.md, fonts, live-page picture (optional) | 20 + 5 + 6 |
| Listing a site's pages | 0 |

The same page in the same format within a day is not charged twice. On a free key the
agent asks before it spends section by section. Screenshots and comparisons run on your
machine and cost nothing.

## What is in the folder

```
skills/rebuild-website/
  SKILL.md                      the steps the agent follows
  references/build.md           building in a framework project
  references/reading-the-report.md   the score, and differences that are not defects
  references/api.md             the API calls, costs and errors
  scripts/capture.mjs           page -> code, design file, fonts, assets, on disk
  scripts/shoot.mjs             full-height picture + where each section sits
  scripts/probe.mjs             what the page does: scroll, hover, click, loops
  scripts/assemble.mjs          a plain HTML + CSS starting build
  scripts/place.mjs             the sections as React or Vue components
  scripts/localize.mjs          point the build at local copies of the assets
  scripts/compare.mjs           live vs build, section by section, with pictures
```

The scripts also work by hand:

```
node scripts/capture.mjs https://example.com
node scripts/shoot.mjs https://example.com --sections .miromiro/example-com/page.json --out .miromiro/example-com/shots/live-1440
node scripts/assemble.mjs .miromiro/example-com --out site
node scripts/shoot.mjs site/index.html --out .miromiro/example-com/shots/build-1440
node scripts/compare.mjs --ref .miromiro/example-com/shots/live-1440 --build .miromiro/example-com/shots/build-1440
```

## What it does not do

- **Behavior for free.** You get markup and styles, with hover and focus states. Menus,
  tabs, carousels and forms are wired by the agent afterwards, in your framework; the
  probe tells it which ones.
- **Pages behind a login**, and sites that refuse automated browsers.
- **Canvas and WebGL scenes**, and video content: they are not code.
- **Animations in motion.** Looping CSS animations come along; entrance and scroll effects
  arrive in their final, visible state.
- **Pixel-identical output.** The score tells you how close a section is; it does not
  promise 100.

## Whose content it is

The layout and the code structure are yours to learn from and build on. The text, logos,
images and font files of a page belong to its owner. Use this for sites you own or are
licensed to use (a migration, a client project), or for study. If you rebuild someone
else's page to ship your own, replace the copy, the images, the logo and the fonts.

## License

MIT. See [LICENSE](LICENSE).
