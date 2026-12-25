---
name: analyze-website
description: Analyzes a reference website's design and motion and delivers either a reference report or a working multi-page replica site built for the user's brand. Captures code, screenshots of every section at three widths, scroll motion, load and loop animations, hover and cursor effects, fonts, colors, spacing and layout across 3 to 5 key pages. Use when the user shares a reference site and says "analyze this website", "break down this site", "what fonts / animations / style does this site use", "I want my site to feel like this", "replicate this website", "clone this site for my company", "build a site like this", or "use this as a reference".
---

# Analyze a reference website

Capture a reference website in a real browser, measure its design system and every animation, then either write a reference report the user can build from in any language, or build the replica site yourself (Build mode). **Never copy the reference site's code, text or images.** In Reference and Replicate modes the report describes and the user builds. In Build mode you write a new site from the measurements and screenshots, page by page, with the brand's own words.

`$S` below is the `scripts` folder next to this SKILL.md. Claude Code shows the skill's base directory when the skill loads; in a plugin install it is `${CLAUDE_PLUGIN_ROOT}/skills/analyze-website/scripts`. Quote the path in every command (it may contain spaces), and use the same `node` commands on macOS, Linux and Windows.

## 1. Check the tools

```bash
node "$S/setup.mjs" --check
```

It prints one JSON line. If `ok` is true, go on. Otherwise run the one-time setup, telling the user it downloads Playwright and its Chromium (about 150 MB, once per machine):

```bash
node "$S/setup.mjs"
```

Setup installs into a per-user folder (`dataDir` in the output) so plugin updates do not wipe it. If it still reports `problems`, show them to the user and stop: Node older than 18 (ask them to install a current Node), no network or a proxy blocking npm, or on Linux missing system libraries (give them the `npx playwright install-deps chromium` command; it needs sudo, so never run it yourself). A `warnings` entry about video means motion frames and contact sheets will be missing; everything else works, so mention it once and carry on. Nothing else needs installing: frames and contact sheets are made by the same Chromium.

## 2. Settle the mode

Ask once, with choices where the interface allows:

- **Reference**: explain what the site does and how.
- **Replicate for my project**: also ask for the project (what it is, brand, audience), the language or framework the user will build in, and which parts of the reference they want (everything, the motion, the layout, the type). Their answers drive the "For your project" section of the report.
- **Build a replica site**: you build a working site with the same pages, layout, type, colour and motion as the reference, written for the user's brand. Ask for the brand name and what it does (and anything to leave out). It is plain HTML, CSS and JavaScript, one file per captured page, unless the user names a framework.

If the user already said which (for example "clone this site for my company X"), do not ask again. When nobody answers, use Reference.

## 3. Choose the pages

Default is 3 to 5 key pages. Skip this step when the user asked for a quick look (`--quick`, home page only) or named the pages. In Build mode never use `--quick` and never cut the list to the home page on your own: every captured page becomes a page of the built site, so a multi-page reference must give a multi-page site.

```bash
node "$S/run.mjs" <url> --pick-only --out <dir>
```

It prints the chosen pages and other candidates. Show the list in one short message and let the user swap pages; if they don't answer, keep the list. Use `<dir>` = `./website-analysis/<host>` unless the user named a folder.

## 4. Capture

```bash
node "$S/run.mjs" <url> --pages <url1,url2,...> --out <dir>      # full
node "$S/run.mjs" <url> --quick --out <dir>                       # home page, desktop only
```

A full run takes about 2 to 4 minutes per page. For more than two pages, run it in the background, tell the user it is running, and wait for `<dir>/run.json` to appear. Stages that fail are listed in `run.json` and at the top of `digest.md`; carry on with what was captured and mention the gap.

The run stops a page that returns an HTTP error. If the site blocks automated browsers (a challenge page, 403, empty screenshots), stop and tell the user: do not try to get around it, and do not try to sign in.

## 5. Analyse

Read `<dir>/digest.md` in full. It condenses every measurement and lists the image paths. Then **look at the images**; numbers alone miss the feel:

1. Each page's `first-screen-desktop.jpg` and every `section-NN-desktop.jpg`, plus its `-partN` files when a tall section was captured in parts. When the digest says the page was split into screen slices (horizontal, canvas or app-like layouts), name the real sections yourself from the slices and `full-desktop.jpg`. Items listed as "between sections" are content that sits between two blocks (narrow art, marquees, logo strips, icons); treat them as part of the page flow, often the tail of the section above. When the digest says the header is "the nav row inside a hero", the hero is the first section, not part of the header.
2. `frames/load-sheet-*.jpg` (intro and loops, timestamped) and `frames/scroll-sheet-*.jpg` (one frame per second of the scroll video).
3. `full-mobile.jpg`, `full-tablet.jpg` and `mobile-menu-open.jpg`.
4. For any animation the digest describes vaguely, open the individual frames (`frames/load-NNN.jpg`, 100 ms apart, already aligned with the measured page times).

Interpret with `references/motion-patterns.md` (what each measurement means, how to name it, how to describe a rebuild) and `references/style-glossary.md` (naming the design style). Rules:

- Report what was observed. Give measured numbers exactly; mark estimates with "about".
- Prefer exact timing from the CSS/Web Animations and GSAP lines over the 100 ms sampled times.
- Merge duplicates: one animation applied to 12 cards is one entry with a stagger, not 12. Child elements that only ride along with an animated parent are already folded in ("+N child elements move with it").
- Contrast: the digest measures real paragraphs against the solid background behind them. Where it says text sits over an image or gradient, judge it from the screenshot.
- When the digest and the images disagree, trust the images and say so.
- Canvas and WebGL content cannot be measured: describe it from the frames and say it is an estimate.
- Rebuild notes describe the technique in words. In Replicate mode name the matching approach in the user's stack (for example "a staggered fade-up using your framework's animation library"), still without code.

## 6. Write analysis.json and build the report (Reference and Replicate modes)

Write `<dir>/analysis.json` following `references/report-guide.md` exactly (field names matter). Then:

```bash
node "$S/build-report.mjs" <dir>            # report/index.html + report/assets/
node "$S/build-report.mjs" <dir> --embed    # one self-contained HTML file
```

Open the result and check it before handing it over: every section has notes, images load, nothing says "undefined".

## 6B. Build the site (Build mode only)

Do step 5 first (digest and images), then skip the report and build. Lay the site out from the capture:

```bash
node "$S/scaffold-site.mjs" <dir> --brand "<Brand>" --about "<what the brand does>"     # writes <dir>/site
```

It writes one HTML file per captured page (home is `index.html`) with a shared header whose nav links every page, `assets/site.css` holding the measured design values (colour, font and type-role tokens, radii, shadows, easings, content width) and `assets/site.js` (mobile menu, reveal-on-view helper), one `<section id="s-NN" data-todo>` placeholder per captured section, and `plan.md`: for every page and section, the reference screenshots, size, background and the motion measured there.

Read `plan.md` in full, then build **every page**, section by section:

- Open each section's reference screenshot (and its mobile one) before building it. Match layout, proportions, type, colour, spacing and motion; write all copy for the brand. Keep each section's `id` and delete its `data-todo` when it is done. Replace the footer placeholder too.
- Put section styles in `assets/site.css` under the tokens and shared behaviour in `assets/site.js`; page-only scripts go at the end of that page. Restyle the shared header to match the reference header on every page.
- Draw illustrations, icons and device art yourself in inline SVG or CSS. Reference photos and illustrations are not reused: replace them with drawn art or clearly marked image slots.
- Rebuild motion from the measurements in `plan.md` and the digest (exact durations and easings where given). Interactive pieces (tabs, carousels, games, toggles) must work. Content stays readable without JavaScript and under prefers-reduced-motion.
- Forms do not send anywhere unless the user gives an endpoint: handle submit in the page and say it is not connected. No invented phone numbers, addresses, testimonials, client logos, reviews or results presented as real.

Then check, and repeat until it passes:

```bash
node "$S/check-site.mjs" <dir>/site
```

It loads every page at 1440, 768 and 390 px and fails on script errors, sideways scrolling (naming the element that is too wide), broken or missing links between pages, missing sections and any `data-todo` left. It also writes `<dir>/site/_check/`: full-page screenshots of each page at each width, `compare-<page>-s-NN.jpg` sheets with the reference section beside the built one, and `phone-<page>-N.jpg` sheets that show each page at 390 px as a row of phone screens (the full-page phone shots are too tall to read). Passing the checks does not mean the page looks right: open the comparison sheets and the phone sheets, fix what does not match, and run it again. Only deliver when `ok` is true.

## 7. Deliver

- If an artifact publishing tool is available, publish `report/index.html` with its `assets/` files as one artifact (title: "<Site> design reference"). Use the `--embed` build when the tool takes a single HTML file.
- Otherwise give the user the path to `report/index.html` (or the embedded file) and offer to open it.

Reply in a few lines: the design style in one sentence, the three most distinctive things (usually one type, one color, one motion), anything that could not be captured, and the report. Do not paste the report into the chat.

**Build mode:** publish the site as one multi-file artifact (title: "<Brand> site"): every `*.html` file and `assets/`, but not `plan.md`, `site.json` or `_check/`. If the publishing tool takes only one HTML file, say so and give the folder path instead of merging the pages. Without a publishing tool, give the path to `<dir>/site/index.html`. Reply with the pages built, what was redrawn or left out (logos, photos, games or characters from the reference, contact details), anything not connected (forms, booking), and the link.

## Boundaries

- Analyse public pages only. Never sign in, submit forms, buy, or click links that leave the page; the scripts only open menus, accordions and tabs.
- Respect blocks and challenges; do not bypass them.
- In Build mode the site carries the user's brand, never the reference's: no reference name, logo, copy, photos or illustrations, and nothing that would pass as the reference company. Recognisable characters, games or artwork from the reference are replaced with original ones.
- The report is a private design reference. Its screenshots show someone else's work: remind the user that logos, copy, photos, illustrations, video, Lottie or Rive files and paid fonts must be replaced, and list them under "Assets to replace".
