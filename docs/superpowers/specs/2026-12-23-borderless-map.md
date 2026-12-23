# The map as one solid sheet

Asked for by the owner: "The bordered view is not looking that appealing. The
view where there are no borders and the maps are touching each other by just a
plain stroke dividing them looks promising as a disk. When hovered it should
show more information about that chunk." At rest: minimum. On hover: more.

Applies everywhere the map is drawn: Disk Map, Perspective, website.

## At rest
- No folder title bars, padding, nested boxes, rounded tiles, gaps or top edge
  highlights. Tiles fill the whole area and share edges.
- One plain stroke divides neighbours, on whole device pixels: 1px between tiles
  in the same top folder, and a clearly stronger one (2px) between top folders,
  so the big regions read at a glance. Stroke colour comes from the base colour.
  No doubled lines where regions meet, none around the outer edge.
- Only the outside of the whole map keeps its rounded corners.
- Words are few: a name on tiles large enough to carry it calmly, size only on
  the largest. Small tiles are plain colour. No label clutter, no cut-off stubs.
- Colour does the work: Safe green, Reinstall amber, Review red, the rest calm
  greys that lean slightly warm (see 2026-12-23-reaper-personality.md).
  Neighbouring greys may differ very slightly by top folder so a large grey area
  still has shape. Kind and Age modes work the same way.
- Many thousands of tiny items must look like fine grain, not noise.

## On hover
- The tile lifts in brightness with a crisp outline; the top folder it belongs to
  gets a soft outline, and the rest of the map dims very slightly.
- A card near the pointer, never under it and never off screen, shows: name, size
  and share of the current folder; where it is (folder trail); number of files
  and last changed when known; what it is and its tier; how it comes back, or
  that it does not; what a click does.
- The card appears quickly (under 100 ms), follows without lag, and moving across
  tiny tiles must not flicker. Keyboard focus shows the same card. The
  screen-reader readout keeps saying the same facts.

## Moving around
- With no title bars to click, a plain click steps into the top folder under the
  pointer, one level at a time; the breadcrumb, Delete key and toolbar arrow step
  out. Files keep their current click behaviour. Command/Ctrl-click, drag box,
  arrows, selection, Enter, context menu, pinned legend and zoom keep working.
- Selection must be obvious without borders: a blue wash and outline.

## Limits
Safety and selection rules do not change. 60 fps hover with 20,000 nodes.
Reduced motion, more contrast and both themes supported.
