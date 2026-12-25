---
name: analyze-website
description: Analyzes a reference website's design and motion and delivers a reference report artifact. Captures code, screenshots of every section at three widths, scroll motion, load and loop animations, hover and cursor effects, fonts, colors, spacing and layout across 3 to 5 key pages. Use when the user shares a reference site and says "analyze this website", "break down this site", "what fonts / animations / style does this site use", "I want my site to feel like this", "replicate this website", or "use this as a reference".
---

# Analyze a reference website

Capture a reference website in a real browser, measure its design system and every animation, then write a reference report the user can build from in any language. **Never write code for the user's site, and never copy the reference site's code into the report.** The report describes; the user builds.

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
- **Replicate for my project**: also ask for the project (what it is, brand, audience), the language or framework the user will build in, and which parts of the reference they want (everything, the motion, the layout, the type). Their answers drive the "For your project" section.

If the user already said which, do not ask again. When nobody answers, use Reference.

## 3. Choose the pages

Default is 3 to 5 key pages. Skip this step when the user asked for a quick look (`--quick`, home page only) or named the pages.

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

## 6. Write analysis.json and build the report

Write `<dir>/analysis.json` following `references/report-guide.md` exactly (field names matter). Then:

```bash
node "$S/build-report.mjs" <dir>            # report/index.html + report/assets/
node "$S/build-report.mjs" <dir> --embed    # one self-contained HTML file
```

Open the result and check it before handing it over: every section has notes, images load, nothing says "undefined".

## 7. Deliver

- If an artifact publishing tool is available, publish `report/index.html` with its `assets/` files as one artifact (title: "<Site> design reference"). Use the `--embed` build when the tool takes a single HTML file.
- Otherwise give the user the path to `report/index.html` (or the embedded file) and offer to open it.

Reply in a few lines: the design style in one sentence, the three most distinctive things (usually one type, one color, one motion), anything that could not be captured, and the report. Do not paste the report into the chat.

## Boundaries

- Analyse public pages only. Never sign in, submit forms, buy, or click links that leave the page; the scripts only open menus, accordions and tabs.
- Respect blocks and challenges; do not bypass them.
- The report is a private design reference. Its screenshots show someone else's work: remind the user that logos, copy, photos, illustrations, video, Lottie or Rive files and paid fonts must be replaced, and list them under "Assets to replace".
