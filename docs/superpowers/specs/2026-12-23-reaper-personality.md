# The reaper comes back

Asked for by the owner after seeing 3.0: the app and the site lost their
character. Bring back the full logo, the pet, the "your disk is full of ghosts"
voice, and a slight red tint. "Not that much, just subtle hints, subtle
interactions." The 3.0 layout, map, glass and light/dark modes stay.

This replaces the earlier rules that kept brand red inside the mark only, kept
the reaper to "one wink", and listed the 2.x voice as an anti-reference.

## 1. Logo
- The lockup is the original artwork: hand-lettered "cache", the pixel reaper,
  hand-lettered "reaper". Files: assets/logo.png (dark lettering, light theme)
  and assets/logo-dark.png (bone lettering, dark theme). Never redraw it, never
  imitate the lettering with a font.
- Site: in the nav instead of icon + typed name, and in the footer.
- App: top of the sidebar, below the traffic lights, and larger in onboarding
  and Settings > About. It must not crowd the traffic lights or break window drag.
- Headings stay in the system font. Prose still writes "CacheReaper".

## 2. The pet
One shared module, `gui/dist/core/reaper.js` + `gui/dist/css/reaper.css`. It draws
assets/reaper.svg's own pixels as inline SVG. Same proportions, same five
colours. New poses only move, hide or add whole pixels on that 32x33 grid.
Moods:
- idle: rests, blinks now and then (irregular, 4 to 9 s)
- look: pupils shift up to one pixel towards a point
- scan: gentle float, eyes sweep left and right
- reap: one short lean and return, a few pixels lift away
- happy: one small hop, eyes become arcs
- sleep: eyes closed, slow breath
- alert: eyes a little wider, still
Stepped pixel motion, no blur and no smooth rotation. Animations stop when the
element is off screen or the window is hidden. prefers-reduced-motion: still
poses only. Decorative instances are aria-hidden.

## 3. Colour: a hint of red
Neutrals lean warm towards the reaper's hue. The page should read as neutral at
first glance and warm next to a pure grey. It must never look pink.

| token | light | dark |
|---|---|---|
| page background | #faf7f6 | #171213 (site), #1c1819 (app) |
| second background | #f4efee | #1e1718 |
| card surface | #ffffff | #282223 |
| ink | #231a19 | #f8f1ec |
| ink 2 | #685d5b | #ada19e |
| brand button | #d81a1c, hover #c4171a, white text | same, hover #e8282a |
| brand text accent | #cf1b1d | #ff5a52 |
| bone | #fef9e2 | #fef9e2 |

Agents may move a value to pass contrast (4.5:1 for text) but not raise its
saturation.
- Brand red is used for: the logo and pet, ONE main button per screen, the
  selected sidebar icon, the word "ghosts" in the hero, text selection colour.
- Brand red is never used for data. In lists, bars and the map, red still means
  Review only, always with its label. If a brand red button sits right beside a
  red data mark and they read as the same thing, the button goes back to ink.
- Checkboxes, toggles and focus rings stay blue, so choosing never looks like
  danger. Buttons that delete something the owner may not get back keep the
  existing danger style and words.

## 4. Voice
Dry, short, a little haunted. The joke must still be a true statement.
Words that belong: ghosts, haunt, reap, rest, bones, soul, graveyard.
- Wit is allowed in: site headlines, onboarding welcome, scan progress titles,
  empty states, the success receipt title, About.
- Wit is NOT allowed in: anything that says what will be deleted, how to get it
  back, permissions, errors, warnings, confirm buttons, accessibility labels,
  section names, search metadata title. Those stay plain.
- At most one joke per screen. The plain meaning is always beside it.

Hero: "Your disk is full of ghosts." with "ghosts" in the brand accent.
Lede keeps the 2.x idea in plain words: dead caches, abandoned node_modules,
builds from projects left for dead; CacheReaper finds them, grades each one, and
tells you how you get it back before anything goes.
"Know what's safe to delete." stays on the page as a later heading.
Other 2.x lines worth reusing where the claim is still true: "You didn't put
83 GB there. But there it is." (only with a number labelled as demo data),
"So why haven't you deleted it?", "Every finding wears its risk.",
"See your disk the way the reaper does.", "Seven guards between you and a very
bad day.", "Reap what your tools have sown.".
App examples: scanning "Looking for ghosts"; nothing found "No ghosts here";
cleaned "21 MB laid to rest"; first run "Your disk is full of ghosts.";
history empty "Nothing buried yet".

## 5. Small interactions
App: sidebar pet blinks and glances at the pointer when it is near; it floats
while a scan runs; one reap when a clean finishes, with a hop on the receipt;
it sleeps in empty states; seven quick clicks on it in About gives a small
surprise that changes nothing. Cleaned map blocks may flash bone once and drain
to grey, as the 2.x hero did.
Site: the hero map is quietly reaped, one block at a time (bone flash, falling
pixels, grey), slow, faint and paused off screen; the hero pet stands on the
window's top edge and watches the pointer; the main button gets a one-time peek
on hover; the footer pet sleeps and wakes on hover. One pet per viewport at most
besides the logo.
Nothing blocks a click, delays a result, moves layout, or plays sound.

## 6. Unchanged
Safety rules, delete behaviour, honesty rules in the landing PRODUCT.md, keyboard
use, contrast, both themes, Windows look, native glass geometry.
