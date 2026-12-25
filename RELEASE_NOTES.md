# CacheReaper 3.1.0

**Needs macOS 11 or later.** On macOS 10.13 to 10.15, press "Later", not
"Install and restart", and stay on 2.1.0. Your app offers 3.1 even though it does
not support your Mac.

See what your biggest folders are, and which of them you can download again.

## What's new

- **Big Folders.** After a full scan, this page lists the folders of 500 MB or more
  in your projects that no cleaning rule covers, and says why each one is there: in
  use, probably made here, or can be downloaded again. When it is unsure, it says
  keep.
- **Clean up forgotten downloads (macOS).** Copies of Hugging Face models and Python
  packages inside your projects can be moved to the Trash, never deleted outright.
  Every file has to match its original checksum, and is checked again right before
  the move. They are never selected for you.
- **History shows what was in it.** For these downloads, the receipt lists the model
  or package versions, so you know what to download again.
- **More caches found on macOS.** Claude Desktop's web cache, old Codex logs, Android
  NDK versions, and npm packages left in Claude Code worktrees.
- **New command: `cachereaper explain <folder>`.** The same explanation in the
  Terminal. It removes nothing.

## Safer

- Claude, Codex and Gemini conversations are now refused by every cleaning rule.
- Protected reference folders stay protected however their path is typed. Before,
  the command line tool could miss one typed with different capital letters.

## Fixed

- The Disk Map could draw old blocks after a rescan that finished while it was
  hidden.

## Upgrading

Version 1.5 and later offer this update themselves. The Windows app is not code
signed yet, so SmartScreen may still warn when you run the installer.
