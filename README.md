<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png" />
    <img src="assets/logo.png" alt="cachereaper" width="400" />
  </picture>
</p>

<p align="center">
  <a href="https://github.com/samreshan/cachereaper/releases/latest">
    <img src="assets/download.png" alt="Download cachereaper" width="230" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/samreshan/cachereaper/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/samreshan/cachereaper?style=flat-square&color=ea1d1f&label=latest" /></a>
  <img alt="macOS 11 or later, universal" src="https://img.shields.io/badge/macOS-11%2B%20universal-5a5a5a?style=flat-square" />
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-5a5a5a?style=flat-square" />
  <img alt="Python 3.9+" src="https://img.shields.io/badge/CLI-Python%203.9%2B-5a5a5a?style=flat-square" />
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-5a5a5a?style=flat-square" /></a>
</p>

Reclaim disk space from caches and build artifacts, with a risk tier on every
finding and guards that make it hard to delete something you wanted.

**Version 3.0** is a new desktop app: light and dark modes, one plain list for
each kind of file, a full-window map of your disk, and a signed and notarized
macOS build. Read the [release notes](RELEASE_NOTES.md).

**Nothing is deleted without a rule**, and every rule carries a tier and a note
on how you get it back, or that you cannot. **Build artifacts must prove what they are** —
a `target/` is only a Rust build if `Cargo.toml` sits beside it; ambiguous names
like `dist/` are claimed only when git already ignores them. **Dry-run is the
default.**

```
LOW RISK      pure caches, regenerate automatically   [5.0G]
  --------------------------------------------------------------------------
      1.2G        pnpm-store                 pnpm content store
      1.2G  x17   app-cache                  app HTTP cache
    800.1M        vscode-vsix                VS Code extension installers
    595.3M        cargo-registry             cargo crate sources + archives

MEDIUM RISK   reinstallable, costs you time/bandwidth   [3.2G]
  --------------------------------------------------------------------------
    701.3M        nuget-packages             NuGet global packages
    255.2M  x7    node-modules               installed npm packages

HIGH RISK     stateful or expensive - review each one   [1.8G]
  --------------------------------------------------------------------------
      1.4G        rustup-toolchains          rust toolchains
            ! prefer `rustup toolchain uninstall <old>` to keep the active one
```

## Install

**Desktop app, macOS**: download
[`cachereaper-macos-universal.dmg`](https://github.com/samreshan/cachereaper/releases/latest/download/cachereaper-macos-universal.dmg),
open it and drag cachereaper to Applications. From 3.0 it is signed with an Apple
Developer ID and notarized, so it opens like any other app.

> **3.0 needs macOS 11 Big Sur or later.** On macOS 10.13 to 10.15, stay on 2.1.0
> and [turn off its update check](#macos-1013-to-1015).

Or from the terminal, which checks the signature before installing:

```bash
curl -fsSL https://raw.githubusercontent.com/samreshan/cachereaper/main/install.sh -o install.sh
bash install.sh
```

**Desktop app, Windows 10/11** — run
[`cachereaper-windows-x64-setup.exe`](https://github.com/samreshan/cachereaper/releases/latest/download/cachereaper-windows-x64-setup.exe).
There is an [`.msi`](https://github.com/samreshan/cachereaper/releases/latest/download/cachereaper-windows-x64.msi)
for deploying it centrally.

**CLI** — one file, no dependencies, Python 3.9+, macOS, Linux and Windows:

```bash
git clone https://github.com/samreshan/cachereaper
install -m 755 cachereaper/cachereaper.py ~/.local/bin/cachereaper
```

<details>
<summary>macOS says the app is damaged?</summary>

That is a release from before 3.0. Those were not signed with a Developer ID, so
macOS cannot tell who made them and calls them damaged. Install the latest
version instead. If you need an older one, `bash install.sh v2.1.0` installs it
and clears the flag that blocks it.

If 3.0 or later says this, the download really is incomplete or altered. Delete
it and download it again.
</details>

<details>
<summary>Windows says "Windows protected your PC"?</summary>

The Windows installer is not code signed yet, so SmartScreen has no publisher to
name and warns about it. Choose **More info**, then **Run anyway**.
</details>

### macOS 10.13 to 10.15

The desktop app from 3.0 on does not support these versions. Stay on 2.1.0:

1. In the app, run a scan. The side panel appears with the results. At the bottom
   of it, under the version number, untick **check on launch**.
2. If 3.0 is offered, press **Later**, not **Install and restart**. 2.1.0 cannot tell that
   your macOS is too old, so it offers 3.0 anyway, both on launch and from
   **Check for updates**.

If 3.0 is already installed and does not open, this puts 2.1.0 back:

```bash
curl -fsSL https://raw.githubusercontent.com/samreshan/cachereaper/main/install.sh -o install.sh
bash install.sh v2.1.0
```

Your settings and cleanup history are kept. The CLI does not depend on the macOS
version, only on Python 3.9 or later.

## Use the CLI

```bash
cachereaper                                  # scan, low-risk only (default)
cachereaper scan --tier high -v              # everything, with individual paths
cachereaper select                           # pick what to remove, interactively
cachereaper clean --tier low                 # delete safe caches (confirms first)
cachereaper clean --tier medium --dry-run    # rehearse it
cachereaper tools                            # safer vendor commands + all rules
cachereaper explain ~/project/tmp            # what the parts of a big folder are, and why
```

`select` opens a picker where low-risk groups start ticked and medium and high
start empty, so pressing `d` immediately does the conservative thing.

| flag | effect |
| --- | --- |
| `--tier low\|medium\|high` | highest tier to include (default `low`) |
| `--stale-days N` | only things untouched for N days |
| `--min-size 10M` | ignore anything smaller |
| `--only` / `--exclude RULE...` | filter by rule id |
| `--roots DIR...` | where to hunt for project artifacts (default `$HOME`) |
| `--profile NAME_OR_ID` | use one saved root and its exclusions (cannot be combined with `--roots`) |
| `--exclude-path PATH...` | additional directories not to traverse in this scan |
| `--ignore-saved-exclusions` | ignore saved global/profile exclusions for a reproducible scan |
| `--system` | also `/Library/Caches`, `/private/var/folders` (sudo to delete) |
| `--json` | machine-readable output |

`cachereaper update` is the only command that touches the network, and it only
does so when you run it. It reports what the newest release is; `--install`
downloads that version and replaces the file you ran, atomically, leaving the
old one intact if anything goes wrong. A copy installed by pip says so and
points you back at pip instead.

## The desktop app

GrandPerspective shows you what is big. cachereaper shows you what is big **and**
safe to delete.

Press **Scan**. When it finishes, Overview shows how much can be cleaned safely
and what is using the rest of the disk. The sidebar has a list for each kind of
file:

| view | what it shows |
| --- | --- |
| **Overview** | disk use by category, what can be cleaned, and how fast the disk is filling |
| **Disk Map** | a treemap of everything scanned. **Perspective** hides the rest of the window |
| **App Caches**, **Developer Junk**, **System Junk** | what the rules found. Safe items start ticked, and you review everything before it is cleaned |
| **Large Files**, **Old Files** | view only: show in Finder, never deleted from here |
| **Duplicates** | exact copies, proven by reading the files. Move one to the Trash or quarantine. Similar photos, videos and audio are view only |
| **Big Folders** | after a full scan, what the big folders (500 MB or more) in your projects are and why, when no cleaning rule covers them: in use, probably made here, can be downloaded again. It leaves out Library, Movies, Music, Pictures, hidden folders, and loose files beside a project or a bigger folder. Unmodified downloads can be moved to the Trash; the rest is view only |
| **Leftovers** | data from apps that no longer seem to be installed, and projects whose build files you can make again. View only |
| **Planner** | ask a question about the scan, or plan how to free a set amount |
| **History** | cleanup receipts, quarantine and past scans |

Green, amber and red are the three risk tiers in every list. The map starts with
the same colours and can show kind or age instead. On the map, selecting anything inside a `node_modules` selects *that folder*, not
*those 400 files*.

**Settings** (⌘,) has the theme (System, Light or Dark), folder access, profiles,
exclusions, reference folders, updates and privacy.

### What to scan

The menu beside **Scan** chooses where to look: your home folder (the default),
the entire disk, a folder you choose, or a saved profile. Scanning the entire
disk is for looking: cleaning stays inside your home folder, and anything found
outside it is marked **view only**. To clean an external drive or another
folder outside home, choose that folder itself.

### Scan depth

A storage overview should never quietly become a content scan, so there are three
separate depths:

| depth | reads | produces |
| --- | --- | --- |
| **Everything** | names, sizes and dates, plus the few small marker files a rule needs. Never the contents of your own files | everything except Duplicates. The default |
| **Known caches only** | directory metadata and rule markers | known caches and build artifacts. Faster |
| **Compare file contents** | Everything, plus the contents of possible copies and similar media | exact duplicates, proven with full SHA-256 hashes, and similar media |

The last two are under **Advanced** in the scan menu, and **Duplicates** starts
the last one too. The rest of this section calls the three Whole Disk, Cache and
All Files.

Whole Disk insights are read-only. Personal files are never sent through the
cache deletion path. In All Files mode, one member of a fully verified duplicate
group can be moved through macOS's native Trash API (the default) or into a
same-volume CacheReaper quarantine vault. If native Trash is unavailable, an
explicitly confirmed action falls back to quarantine instead of deleting the
file directly. Cache Scan retains no file-level inventory.

Both personal-file actions are authorized only by the newest completed All Files
scan. CacheReaper rehashes the selected file and requires another unchanged copy,
then durably records its intent before asking the filesystem to move anything.
Native Trash remains recoverable through Finder; quarantine remains recoverable
inside CacheReaper and does not free space until a separately confirmed expiry.

Quarantine is authorized only by the newest completed All Files scan. CacheReaper
rehashes the selected file and requires another unchanged copy before moving it
atomically into `<scan root>/.cachereaper-quarantine`. It first persists an
append-only manifest under `~/.cachereaper/quarantine-*.jsonl`, invalidates the
scan evidence after a move, never overwrites an occupied restore path, and can
recover a move interrupted between its planned and completed manifest events.

Quarantine retention defaults to 30 days and can be changed to 7, 30, 90, 365,
or **Never**. Nothing expires automatically: after the deadline, History
can expose a permanent-expiry action that requires typing an item-specific phrase.
Immediately before deletion, CacheReaper rehashes the quarantined file and
requires an unchanged peer captured from the original duplicate group. Legacy
records without that evidence remain restorable but cannot be expired.

**History** projects cleanup receipts, quarantine manifests, and
native Trash transaction events into one chronological audit view. Interrupted
moves are never presented as successful: they are marked **Interrupted** or
**Needs attention**.

Completed Cache, Whole Disk, and All Files scans also publish immutable local
summaries under `~/.cachereaper/index/`. A later scan shows size on disk,
file-count, kind, and folder growth against the latest snapshot for the
same root, filesystem identity, and mode. Only the newest 20 snapshots per
root/mode are retained.

Deep Scan caches partial and complete SHA-256 results by filesystem identity,
logical size, and high-resolution modification time. Unchanged candidates avoid
being read again; mutations get a new key and are rehashed. The cache is bounded
and age-pruned. A corrupt or newer hash-index schema produces a visible warning
and is rebuilt; unreadable snapshot records are ignored. Neither can block
startup or become action authority. Cross-platform
filesystem notifications invalidate duplicate evidence and show a **Files
changed** button, which scans again, whenever the scanned root changes.

**Ask**, in the Planner, turns a question into a small typed filter over the
current evidence and shows how it was understood. The filter accepts size, age,
category, path, risk, insight kind, recovery method, and provenance clauses.
Words it does not know become a search in file paths, and the scanner refuses
anything outside that grammar, so a question can never run a command. **Make a
plan** turns
a target size and Safest, Balanced, Maximum, or Fastest Recovery policy into a
deterministic review plan, bound to that scan. Plans never execute themselves,
never add paths, and distinguish immediately reclaimable cache space from space
that remains occupied until system Trash is emptied. Protected reference roots
are excluded from duplicate actions.

Optional local-model support is compiled with the `local-ai` Cargo feature. Its
adapter can return only bounded rankings and explanations for existing insight
IDs. Strict JSON validation rejects unknown fields, paths, action requests,
unknown IDs, duplicate IDs, malformed output, and oversized text. The model is
presentation-only: typed scanner and rule evidence remains the sole authority
for every permitted action, and deterministic explanations work without a
model.

### Advanced local intelligence (M6)

All Files scans now add bounded, local similar-media analysis. Images use a
decoded perceptual difference hash; video and audio use eight evenly spaced,
streamed samples. Results expose an algorithm and minimum similarity score, are
labelled **View only**, and never inherit the exact-duplicate Trash or
quarantine actions. The analyzer considers at most 256 candidates and 64 groups
per media kind, rejects files over 512 MB, caps decoded images at 40 megapixels
and 192 MB of decoder allocation, and discards partial groups after cancellation.

Whole Disk and All Files scans compare top-level application cache/data owners
with a bounded local catalogue of installed apps. A match is evidence of current
ownership; a miss is only a **possible leftover** because portable and custom
installs may not appear in the catalogue. These hints are reveal-only and never
authorize deletion.

Project manifests and lockfiles identify regenerable rule-backed artifacts for
Rust, JavaScript, Python, JVM, Swift, CocoaPods, Go, Dart, and Elixir projects.
The estimate reports artifact bytes, rough rebuild time, and an upper-bound
download size. It does not inspect working-tree changes, and source files plus
repository metadata remain outside the action model.

Once a root and scan mode have at least two local snapshots spanning an hour,
CacheReaper derives a robust median growth rate and an estimated date for the
volume to reach 10% free space. With three or more snapshots it also flags large
category or directory jumps against the prior median. Forecasts and anomalies
are explanatory evidence, not cleanup authority.

The `offload-connectors` Cargo feature exposes a provider-neutral connector
contract. Builds configure no cloud provider by default and perform no upload.
Before any future provider receives an item, the core creates a tamper-evident
disclosure naming the selected files, destination, estimated bytes, and data
leaving the device, then requires its exact confirmation phrase. Connector
receipts are schema-checked and cannot create local deletion actions.

Folders designated as **immutable reference roots** remain in scans and can act
as master copies when proving duplicates. CacheReaper blocks cache deletion,
quarantine, restore, and deletion of any ancestor folder that would modify a
reference root. These boundaries are shared by the desktop app and CLI; ignoring
saved scan exclusions never disables them. Manage them in **Settings**, under
**Scanning**.

### Folder access

macOS gates three folders, Desktop, Documents and Downloads, and left alone it
raises a consent dialog for each one mid-scan. cachereaper asks for them up front
instead, in one screen, with a switch each. Aim it at a project directory and it
asks for nothing at all. Answers live in `~/.cachereaper/config.json`, and a
folder you allowed can be handed back in **Settings**, under **Permissions**,
which resets macOS to asking again.

**The scan itself never raises a dialog.** A folder you have not allowed is not
read, and the Photos library, Contacts, Calendars and Reminders are never read at
all: each is its own consent prompt and no rule claims anything inside them.

Before 3.0 every update reset these permissions. Upgrading to 3.0 may ask one
last time, because the app moved to a permanent Developer ID signature.

### Scan accounting, profiles, and cancellation

The Map is always sized by **reclaimable bytes**: the scanner’s conservative
estimate of blocks that deleting a file can release. **Scan details**, at the end
of the Overview, separately shows the size **with shared copies**
(`st_blocks`-style references), the **logical size** (file lengths), and the
bytes **shared by several files** where the filesystem exposes them. Sparse files, cloud placeholders, hard links, APFS clones, and snapshots
mean those values need not agree or fit neatly inside physical capacity. An
impossible total is never hidden: the Overview limits its bar to what the disk
reports and says so.

Profiles save one absolute root plus profile-specific path and rule exclusions.
Global exclusions apply everywhere. Path exclusions are empty visible
boundaries that are never opened; rule exclusions leave their bytes on the map
but suppress cleanup suggestions. Paths are normalized lexically without
following symlinks. A running scan can be cancelled; all workers finish and the
partial tree is discarded, leaving the previous result in place after a rescan.
The optional fields in `~/.cachereaper/config.json` are
`global_excluded_paths`, `global_excluded_rules`, `profiles` (each with stable
`id`, unique `name`, absolute `root`, `excluded_paths`, and `excluded_rules`),
and `last_profile_id`. Older configs migrate through defaults without rewriting
the access or update preferences already stored there.

### Updates

The app asks the release page whether there is a newer build when it opens, and
says nothing unless there is. When there is, it names the version and offers to
install it: one click, and it downloads, replaces itself and restarts. Nothing
about your machine is sent, and nothing is installed without being asked for.
This tool deletes files, so the binary that does that is not something to swap
out quietly.

**Settings**, under **Updates**, has the version, a **Check now** button, and a
**Check automatically** switch.

Every update is signed with a key whose public half is compiled into the app, and
a download that does not match it is refused. That check is separate from Apple's
signature and applies on Windows too.

The app never restarts for an update while files are being cleaned or moved. It
waits, and if that takes too long it leaves the update for later. A running scan
is stopped.

Version 3.0 needs macOS 11 or later, and 2.x offers it to older Macs too. See
[macOS 10.13 to 10.15](#macos-1013-to-1015).

Copies of 1.4.0 and earlier have no updater in them and have to be replaced once,
by hand, before they can start doing this themselves.

## Risk tiers

| tier | meaning | examples |
| --- | --- | --- |
| **low** | regenerates itself, costs you nothing | npm/pip/cargo caches, Electron app caches, `__pycache__`, DerivedData |
| **medium** | reinstallable, costs time or bandwidth | `node_modules`, virtualenvs, NuGet/Maven caches, git-ignored `dist/` |
| **high** | stateful or expensive — review each | rustup toolchains, simulator devices, Xcode archives |

## What it detects

96 known cache locations, 60 of which apply on macOS and 61 on Windows: npm, yarn, pnpm, bun, pip, uv, poetry, cargo, go,
gradle, maven, NuGet, composer, CocoaPods, SwiftPM, deno, Homebrew, Playwright,
Puppeteer, Prisma, Xcode DerivedData and archives, CoreSimulator (including the
system-wide simulator dyld caches, with `--system`), Google Updater downloads,
VS Code and Electron app caches, and `Library/Caches/*`.

Some locations cannot be judged by their path, so each of these rules carries a
proof that runs when the path is found and again just before it is deleted.
The desktop app runs the same proofs, ported to Rust. It shows a finding only
when the scanned folder contains it (`claude-code-tmp` needs a scan that
covers `/tmp`), and it never deletes `adobe-orphaned`, because it cannot run as
root.

| rule | tier | claimed only when |
| --- | --- | --- |
| `vscode-obsolete-ext` | low | VS Code (or Insiders/Cursor) lists the folder in `extensions/.obsolete` and not in `extensions.json` — versions are never compared |
| `claude-code-tmp` | medium | a session folder in `/tmp/claude-<uid>/<project>/` that you own and nothing has written to for 7 days |
| `codex-logs` | low | a dated folder in `~/Library/Logs/com.openai.codex` that holds only `.log` files, none of them open in any app and none written to for 2 days |
| `hf-model-copy` | medium | a `models--`, `datasets--` or `spaces--` folder in a project in which every file matches the checksum in its name and nothing was added. Git tracks nothing in it, nothing in the project links into it, and no program has it open. macOS only |
| `python-packages-copy` | medium | a `pip install --target` folder in which every file matches the checksum pip recorded and nothing was added, with the same three checks. Never a `site-packages` or a virtual environment. macOS only |
| `worktree-node-modules` | medium | `node_modules` in `<repo>/.claude/worktrees/<name>`, a linked worktree with a `package.json` and a lockfile, where git tracks nothing inside it |
| `brag-work` | medium | `work/` inside `brag-output*/`, beside `brag-plan.md` and a finished `.mp4` (which is kept) |
| `adobe-orphaned` | medium | `--system`: an `Adobe <product> <version>` folder whose version is not in `/Applications`, when a sibling folder matching an installed version proves how that product names them |
| `codex-worktree` | high | a linked worktree in `~/.codex/worktrees` with a clean `git status` and every commit on a remote; removed with `git worktree remove` |

A matching checksum shows that a download was not changed. It does not show that you
can get it again: a package you built yourself passes too, and a model can be
withdrawn. So `hf-model-copy` and `python-packages-copy` are never chosen for you or
by the Planner, the review names what is in them and which project files use them, and
the app moves them to the Trash instead of deleting them. The checksums are read right
before the move. The command line lists them and removes neither.

Plus project build artifacts, each gated on a marker so a directory is never
claimed on its name alone:

| directory | claimed when |
| --- | --- |
| `target/` | `Cargo.toml` or `pom.xml` is a sibling |
| `node_modules/` | always (unambiguous) |
| `.venv/`, `venv/`, `env/` | contains `pyvenv.cfg` |
| `Pods/` · `vendor/` | `Podfile` · `composer.json` is a sibling |
| `.next/`, `.turbo/`, `.vite/`, `.svelte-kit/`, … | `package.json` is a sibling |
| `.gradle/` · `.dart_tool/` · `_build/` | `build.gradle*` · `pubspec.yaml` · `mix.exs` |
| `__pycache__/`, `.pytest_cache/`, `.tox/`, `.terraform/`, … | by name |
| `build/`, `dist/`, `out/`, `obj/` | **only if git already ignores them** |

## Safety

1. **Confined to `$HOME`** plus roots you pass explicitly, and your own
   `/tmp/claude-<uid>`. `--system` needs root.
2. **Hard-blocked components**, re-checked before every delete: `.git`, `.ssh`,
   `.gnupg`, `Keychains`, `Mobile Documents`, `*.photoslibrary`, and anything
   under OneDrive / Google Drive / Dropbox / iCloud / Nextcloud.
3. **Never follows symlinks or crosses filesystems.**
4. **Re-validated at delete time** — a path that changed since the scan is
   skipped, not deleted.
5. **Stateful data is not a rule at all**: VM disks, chat history (a guard also refuses
   the Claude, Codex and Gemini conversation folders for every rule), `Downloads`,
   and source directories are never offered.
6. **Every real cleanup gets a durable receipt before deletion starts** in
   `~/.cachereaper/receipt-<milliseconds>-<pid>-<counter>.jsonl`. It records each
   removed or skipped target, the scanner estimate, and a separate signed,
   best-effort system-wide free-space delta. Dry runs create no receipt. The
   desktop app also writes a line just before each removal starts, so one that
   was cut short still shows in History.
7. **High risk requires typing a phrase**, not just `y`.
8. **One thing at a time, and no quitting halfway** (desktop app). Scans, cleaning
   and moves never overlap. If you quit while files are being cleaned or moved, the
   app finishes first and then quits by itself. If nothing finishes for five
   minutes it quits anyway, and History marks what was cut short.

Where a vendor command is safer than `rm -rf` — Docker, Colima, rustup, simctl,
Time Machine snapshots — `cachereaper tools` prints the command instead. The same
goes for what no rule may touch: simulator runtimes in SIP-protected
`/System/Library/AssetsV2` (only `xcrun simctl runtime delete` removes them; the
runtimes on your Mac are listed with their sizes), and OneDrive's Lists cache and
finished logs, which sit behind the cloud-sync guard.

Cleanup History is local, has no telemetry or network submission, and is kept
until explicitly cleared. Receipts are an audit trail, not undo; deletion is
still permanent. Older `reap-*.jsonl` logs remain readable as legacy receipts,
and interrupted/truncated sessions are marked incomplete.

## Build and test

The rule table lives in `cachereaper.py` and nowhere else; `dump-rules`
generates the copy the Rust core embeds, and CI fails if it drifts. The guards
exist in both languages, held honest by shared vectors both suites assert
against.

```bash
./gui/dev.sh ~/Programming                        # the app in a browser, no desktop build
./gui/dev.sh --demo                               # the same with made-up files
./gui/release.sh                                  # universal .app + .dmg, ad-hoc signed

python3 -m unittest discover -s tests             # CLI
cargo test --manifest-path gui/core/Cargo.toml    # scanner, guards, deletion
for t in gui/tests/*.mjs; do node "$t"; done      # frontend
```

[RELEASING.md](RELEASING.md) covers signing, notarization and publishing.

New rules are the most useful contribution. A rule needs an id, a tier, a label,
and an honest `regen` string. If the name is ambiguous, gate it behind a marker
or `need_gitignored=True` rather than claiming it outright.

## License

MIT
