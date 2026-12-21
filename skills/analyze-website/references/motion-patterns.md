# Reading the motion data

How each measurement in `digest.md` maps to a named pattern, and how to describe its rebuild in words.

## Triggers

| Digest heading | Trigger in the report | Meaning |
|---|---|---|
| On load: Preloader, Entrances, Staggered groups | `load` | Runs once after navigation, no input |
| On load / In view: Loops | `loop` | Keeps running on its own |
| Reveals (triggered when in view), time-based | `in-view` | Starts when the element enters the viewport, then runs on a clock |
| Pinned, Parallax, Horizontal, Scrubbed, Fixed elements tied to scroll | `scroll` | Position follows scroll position |
| Custom cursor | `cursor` | Follows the pointer |
| Reacts to pointer position | `cursor` | Mouse parallax or tilt |
| Hover effects, MAGNETIC | `hover` | On pointer over |
| Click toggles, Mobile menu | `click` | On press |

## Scroll patterns

- **Parallax**: speed below 100% = background layer moving slower; above = foreground moving faster. 80–95% is subtle, 40–70% is strong. Rebuild: translate the layer by a fraction of scroll progress.
- **Pinned / sticky**: the element holds still for N px of scroll. `position: sticky` = pure CSS; "pinned by script" usually means GSAP ScrollTrigger `pin`. A pinned section plus horizontal movement = **horizontal scroll section**.
- **Reveal** (time-based): fade / slide / scale / clip starts at a viewport position (e.g. "top at 80%") and plays over a fixed duration. Group siblings into one entry with a stagger.
- **Scrubbed**: the change spans many scroll steps and stops when scrolling stops; "smoothed" means it coasts a little after (GSAP `scrub: number`, or a lerp).
- **Fixed elements tied to scroll**: progress bars (`scaleX` growing), headers that shrink, hide on scroll down or change color.
- **Smooth scroll**: "YES, keeps moving after a wheel event" = Lenis, Locomotive or similar inertial scrolling. It changes the feel of everything else; always mention it.
- **Mask / clip reveal**: `clip-path` changing, often `inset()` from 100% to 0; reads as an image or text "wiping" in.
- **Split text**: many small spans (`.char`, `.word`, `.line`) under one heading revealed in sequence.

## Load and loop patterns

- **Preloader**: a full-screen overlay that leaves. Note how long it blocks content; long ones hurt shops and portfolios with impatient visitors.
- **Intro sequence**: read entrances in start order; describe as a sequence ("logo 0–0.6s, then nav, then headline words at 80 ms steps").
- **Marquee**: horizontal loop; give px/s and direction. Pause-on-hover is common: check the hover list.
- **Floating / bobbing**: small vertical loop; give amplitude and period.
- **Typewriter / rotating words / number counter**: give the words or the final number and the speed per change.

## Pointer patterns

- **Custom cursor**: small fixed element following the pointer, often with `mix-blend-mode: difference`, often growing over links.
- **Mouse parallax**: elements shift with or against the pointer; give the maximum shift.
- **Tilt**: 3D rotation toward the pointer (matrix3d changes).
- **Magnetic button**: the button moves toward the pointer when it is near the edge.
- **Hover**: describe as before → after with duration and easing ("background ink → orange, 300ms ease; arrow slides 4px right").

## Timing words

- Under 200 ms: instant / snappy. 200–400 ms: quick UI. 500–900 ms: smooth reveal. Over 1 s: cinematic.
- `cubic-bezier(.16,1,.3,1)`, `expo.out`, `power4.out`: fast start, long soft settle ("expo out").
- `ease-in-out`, `power2.inOut`, `sine.inOut`: symmetrical; common on loops.
- `linear`: marquees, rotations, scrubbed effects.

## Canvas, WebGL, video, Lottie, Rive, Spline

These cannot be measured from the page. Describe them from the frames: what moves, how fast, whether it reacts to the pointer or scroll, and how heavy it seems. For rebuild, name the category (shader gradient, particle field, 3D scene, Lottie animation, looping video) and say the user needs their own asset.

## Libraries

The digest lists detected libraries. When GSAP calls are recorded, their duration, ease, stagger and scrollTrigger values are exact: prefer them. "Webflow Interactions" and "Framer appear effects" mean the motion was built in a visual tool; describe the effect, not the tool's settings.
