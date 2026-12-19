# Reading the score report

## What is compared

`shoot.mjs` takes both pictures the same way: the same Chrome, the same width, reduced
motion on, the page scrolled through slowly so lazy images load and scroll-in effects run,
finite animations at their last frame and looping ones stopped on their first.

`score.mjs` pairs sections by order number and compares them as full-width strips, the
live section against the build's section, top aligned. Because each section is cut out by
its own position, a section that is 200 px too tall lowers its own score and nothing else.

## The numbers

- **match**: the section's score, 0 to 100. It is `(0.6 x layout + 0.4 x pixels)`
  multiplied by the height ratio (shorter height divided by taller height).
- **layout**: the two strips compared at a quarter of their size. Forgives small shifts,
  catches blocks in the wrong place, missing blocks, wrong colors.
- **pixels**: the two strips compared at full size. A pixel counts as different only when
  nothing within two pixels of it on the other side has its color: the same text drawn
  half a pixel lower is the same text.
- Both are the mean of two shares: how much of the whole strip differs, and how much of
  its *drawn* area differs (everything that is not plain background). An empty white
  section against white with six lines of text is 98% the same by area and 0% the same by
  content, so it scores about 50, not 98.
- **height**: build height minus live height.
- The **overall** figure weights each section by its height on the live page.

Tall sections are scored over their full shared visible height in 5,000 px chunks, so the
comparison does not allocate one enormous canvas. The side-by-side report picture shows
only the first 5,000 px when a section is taller; the score and worst-difference search
still cover the full measured height, and the zoom points to the worst band. Moving
sections and sections with less than half their height visible are excluded from the
overall figure. If that excludes every section, the report says the page is not scoreable
instead of averaging incomparable sections.

The pass mark is 90 (`--pass` changes it). A section the build does not have scores 0.

## The issue lines

Under each failing section, from the facts both shots recorded:

- *taller / shorter than live*: spacing, a wrapped line, a collapsed or expanded block.
- *width ... a page container is missing or different*: the section's left edge or width
  is not the live one.
- *every section from the third on is 100 to 200 px shorter at 1440 px, and right at
  390 px*: not a line of the report, a pattern in the table. The sections' `@container`
  rules have no container to answer to: see "The query container" in `build.md`.
- *text lines not in the build*: quoted. Content was dropped or changed.
- *text lines are in the build's code but hidden*: quoted. The words are there, under
  `display: none` or inside a part that is closed, and the live page shows them at this
  width. Show them in `css/fixes.css`; do not write them again.
- *text lines show in the build that the live page keeps hidden*: the other way round.
  A panel the capture caught open, or the desktop copy of a block showing on the phone.
  Hide it in `css/fixes.css`.
- Passing sections with these text differences still appear under
  **Over the mark, but check content and visibility**. The pixel average can hide a missing
  headline or a small block of extra text, so review those lines instead of treating the
  pass mark as a content check.
- *not the build: N images did not load on the live page in this run*: the live picture
  has a gap there. Run `measure.mjs live` again; if they still fail, the section cannot
  score higher and that is not a fault of the build.
- *not the build: N canvas scenes here have no still in the build*: a script draws them
  on the live page. Put a picture in their place or leave them, and say so.
- *cannot be seen: N text lines are in the build but fully transparent*: quoted. The text
  is in the markup and takes its space, but it or an element around it has opacity 0, and
  on the live page it does not. The capture caught a state mid-animation: a word that
  rotates, a block waiting for its entrance. Give it its visible state (`opacity: 1;
  transform: none; translate: none; scale: none; rotate: none`: newer pages move things
  with the separate `translate` and `scale` properties, which `transform: none` does
  not reset), or wire the script that shows it. On a section the live shot saw moving,
  the line says so: the live page may hide the same text at another moment, so check by
  eye before changing it. This line is also printed for
  sections **over** the mark, under "Over the mark, but check content and visibility": one headline can be 2%
  of a section's pixels, so the score barely moves while a reader sees it at once.
- *images do not load*, *N images, the live section has M*.
- *font not used in the build*: the family name the browser resolved differs.
- *heading fontSize / fontWeight / color*: the first heading of the section.
- *most different between A and B px*: where to look in the picture.

When a section fails and none of these facts differ, the report says so: the cause is
visual and the picture is the evidence.

The picture has three panels: live, build, and the build faded with every differing pixel
in magenta. Magenta on all the text means the text moved or renders in another font.
Magenta blocks mean something is missing, extra, or in another color. The three panels
share about 1,600 px, so a wide section is shown at roughly a third of its size.
`--zoom <order>` adds `NN-name.zoom.png`: the 400 px of that section that differ most, at
full size, live above build above the difference. A failing section under 320 px tall
and the worst failing section get one without asking. Pictures from earlier runs are deleted
on every run, so a picture in the folder is always from the last measurement.

**A few pixels of drift.** Sections are compared top aligned. If something near the top
of a section is 6 px taller in the build, everything below it sits 6 px lower and shows
as different, although each part looks right. The height column gives it away (+6 px).
Find the first place the magenta starts in the zoom picture: the extra pixels are just
above it (a margin, a line height, a wrapped line). Fix that and the rest of the section
lines up again.

## The "Whole page" lines

What no single section's score shows:

- *the build scrolls sideways*, *requests fail*, *script errors*.
- *the live page loads a font file for "x", the build loads none*: the family is named in
  the CSS on both sides, but only the live page has a file for it, so the build draws a
  fallback font. Sizes and positions can still agree; the text will not.
- *space between sections A and B*: the gap between two sections belongs to the page, not
  to either section, so it is not part of any strip. Set it on the wrapper of B.
- *the live page sets font-variant-numeric (or font smoothing, letter spacing, font
  features) on its root*: text settings that sections inherit from the page, so no
  section's own code carries them. The build scripts put them on every section wrapper
  (`.mm-wrap`); in a project that drops the wrappers, set them on the page root. A
  heading whose words are the same size and a few px wider or narrower is this.
- Under a section: *N of M text lines have another line height* (or *font size*), with
  the values on both sides. The same words are set differently. When it is most lines
  of a section, the section root carries a fixed line height where the live page
  inherits a factor: set `line-height: 1.5` (the live value divided by the font size)
  on the section root in `css/fixes.css`.
- *the picture stops at 16000 px*: a section past the end of the picture is marked
  `~ cut off, not judged` and left out of the figure. Look at it yourself.
- *page height*: the sum of everything above. A live height of exactly 16,000 px is the
  end of the picture, not the page's real height (the shot prints the real one).

## Differences that are not defects

Two correct pages can differ. When a section is low for one of these reasons, name the
reason in your report and move on:

- **Motion caught on another frame.** Carousels, rotating testimonials, typed text,
  animated product demos, marquees. The live shot and the build shot stop them at
  different moments, or the build has the frame the capture caught because the script
  that drives it did not come along. The live shot watches for this: a section where
  many elements changed place, size or text while it was in view is flagged, and when it
  is also under the mark the report marks it `~ moves`, leaves it out of the headline
  figure and lists it under "Moves on the live page". Its facts (height, text, images,
  fonts) are still checked. A demo that changes more slowly than the watch (a step every
  few seconds) is not flagged: the picture tells you.
- **Video and canvas.** Videos are stopped on their first frame on both sides, so a video
  that loads compares like an image. A canvas or WebGL scene is not in the capture as
  code: the build shows the still that `measure.mjs live` saved of it, so that part
  compares like an image when the scene was at rest and differs when it moves.
- **Cookie banners.** A known consent manager's banner is hidden in both pictures (the
  shot prints how many parts it hid). No section holds it, so it is not part of the
  build either.
- **Content that changes.** Countdown timers, dates, "3 seats left", prices by region,
  A/B tests, personalized greetings.
- **Things only the live page has.** Chat widgets, promo bars, cookie banners of a kind the shot does not know, consent
  walls. They are not part of any section but can cover one in the picture.
- **Pages taller than 16,000 px.** The picture stops there; sections below it are not
  compared. Phone-width shots of long pages hit this.
- **A live section reported invisible.** Its fade-in never ran in the reference shot, so
  the reference shows nothing there. `measure.mjs live` retries once by itself; if it is
  still invisible, run it again with `--wait 4000`.

Do not tune the build to reproduce one frame of an animation or a timer's value.

## When there are no sections on one side

If the build has no `data-mm-section` markers, or the reference is a plain image (for
example the API's `shots/live-api.webp`), the two pages are compared in 800 px strips
from the top. That works only while the heights agree: one section that is taller shifts
every strip below it. Mark the sections instead.
