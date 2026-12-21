# clone-website

**Clone a website with your AI agent, then measure how close it is.**

Website cloners guess from a screenshot. This skill builds the page from its real code,
with its menus, tabs and accordions already working, then compares the build with the
live page section by section and fixes what differs.

```
npx skills add SoraiaBarroso/clone-website
```

- Works with Claude Code, Cursor, Codex, the Claude app and other agents that read `SKILL.md`
  skills: [setup for each](#set-up)
- Paste a URL: "Clone https://example.com in this Next.js project"
- The page is captured with the [MiroMiro API](https://miromiro.app/api) in a real browser:
  every section as React, Vue, Tailwind or HTML, with its breakpoints and hover states
- The files come with it: images, videos, audio, fonts, every icon as an SVG file, Lottie
  animations, the favicon, the design tokens and the site's design as a DESIGN.md
- Loop one, the look: the build is measured against the live page at desktop and phone
  width, and the agent fixes the sections under the mark
- Menus, tabs and accordions work from the first build: each one is used once on the
  live page, what it showed is copied with its styles, and the build shows that copy
  when you use the same control. No code for the agent to write
- Loop two, the behavior: a check uses each control in the build and compares it with
  the live page, and the agent writes what is left (a form, a carousel)
- Light or dark: when a site has both looks the agent asks which one you want, and the
  clone is built and measured in that one
- Close from the first pass: on 24 well-known homepages the middle result is an 89% match
  at desktop width, before the agent fixes anything
- Works in the Claude app too: with the [MiroMiro plugin](https://claude.ai/plugins/id/32ade7f0-310f-4a81-8423-3f831ffba859%40anthropic-plugin-directory) no API key is needed
- Free and open source. The plugin or a free API key runs it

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
        checks what it does        dropdowns, phone menu, accordion and tabs come with
                                   the build; each is compared with the live page
        reports                    the numbers, what is left, what it cost
```

## How it works

```mermaid
flowchart LR
    A[Paste a URL] --> B[Capture<br>every section as code,<br>images, fonts, icons,<br>videos, design file]
    B --> C[Build<br>one component a section,<br>menus, tabs and accordions<br>working as recorded]
    C --> D[Measure<br>live page vs build,<br>section by section]
    D --> E{Every section<br>at 90 or above?}
    E -- no --> F[Fix the worst section]
    F --> D
    E -- yes --> G[Check behavior<br>menus, tabs, accordions,<br>hover, scroll]
    G --> I{Every working part<br>opens like the original?}
    I -- no --> J[Wire what is left:<br>links and picture<br>from the live page]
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

Three pages as the skill's script built them, before the agent fixed anything:

| Page | Sections | Desktop, 1440 px | Phone, 390 px |
|---|---|---|---|
| miromiro.app | 15 | 100% | 99% |
| vuejs.org | 5 | 100% | 100% |
| astro.build | 11 | 96% | 94% |

Across 24 well-known homepages the middle result is 89% at desktop width. That is where the
agent starts: the report then tells it which sections to fix first.

## Set up

Install the skill, then give it a way to read pages: the MiroMiro tools connected with a
sign-in (no key), or a free API key. A key is free, 300 credits a month, no card:
https://miromiro.app/api/onboarding. The scripts read it from `MIROMIRO_API_KEY` in the
environment, or from the project's `.env` or `.env.local` file.

### Claude Code

```
npx skills add SoraiaBarroso/clone-website
claude mcp add --transport http miromiro https://miromiro.app/mcp
```

Then run `/mcp` and sign in to MiroMiro: no key needed. Or skip the second command and
put a key in the project's `.env` file. The skill also comes as a Claude Code plugin:
`/plugin install clone-website --marketplace SoraiaBarroso/clone-website`.

Ask: "Clone https://example.com in this Next.js project."

### Cursor

```
npx skills add SoraiaBarroso/clone-website
```

Add a key to the project's `.env` file:

```
MIROMIRO_API_KEY=mm_live_...
```

Ask the agent: "Recreate our pricing page here as Vue components."

### Codex

```
npx skills add SoraiaBarroso/clone-website
```

Add a key to the project's `.env` file, as for Cursor. Ask: "We are moving off WordPress.
Rebuild the homepage as plain HTML and CSS."

### The Claude app (claude.ai and desktop)

1. **Add the MiroMiro plugin.** Open **Customize**, then **Plugins** (or **Plugins** in the
   sidebar), search for MiroMiro and click **Add**, or go straight to the
   [plugin's page](https://claude.ai/plugins/id/32ade7f0-310f-4a81-8423-3f831ffba859%40anthropic-plugin-directory).
   Sign in to MiroMiro when Claude asks. The plugin reads the page, so there is no API key
   to set up.
2. **Turn on code execution.** In **Settings**, then **Capabilities**, turn on code
   execution, with network access to miromiro.app and the page you clone.
3. **Add the skill.** Download
   [clone-website.zip](https://github.com/SoraiaBarroso/clone-website/releases/latest/download/clone-website.zip),
   then open **Customize**, then **Skills**, click **+**, **Create skill** and
   **Upload a skill**, and choose the zip.

On a Team or Enterprise plan, an Owner can switch off the plugin directory or skills you
upload yourself. If MiroMiro is not in Plugins, add `https://miromiro.app/mcp` as a custom
connector in **Customize**, then **Connectors**.

Ask: "Clone https://example.com with the clone-website skill."

### ChatGPT

The skill runs scripts in a terminal, which ChatGPT does not have: use it from Codex. In
ChatGPT, the MiroMiro plugin returns one section at a time as code. To add it, open
**Plugins** in the sidebar (or chatgpt.com/plugins), search for MiroMiro and click
**Connect**, or go straight to the
[plugin's page](https://chatgpt.com/plugins/plugin_asdk_app_6a60e68db3908191b0af3727742ab020).
Then name it in your message:

```
@MiroMiro Get the hero of https://example.com as React.
```

### Any other agent

Agents that read `SKILL.md` skills and can run shell commands work the same way: run the
`npx skills add` command, or copy the `skills/clone-website` folder into the agent's skills
folder, and add a key.

### What it needs

- **Node 18 or newer** and **Google Chrome** or Edge (the scripts drive the browser already on
  your machine through `playwright-core`; no browser is fetched).
- **The MiroMiro tools connected**, or **an API key**, as above.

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
  interactive controls (accordions, tabs, view switches, menus): 3 of 3 passed the interaction check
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
  scripts/preview.mjs           reads a page back from a MiroMiro preview link (no key)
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

**Do I need an API key?** Not where the MiroMiro plugin or connector is connected. The
plugin reads the page, and the skill takes the code from the preview link it returns.

**Which agents does it work with?** Any agent that reads `SKILL.md` skills and can run
shell commands. The scripts are plain Node with one dependency, so they run the same in
all of them. ChatGPT cannot run them; see [Set up](#set-up) for what works there.

**Which stacks can it build in?** Plain HTML and CSS, React and Vue have their own script.
Astro, Svelte and server templates take the same section files by hand; the skill tells
the agent how.

**How is this different from cloning from a screenshot?** A screenshot gives the model a
picture to imitate. This gives it the page's code, then checks the result with a
measurement instead of the model's own opinion.

**Does it copy the JavaScript?** No. You get markup, styles and files. Menus, tabs and
accordions work anyway: the skill uses each one on the live page, copies what it showed,
and the build shows that copy when the same control is used. A check compares the two.
Carousels and forms the agent writes in your framework; those are counted, and trying
them is up to you.

**Can I clone any site?** Sites behind a login and sites that refuse automated browsers
cannot be captured. For a site you do not own, see the last section.

## Good to know

- **Menus, tabs, accordions, carousels and forms** are written by the agent in your
  framework, from a record of what the live page does.
- **Canvas and WebGL scenes** come as a still picture, and Lottie animations as files to play.
- **Entrance and scroll effects** arrive in their final, visible state. Looping CSS
  animations come along.
- **Public pages only**: a page behind a login cannot be captured.

## Whose content it is

The layout and the code structure are yours to learn from and build on. The text, logos,
images and font files of a page belong to its owner. Use this for sites you own or are
licensed to use (a migration, a client project), or for study. If you clone someone
else's page to ship your own, replace the copy, the images, the logo and the fonts.

## License

MIT. See [LICENSE](LICENSE).
