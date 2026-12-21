# What the page does

The capture is markup and styles. What a menu, a tab, an accordion item or a view switch
shows when it is used was a script on the live page, so it is recorded there and
replayed in the build. The behavior check then uses each of them in the build and
compares the response with the live page's. It only counts carousels, forms, videos and
embeds; it does not prove that they work. Implement and manually check those in the
project's own framework.

## The record and the replay

`measure.mjs live` runs the behavior pass over the live page at 1440 px and at 390 px.
For each control it finds, it:

1. puts the page at rest and notes every element of the section, where it is and how it
   looks;
2. uses the control (hover or click), waits until the page has stopped changing, and
   works out what is different: parts that changed, parts that are new, parts that are
   gone;
3. copies each of those parts as markup with its styles written on it (no class names,
   so no stylesheet of the page is needed), with the pictures it uses;
4. puts the control back, so the next copy is again a difference from the page as it
   was captured.

A row of tabs or view buttons starts from the one the capture shows as chosen. A row
that plays its views by itself (a demo that steps through three states) is handled with
care: the pointer never rests on it, and a copy is kept only when the button that was
clicked is still the chosen one at the moment of the copy. If the row has moved on, the
view is chosen again, up to three times; a view that never holds gets no copy and shows
up in the check as a line to wire. The build does not play such a row by itself: it
shows the first view until a button is used. A menu
that opens a new layer over the page is copied as that layer, with where it stood
against its button. The buttons inside an open menu (a group that unfolds, a list that
slides in on the phone) are tried too, one by one, with the menu opened again for each.
Nothing is followed or submitted: a button that would leave the page is stopped.

The copies are saved next to the record:

| File | Holds |
|---|---|
| `<cap>/shots/live-behavior-states.json` | the copies taken at 1440 px |
| `<cap>/shots/live-behavior-390-states.json` | the copies taken at 390 px |
| `<cap>/shots/live-behavior-states/`, `live-behavior-390-states/` | pictures the copies use that the capture did not already have |

`assemble.mjs` (and `place.mjs`) turn them into two files in the build:
`behavior-data.js`, the copies, and `behavior.js`, the script that replays them. On
load it finds each recorded button in the build (by its place in the section, checked
against its words) and the parts it changes, and from then on:

- a click on an accordion item swaps in the open copy, and a second click puts the
  captured markup back; in a list where the live page keeps one item open, opening one
  closes the other;
- a click on a tab or a view button swaps in that view; the one the capture shows first
  puts the captured markup back;
- a menu opens on hover or on click, as on the live page, placed against its button;
  it closes on Escape, on a click outside, on its close button and when a link in it is
  chosen. A full-screen menu locks the page's scroll while it is open;
- a button inside an open menu swaps in the panel recorded for it, and a back button
  returns to the first one.

Above 700 px the build uses the copies taken at 1440 px, below it the ones taken at
390 px, and it changes over when the window crosses that width.

What the record leaves out, on purpose:

- a control that changes the whole page (a color theme, a language): the record says
  so (`global` on its entry) and the check does not ask the build for it;
- controls outside the captured sections (a chat bubble, a cookie banner);
- what a panel does after it has opened: an animation inside it, a demo that keeps
  advancing. The copy is the settled state;
- more than 12 accordion items, 8 tabs, 8 view buttons or 8 menus in one section, and
  a single copy of more than 1,400 elements.

`window.__mmBehaviorState` in the build's console lists `wired` (each control with
how many of its parts were found), `missing` (a recorded control whose button is not
in the build) and `own` (controls you took over). To take a control over, put
`data-mm-own` on its button, or on a parent for every control inside it; the script
then leaves it alone and you wire it as described under "The parts, one by one".

Do not edit `behavior-data.js` or `behavior.js`: the next build writes them again.

## The loop

```
node <skill>/scripts/measure.mjs build <cap> <build> --only behavior
```

It takes about a minute. It opens the build at 1440 px and at 390 px, tries everything
the live page had, and prints three lists:

- **Interactive controls** (accordions, tabs, view switches and menus): the check
  operates these and compares their visible response. With the replay in place the list
  normally says `all N match the live page`. Each line under "Wire these" is a control
  the replay did not cover: find out why (`window.__mmBehaviorState`), fix that or wire
  it by hand, run the check, read the list again.
- **Presence only** (carousels, forms, videos and embeds): the check counts these but
  does not operate them. A matching count is not evidence that they work; test them by
  hand. Forms are never submitted by the check.
- **Effects** (scroll-in, looping animations, pinned elements, hover): how the page
  moves. The page is complete without them. Fix a dead hover on a button or link, since
  the line gives you the values. Add the rest only if the user wants the motion.

Stop on a working part after three tries that did not change its line, and report it as
not wired. When the list is clear, run the full measure once more (no `--only`):
behavior work must not move the layout.

## What the live record gives you

`<cap>/shots/live-behavior.json` (and `live-behavior-390.json` for the phone menu) has,
under `clicks`, one entry for each thing that opened on the live page:

| Field | Meaning |
|---|---|
| `order` | The section it is in (`data-mm-section`). `0` is outside the sections. |
| `kind` | `accordion`, `tab`, `switch` (a row of view buttons) or `menu` |
| `text` | The words on the button |
| `how` | `hover` or `click`: what opened it |
| `shows` | The text that appeared and was nowhere else on the page. Words the page already had (a link that is also in the footer) are left out, so this is a hint, not the full content |
| `links` | For a menu: each link that appeared, as `title \| description -> address`, up to 60 |
| `grew` | For an accordion or tab: how many px taller the section got |
| `picture` | A picture of the page with it open |
| `recorded` | `true` when a copy of what it showed is in the states file |
| `global` | `true` when it changes the whole page (a theme, a language): not copied, not checked |

The pictures are in `<cap>/shots/live-behavior-open/` (`live-behavior-390-open/` for the
phone). Look at them before building a menu: the link list says what is in the panel,
the picture says how it is laid out. No score covers the open state. Every check writes
the same pictures of your build to `<cap>/shots/build-behavior-open/` (and
`build-behavior-390-open/`): open the two side by side and compare by eye. A picture is
one screen, so a long phone menu shows its first screen only.

Up to 12 accordion items, 8 tabs, 8 view buttons and 8 menus are tried per section, and
one accordion item per section is pictured. A section with 20 questions reports
"12 of 12": the other 8 have no copy, wire those by hand.
The count in the summary is one check per kind per section, so "3 of 3" can stand for
8 accordion items, 4 menus and the phone menu.

## How each part is found and judged

The check finds a part in the build by its markup, in the same section as on the live
page, then by the same words on it. If the markup is not there, the line says "not in
the build as ...". Keep the captured buttons as they are: the replay finds them the
same way.

| Part | Found as | Passes when |
|---|---|---|
| Accordion item | `details > summary`, or a `button[aria-expanded]` outside the header | a click changes its state **and** the section's height (taller when it opens; an item that starts open and closes counts too) |
| Tab | `[role="tab"]` inside `[role="tablist"]` | a click changes its state (`aria-selected`, or the panel's size or text) |
| View switch | a row of 2 to 12 buttons with exactly one marked as chosen (`aria-pressed`, `aria-current`, `data-state`, an `active` class), or a `[role="switch"]` | a click changes which one is marked, or the section's content |
| Menu | `[aria-haspopup]`, anything with `aria-expanded` in the header or nav, or an icon-only header button named menu, nav, burger, toggle or drawer | hover or click shows at least half of the links the live menu showed |
| Carousel, form, video, embed | counted per section | the build has as many as the live page |

Presence checks for carousels, forms, videos and embeds only compare counts. The check
never submits a form, drags a carousel or plays a video. Test their behavior by hand.

## The parts, one by one

For what the replay does not cover: a control the record missed, one you took over with
`data-mm-own`, a carousel, a form. Put scripts in the project's components, or in
`js/site.js` for a plain site, and open-state styles in `css/fixes.css`. Neither file
is overwritten when `assemble.mjs` runs again.

**Accordion.** The answers are already in the capture, closed, usually as a sibling of
the button with a height of zero. Toggle `aria-expanded` on the button and write the
open state, which the capture does not have because it only existed while open:

```css
[data-mm-section="13"] button[aria-expanded="true"] + div { grid-template-rows: 1fr; opacity: 1 }
```

Read the closed panel's own rule first (search the section's stylesheet for the panel's
class): it tells you which property keeps it closed, `grid-template-rows: 0fr`,
`max-height: 0`, `height: 0` or `display: none`. The open rule sets that property back.

**Tabs.** The capture holds the panel that was selected. If the other panels are in the
markup, hidden, show the one whose tab was clicked and set `aria-selected`. If they are
not, the live page rendered them on click: the record's `shows` has the text of each,
and that is all there is. Build the panels from it, or tell the user those panels need
their content.

**Dropdown menu.** First find out whether the panel came with the capture. The report
line says so: "17 of these links are already in the build's markup, hidden" means the
panel is there, usually next to the button with an inline `display: none` or a hidden
class. Search the section's HTML for one of the link addresses, then show that panel
when `how` happens (hover: `mouseenter` and `mouseleave` on the button's parent; click:
toggle). Do not type the links again. When the line says "the panel is not in the
capture", the live page created it on demand: build it from `links`, laid out like the
picture, as a child of the button's parent. Either way set `aria-expanded` as it opens
and closes, and close on Escape and on a click outside. A menu whose record has no
`links` (a language switch) holds buttons, not links: build it from `shows` and the
picture, and ask the user what choosing an item should do.

**Phone menu.** At 390 px the header's links are behind one button. Its entry in
`live-behavior-390.json` lists up to 60 links, and its picture shows the first screen
of the open menu. When the report says those links are already in the build's markup,
they are the desktop dropdowns' links: reuse those elements (clone them into the sheet)
so the icons and texts come along. Build a full-width panel under the header, opened by
that button, closed by Escape and by choosing a link.

**Carousel.** If the live page moved it with scroll-snap, the capture already scrolls;
only the arrow buttons need a handler (`scrollBy` one slide width). If a script moved
it, use the project's carousel component with the captured slides as its children.

**Form.** The fields and their styles are in the capture. Where it posts to is not:
ask the user what the form should do, and do not point it at the original site.

**Lottie, video, canvas.** Not code. See the media list in SKILL.md step 6.

**Scroll-in (optional).** The capture has every element in its final, visible state. To
bring the motion back, start the elements the line counts at `opacity: 0` with a small
`translateY`, and add a class from an `IntersectionObserver` that sets them back. Keep
it behind `@media (prefers-reduced-motion: no-preference)`, and measure again: an
element that never appears is worse than no effect.

**Dead hover.** The line gives the values the live page changes to. Add a `:hover` rule
with them in `css/fixes.css`. "inside it, span.iconify changes to translate: 2px" names
a child the live page styles when its parent is hovered (an arrow that slides, a label
that darkens): write it as `parent:hover child { ... }`.

## Lines that are not yours to fix

- "outside the sections": an overlay or a bar the page adds around its sections (a
  cookie banner, falling snow, a chat button). Leave it unless the user asks for it.
  A button of that kind that opens something is listed under "Not counted" and is not
  part of the interactive count.
- A looping animation with another name in the build: the page may have swapped it for
  a seasonal one between the capture and the live shot.
- A pinned element in a section "moved by a script": it belongs to that section's demo.
- A nav link that is marked on the live page while its section is in view (a scroll
  spy). The capture may hold it in the marked look. Give it its resting style; add the
  marking only if the user wants it.
- A bar or button the page pins to the screen and that is not part of any section (a
  floating call to action, a chat bubble): it is counted under "outside the sections".
  It is not in the capture; build it only if the user asks.
