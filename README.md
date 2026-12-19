# clone-website

**Clone a website with your AI agent, then measure how close it is.**

Website cloners guess from a screenshot. This skill builds the page from its real code,
compares the build with the live page section by section, fixes what differs, then wires
the menus, accordions and tabs until they work like the original.

```
npx skills add SoraiaBarroso/clone-website
```

- Works with Claude Code, Cursor, Codex and other agents that read `SKILL.md` skills
- Paste a URL: "Clone https://example.com in this Next.js project"
- The page is captured with the [MiroMiro API](https://miromiro.app/api) in a real browser:
  every section as React, Vue, Tailwind or HTML, with its breakpoints and hover states
- The files come with it: images, videos, audio, fonts, every icon as an SVG file, Lottie
  animations, the favicon, the design tokens and the site's design as a DESIGN.md
- Loop one, the look: the build is measured against the live page at desktop and phone
  width, and the agent fixes the sections under the mark
- Loop two, the behavior: the live page's menus, tabs and accordions are opened and
  recorded (their text, their links, a picture of each one open), and the agent wires
  the build until each one opens the same way
- Measured on 24 well-known homepages: 11 start at 90% or above on the first pass, 18 at
  80% or above, before the agent fixes anything. Every result is below, the low ones too
- Free and open source. A free API key runs it

![The live homepage of miromiro.app next to the build the skill made of it](docs/live-vs-build.jpg)

The right-hand page is the clone, not a screenshot of the original. The headline shows a
different word because it rotates.

```
you:    Clone https://example.com/pricing in this Next.js project.

agent:  captures the page         15 sections as code, the design file, 53 images and
                                   fonts, 12 SVG icons, a picture of the live page
        builds it in your project  one component per section, assets served locally
        measures it                100% match at 1440 px, 15 of 15 sections over 90
        fixes the low ones         worst section first, measuring after each change
        wires what it does         dropdowns, phone menu, accordion, tabs, checked
                                   against what the live page showed when opened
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
    E -- yes --> G[Check behavior<br>menus, tabs, accordions,<br>hover, scroll]
    G --> I{Every working part<br>opens like the original?}
    I -- no --> J[Wire one:<br>links and picture<br>from the live page]
    J --> G
    I -- yes --> H[Report the numbers]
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
   section and measures again. The build script does the first round itself from the
   live page's measured boxes: each section's container, its side margins at phone
   width, the space between sections, a header that stays pinned, and a still for the
   canvas scenes it could read (up to 24 a page). A line that starts with "not the build:" names what no fix can win
   back, such as a picture the live page did not load.
3. **Behavior is a loop too.** A second script opens every menu, tab and accordion item
   of the live page, at desktop width and behind the phone menu button, and keeps what
   each one showed: the text, a menu's links with their addresses, and a picture of it
   open. Then it tries the same on the build and lists what does not open: "4 of 4 menus
   do not open as on the live page: Features (on hover, the live page shows 17 links)".
   The agent builds each one from that record and runs the check again until the list is
   empty. A flag that flips while nothing appears does not pass: a menu has to show its
   links, an accordion has to get taller.
4. **The agent does what only an agent can.** The API reads, the scripts measure, and the
   agent places the code, finds the cause of each difference, writes the scripts the
   capture cannot carry, and turns sections into your own components when you want that.

### What comes with the code

One capture writes all of this to a folder in your project:

| | |
|---|---|
| Sections | One file per section, in page order, as HTML + CSS, React, Vue or Tailwind |
| Images, videos, audio, fonts | Local copies of every file the code uses, and the `@font-face` rules |
| Icons and logos | Each SVG of the page as its own `.svg` file |
| Lottie animations | The animation files the page plays, ready for a Lottie player |
| Page head | The favicon and the social preview image |
| Design | A DESIGN.md with the site's colors, type scale, spacing and components |
| Design tokens (on request) | Every color, size, space, radius, shadow and breakpoint as CSS variables or a Tailwind theme |
| Reference | The whole page as one HTML file, and a full-height picture of the live page |

### Measured, not promised

Measured on 2026-12-18. Each page captured as HTML through the API, assembled by the
skill's own script with no hand edits, and compared with the live page. This is the first
pass: where the agent starts, before it fixes anything.

Five pages in detail:

| Page | Sections | Desktop, 1440 px | Phone, 390 px | Left to wire |
|---|---|---|---|---|
| miromiro.app | 15 | 100%, 15 of 15 at 90+ | 99%, 14 of 14 | 3 parts |
| vuejs.org | 5 | 100%, 5 of 5 | 100%, 5 of 5 | 2 parts |
| astro.build | 11 | 96%, 8 of 11 | 94%, 8 of 11 | 4 parts |
| getbootstrap.com | 3 | 92%, 2 of 3 | 91%, 2 of 3 | 2 parts |
| pocketui.app | 12 | 90%, 8 of 10 | 81%, 5 of 10 | 2 parts |

- The match is 60% where things sit and 40% how the pixels look, per section, weighted by
  section height. The pass mark is 90.
- Left to wire are the menus, tabs and accordions the live page opens with a script. The
  report hands each one to the agent with what it showed on the live page.
- On pocketui.app two sections play a product demo. A section that a script keeps moving
  is set aside and compared by eye, so its figures are over the sections that hold still.
- The phone figure of getbootstrap.com moves with the ad the live page shows that day.
- One run takes 2 to 7 minutes: capture, pictures at two widths, both comparisons and the
  behavior check.

24 well-known homepages, same day, same method, nothing left out:

| Page | Desktop | Phone | | Page | Desktop | Phone |
|---|---|---|---|---|---|---|
| svelte.dev | 99% | 72% | | vercel.com | 88% | 83% |
| resend.com | 98% | 96% | | webflow.com | 88% | 70% |
| lemonsqueezy.com | 97% | 94% | | raycast.com | 87% | 65% |
| shopify.com | 97% | 47% | | mintlify.com | 87% | 63% |
| supabase.com | 95% | 94% | | framer.com | 86% | 57% |
| react.dev | 94% | 94% | | cal.com | 85% | 75% |
| linear.app | 94% | 91% | | tailwindcss.com | 79% | 76% |
| nextjs.org | 94% | 89% | | clerk.com | 71% | 71% |
| dub.co | 93% | 91% | | stripe.com | 67% | 37% |
| neon.com | 92% | 90% | | laravel.com | 64% | 56% |
| figma.com | 92% | 62% | | posthog.com | 47% | 70% |
| railway.com | 89% | 55% | | notion.com | 17% | 22% |

Desktop: 11 of 24 at 90% or above, 18 at 80% or above, the middle result is 89%. Phone
width starts lower: the middle result is 72%, and 7 of 24 start at 90% or above.

The low ones, and why. stripe.com was shown to our machine in another language than the
API read, so the two pages do not hold the same text. posthog.com is one desktop-like
app, not a page of sections, and larger than the API returns in one section. notion.com
showed our machine another version of the page than the API read. Where the phone figure
is far under the desktop one (shopify.com, figma.com, railway.com), the cause is mostly
spacing the live page sets through a variable that changes with the window: the capture
holds its desktop value, and the report names the section and the difference.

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
  1440 px: 100% match, 15 of 15 sections at or above 90
  390 px: 99% match, 14 of 14 sections at or above 90
  interactive controls (accordions, tabs, menus): 0 of 3 passed the interaction check  <- wire the rest
  feature presence only (carousels, forms, videos, embeds): 1 of 1 present; behavior not tested
  effects (scroll-in, loops, hover): 39 of 54 match (optional)
```

## What a run costs

In MiroMiro credits, per page:

| | Credits |
|---|---|
| Whole page as code (paid plans and credit packs) | 30 |
| One section at a time (works on a free key) | 10 per section |
| DESIGN.md, fonts, image list and live-page picture (optional) | 20 + 5 + 6 |
| SVG files, videos, audio and Lottie animations (optional) | 6 |
| Design tokens as CSS variables or a Tailwind theme (`--tokens`, on request) | 10 |
| Listing a site's pages | 0 |

The same page in the same format within a day is not charged twice. On a free key the
agent asks before it spends section by section. Screenshots and comparisons run on your
machine and cost nothing.

## What is in the folder

```
skills/clone-website/
  SKILL.md                      the steps the agent follows
  references/build.md           building in a framework project
  references/behavior.md        wiring menus, tabs, accordions; how each is checked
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
  scripts/behavior.mjs          what the page does, and what each menu and tab shows open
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

**Does it copy the JavaScript?** No. You get markup, styles and files. The agent writes
the menus, tabs and accordions in your framework from a record of what the live page
showed when each was opened, and a check tells it when they work. Carousels and forms
it wires too; those are counted, and trying them is up to you.

**Can I clone any site?** Sites behind a login and sites that refuse automated browsers
cannot be captured. For a site you do not own, see the last section.

## What it does not do

- **The site's own scripts.** You get markup and styles, with hover and focus states. The
  agent writes menus, tabs, accordions, carousels and forms again in your framework. How
  an open menu looks is compared by eye with a picture of the live one; no score covers
  it.
- **Pages behind a login**, and sites that refuse automated browsers.
- **Canvas and WebGL scenes**: they are not code and not files. The skill keeps a still
  of each one, as your browser drew it, and puts it in the scene's place. The motion is
  not rebuilt.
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
