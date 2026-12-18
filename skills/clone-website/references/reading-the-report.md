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

The pass mark is 90 (`--pass` changes it). A section the build does not have scores 0.

## The issue lines

Under each failing section, from the facts both shots recorded:

- *taller / shorter than live*: spacing, a wrapped line, a collapsed or expanded block.
- *width ... a page container is missing or different*: the section's left edge or width
  is not the live one.
- *text lines not in the build*: quoted. Content was dropped or changed.
- *cannot be seen: N text lines are in the build but fully transparent*: quoted. The text
  is in the markup and takes its space, but it or an element around it has opacity 0, and
  on the live page it does not. The capture caught a state mid-animation: a word that
  rotates, a block waiting for its entrance. Give it its visible state (`opacity: 1;
  transform: none`), or wire the script that shows it. This line is also printed for
  sections **over** the mark, under "Over the mark, but look at": one headline can be 2%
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
full size, live above build above the difference. Pictures from earlier runs are deleted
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
- *page height*: the sum of everything above.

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
  that loads compares like an image. A canvas or WebGL scene is not in the capture at
  all.
- **Content that changes.** Countdown timers, dates, "3 seats left", prices by region,
  A/B tests, personalized greetings.
- **Things only the live page has.** Cookie banners, chat widgets, promo bars, consent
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
