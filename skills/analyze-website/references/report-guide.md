# analysis.json: what to write

`build-report.mjs` reads `<capture-dir>/analysis.json` and combines it with the measured data. Every field is optional, but a good report fills all of them. Write plain sentences; no code, no markdown inside strings. The `//` notes below explain the fields: leave them out of the real file, which must be valid JSON.

```json
{
  "site_name": "Acme Studio",
  "mode": "reference",                       // or "replicate"

  "summary": {
    "style_name": "Swiss editorial with soft motion",
    "one_liner": "One sentence a designer would say about this site.",
    "style_reasons": ["Evidence 1 with a number or a color", "Evidence 2", "Evidence 3"],
    "key_traits": ["The 3 to 6 things that make it recognisable"]
  },

  "project": { "name": "...", "stack": "language or framework the user named", "notes": "what the project needs" },
  "for_your_project": [                      // replicate mode only
    { "area": "Hero motion", "keep": "what to carry over", "adapt": "what to change for this project and why", "in_your_stack": "the approach in their stack, in words" }
  ],

  "tokens": {                                // omit any part to fall back to measured values
    "palette": [ { "name": "Paper", "hex": "#f4f1ea", "role": "page background" } ],
    "type": [ { "role": "Display", "family": "Neue Montreal", "size": "96px", "weight": "500", "lineHeight": "0.95", "letterSpacing": "-0.03em", "transform": "none", "sample": "Short sample text", "note": "drops to 48px on mobile" } ],
    "spacing": ["8px", "16px", "24px", "40px", "64px", "120px"],
    "radius": ["0px", "12px", "999px"],
    "shadows": ["0 10px 30px rgba(0,0,0,.08)"],
    "container": "1280px, 40px side margins",
    "grid": "12 columns, 24px gutter",
    "breakpoints": ["768px", "1024px"],
    "motion": {
      "durations": ["200ms hovers", "800ms reveals", "1.2s intro"],
      "easings": [ { "name": "Expo out", "value": "cubic-bezier(.16,1,.3,1)", "use": "reveals and intro" } ]
    }
  },
  "tokens_notes": "One or two sentences on how the system fits together.",
  "fonts": ["Display: <family>, source (Google / Adobe / self-hosted / paid foundry), free alternative if paid"],

  "pages": [
    {
      "slug": "home",                        // must match the slug in run.json
      "title": "Home",
      "notes": "What this page is for and how it is built overall.",
      "mobile_menu": "How the menu opens on mobile.",
      "sections": [                          // index = the section number in digest.md
        { "index": 1, "name": "Hero", "layout": "...", "components": ["..."], "motion": "...", "responsive": "...", "notes": "..." }
      ]
    }
  ],

  "motion_summary": "Two sentences on the motion personality: speed, easing, how much moves.",
  "animations": [
    {
      "where": "Home > hero headline",
      "trigger": "load",                     // load | loop | in-view | scroll | hover | cursor | click
      "what": "Words rise from a mask and fade in",
      "timing": "800ms per word, 80ms stagger, starts at 1.2s, expo out",
      "loop": false,
      "built_with": "GSAP SplitText (detected)",
      "rebuild": "How to rebuild it, in words",
      "frames": ["pages/home/frames/load-012.jpg", "pages/home/frames/load-016.jpg"]   // paths relative to the capture folder, up to 8
    }
  ],

  "responsive": ["What changes at each breakpoint, one point per line"],
  "imagery": "Photo / illustration / 3D style, treatments, aspect ratios.",
  "icons": "Icon set and style, or none.",
  "copy_tone": "Voice and length of the copy.",
  "quality": ["Contrast, reduced motion, heading order, page weight, performance risks"],
  "assets_to_replace": [ { "item": "Logo and wordmark", "why": "their brand" } ]
}
```

## Writing each part

- **summary.style_reasons**: evidence, not adjectives. "Body text 18px/1.6 in a grotesk on #f4f1ea" beats "clean and modern".
- **tokens.palette**: 4 to 10 colors with names and roles. Merge near-identical values.
- **tokens.type**: one row per role actually used (display, h1 to h3, body, small, label, button, nav). Add the mobile size in `note`.
- **pages.sections**: one entry per section in the digest, same index. Name it the way a designer would ("Logo wall", "Case study grid", "Pinned feature scroller").
- **animations**: one entry per distinct effect. Group repeats. Order inside each trigger: most visible first. Include frames for load and in-view effects when they show the motion.
- **for_your_project**: 4 to 10 rows covering color, type, layout, the signature motion, and anything to drop for their audience (for example a long preloader on a shop).
- **assets_to_replace**: every logo, photo set, illustration, video, Lottie/Rive/Spline file, paid font and distinctive copy.
