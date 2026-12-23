# CacheReaper 3.0.0

A new desktop app. It opens on one number, how much can be cleaned safely, and
everything else is one click away in the sidebar.

## What's new

- **New design.** Built for current macOS, with Liquid Glass on macOS 26. Light
  and dark modes, or follow the system.
- **One plain list for each kind of file.** App Caches, Developer Junk, System
  Junk, Large Files, Old Files, Duplicates and Leftovers. Every item you can
  clean says how you get it back, or that you cannot.
- **Perspective.** A full-window Disk Map with everything else hidden, so you see
  only your disk.
- **One Scan button.** Scan your home folder, the entire disk, a folder you
  choose or a saved profile. A normal scan reads names, sizes and dates, and
  a few small marker files, never the contents of your own files. Finding
  duplicates does read contents, and says so first.
- **Signed and notarized on macOS.** The app opens normally after download, with
  no Terminal command.
- **Correct whole-disk totals.** An entire-disk scan no longer counts the data
  volume twice.

The Planner, cleanup history, quarantine and snapshots are all still here.

## What has not changed

- Nothing is deleted without a rule, and every item is checked again just before
  it is removed.
- Large and old files can be shown in Finder, not deleted from the app.
- An entire-disk scan only cleans inside your home folder. Anything outside it is
  marked view only.

## Upgrading

Version 1.5 and later offer this update themselves. macOS may ask once more for
access to Desktop, Documents and Downloads, because the app now has a permanent
signature. Later updates should not ask again.

The Windows app is not code signed yet, so SmartScreen may still warn when you
run the installer.
