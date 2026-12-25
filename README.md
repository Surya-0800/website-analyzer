# Website Analyzer

A Claude plugin that studies a reference website the way a senior designer would and hands back either a **reference report** (what the site looks like, how it is built, how everything on it moves) or a **working multi-page replica site** built for your own brand. It never copies the reference site's code, text or images.

## What it captures

| Area | What you get |
|---|---|
| Pages | 3 to 5 key pages picked from the navigation (you can swap them), or the home page only in quick mode |
| Screenshots | Full page and every section at 1440, 768 and 390 px; first screen; mobile menu open |
| Code and stack | Rendered DOM, CSS, asset list, framework (Next.js, Webflow, Framer, Shopify…) and motion libraries (GSAP, Lenis, Lottie, Three.js…) |
| Load animation | Preloader, intro sequence with start/end times, staggers, exact CSS and GSAP timings, video + timestamped frames |
| Loops | Marquees (px/s), floating, rotation, pulses, typewriters, counters, rotating words |
| Scroll motion | Parallax speed, pinned and sticky sections, horizontal scroll, reveals (trigger point, duration, easing), scrubbed effects, progress bars, smooth scrolling |
| Pointer | Custom cursor, mouse parallax and tilt, magnetic buttons, hover states with transitions, menus/accordions/tabs |
| Design system | Fonts and sources, type scale per breakpoint, palette, spacing scale, radius, shadows, container and grid, breakpoints, easing curves, CSS variables |
| Quality | Contrast, heading order, alt text, reduced-motion support, page weight |

## Three modes

- **Reference**: what the site does and how it does it.
- **Replicate for my project**: tell Claude about your project and your language or framework; the report adds a *For your project* section mapping each finding to your build, in words.
- **Build a replica site**: give Claude your brand name and what it does. It captures the reference's key pages and builds the same number of pages with the same layout, type, colour and motion, written for your brand, checks every page at three widths, and publishes the site.

## Install

In Claude Code, add the marketplace and install the plugin:

```
/plugin marketplace add Surya-0800/website-analyzer
/plugin install website-analyzer@website-analyzer
```

The first time you use it, Claude runs a one-time setup that downloads Playwright and its Chromium (about 150 MB). They go into a per-user folder, so plugin updates do not download them again:

| OS | Folder |
|---|---|
| macOS | `~/Library/Caches/website-analyzer` |
| Linux | `$XDG_CACHE_HOME/website-analyzer` (default `~/.cache/website-analyzer`) |
| Windows | `%LOCALAPPDATA%\website-analyzer` |

Set `WEBSITE_ANALYZER_HOME` to use another folder.

## Using it

Ask Claude, for example:

> Analyze https://example.com — I want my bakery site to feel like this. I'll build it in Next.js.

Claude picks the pages, shows you the list, runs the capture (about 2 to 4 minutes per page), looks at the screenshots and frames, and publishes the report.

> Clone https://example.com for my company Acme Robotics, which sells warehouse robots.

In Build mode Claude does the same capture, then lays out one page per captured page, builds each section from its screenshot and measurements, runs the site checker until every page passes, and publishes the site.

## Requirements

- Node.js 18 or newer, with npm
- Internet access to the site you analyze, and to npm and Playwright's download server for the one-time setup
- macOS, Linux or Windows. On a minimal Linux install Chromium may need system libraries: `npx playwright install-deps chromium` (needs sudo)

Nothing else: video frames and contact sheets are decoded by the same Chromium, so ffmpeg is not needed.

## Running the scripts yourself

```bash
cd skills/analyze-website/scripts
node setup.mjs                                          # once per machine; --check only reports
node run.mjs https://example.com --pick-only            # see which pages it would capture
node run.mjs https://example.com --pages https://example.com/,https://example.com/about
node run.mjs https://example.com --quick                # home page, desktop only
# then, with an analysis.json written into the output folder:
node build-report.mjs website-analysis/example.com      # add --embed for one self-contained file
# or, to build a replica site:
node scaffold-site.mjs website-analysis/example.com --brand "Acme" --about "warehouse robots"
node check-site.mjs website-analysis/example.com/site   # every page at 3 widths; fails until all sections are built
```

Output folder: `digest.md` (everything condensed), per-page JSON files, `screens/`, `video/`, `frames/`, and `report/index.html`. Build mode adds `site/`: one HTML file per page, `assets/site.css` and `assets/site.js`, `plan.md`, and `_check/` with screenshots and reference-vs-built comparison sheets.

## Boundaries

- Public pages only: it never signs in, submits forms, buys, or follows links away from the page. It only opens menus, accordions and tabs.
- It declines cookie banners where a reject button exists, and stops if a site blocks automated browsers.
- The report is a private design reference. Logos, copy, photos, video, animation files and paid fonts belong to their owners and are listed under *Assets to replace*.
- A built site carries your brand, not the reference's: its words are written for you and its art is redrawn. Forms are left unconnected until you give an endpoint.

## Structure

```
.claude-plugin/plugin.json
skills/analyze-website/
  SKILL.md                     how Claude runs the analysis
  scripts/
    setup.mjs                  one-time setup and --check (any OS)
    run.mjs                    capture orchestrator
    build-report.mjs           report builder
    scaffold-site.mjs          Build mode: pages, shared tokens, nav, section placeholders, plan.md
    check-site.mjs             Build mode: every page at 3 widths, links, placeholders, comparison sheets
    lib/env.mjs                data folder, Playwright loading, launch errors
    lib/frames.mjs             frames and contact sheets, decoded in Chromium
    lib/listeners.js           in-page recorder (mutations, GSAP, animations, sampling)
    lib/pick-pages.mjs         key-page selection
    lib/capture.mjs            DOM, assets, stack, sections, screenshots
    lib/styles.mjs             fonts, type, color, spacing, layout, CSS motion
    lib/animations.mjs         load, loops, text effects, media
    lib/scroll.mjs             scroll-linked motion and in-view effects
    lib/mouse.mjs              cursor, pointer, hover, safe clicks
    lib/digest.mjs             digest.md writer
  templates/report.css
  references/                  motion patterns, style glossary, report guide
```
