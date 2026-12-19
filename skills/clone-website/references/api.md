# The MiroMiro API calls behind the scripts

Base address: `https://miromiro.app/api/v1`. Every call is a GET with the page address in
`url` and the key in an `Authorization: Bearer` header. `fetch-page.mjs` makes all of
these for you (with `--from` it makes none: the MiroMiro tools did, and it reads their
preview link); this page is for when you need one call by hand (one more section, another
format) or have to explain a cost or an error.

| Call | What it returns | Credits |
|---|---|---|
| `/site/pages` | The site's pages from its sitemap, grouped by layout, with a `suggested` list | 0 |
| `/site/page` | One whole page: every section as code, in page order, plus `pagePreviewUrl` | 30 (paid plans and credit packs only) |
| `/code` | One section as code, by `section=` name or `selector=`; lists every section of the page in `sections` | 10 |
| `/design-md` | The site's design as a DESIGN.md file | 20 |
| `/extract` | Every design token (colors, type, spacing, radii, shadows, breakpoints); `format=css`, `tailwind` or `dtcg` returns them as a theme file | 10 |
| `/brand` | Logo, color roles, fonts, title and description | 10 |
| `/fonts` | Font families and files | 5 |
| `/images`, `/svg`, `/videos`, `/audio` | The media a page uses: addresses, and inline SVG as code | 1 each |
| `/lottie` | The Lottie animation files a page plays | 3 |

Parameters shared by `/code` and `/site/page`:

- `framework`: `tailwind` (default), `html`, `jsx`, `vue`, and for single sections also
  `elementor` and `shopify` (an importable file for those builders).
- `theme=dark`: the page's dark scheme, where it has one. The result's `theme` field says
  which one came back.
- `full=true`: each section whole, up to 1,500 elements. Without it a section is cut at
  400 elements, the size an agent can read in a reply; the scripts always send it, because
  the code goes to files. A section that is still cut says so (`summary.truncated` on
  `/code`, `truncated` on a section of `/site/page`).

Good to know:

- Code is always read in a real browser. The same request again within 24 hours comes
  from cache and costs 0; a different framework or theme is a new extraction.
- `/site/page` may answer with `complete: false` and a `pending` list on a long page:
  calling again with the same parameters finishes it at no charge. The script retries up
  to eight times; if sections are still pending, `page.json` records them and marks the
  capture partial. Rerun the same capture before treating it as complete. It
  returns at most 14 sections; the rest are in `skipped` and come from `/code` with their
  `selector` (the script fetches them while the credit cap allows).
- Add `render=true&screenshot=full` to any call for a full-height picture of the live
  page, 1440 px wide (5 more credits; the address works for 7 days). The script gets its
  picture from `/images` this way.
- The media calls read the page's HTML and load it in a browser by themselves when that
  is not enough (`usage.autoRender` says so). `render=true` forces the browser, for media
  that only load on scroll. The capture calls `/svg`, `/videos`, `/audio` and `/lottie`,
  and `/extract` when run with `--tokens`.
- `previewUrl` and `pagePreviewUrl` are pages that show a result rendered. They are
  unlisted and expire after 30 days. `pagePreviewUrl` with `?download=1` is the whole page
  as one HTML file: that is `reference.html`.
- A selector like `mm-range(div.page|2|5)` names a run of sibling blocks that no single
  element wraps. Pass it back as it is.

## Errors

The body is `{ statusCode, message, data: { code } }`. Failed calls are not charged.

| Status, code | Meaning | What to do |
|---|---|---|
| 401 `invalid_api_key` | Key missing, wrong or revoked | Ask the user to check the key |
| 402 `site_requires_plan` | `/site/page` with a free key | Offer `--by-section`, with its cost |
| 403 `target_blocked` | The site refuses automated browsers | It cannot be captured; say so |
| 404 `not_found` | The page does not exist, or the selector or named section is not on it | Pick from `sections` |
| 422 `unprocessable_content` | The address is a file or data, or the page shows no content | Use the page's real address |
| 429 `quota_exceeded` | Not enough credits for this call | Tell the user; nothing was charged |
| 429 `rate_limited` | Too many calls in a minute | Wait; the message says how long |
| 500, 503 | Temporary | One retry |

The full reference is at `https://miromiro.app/api/docs`.
