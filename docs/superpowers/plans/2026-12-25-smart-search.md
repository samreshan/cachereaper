# Smart Search Implementation Plan

> **For agentic workers:** execute with superpowers:executing-plans. The user said
> "Build it" on 2026-12-25; built natively in one session, reviewed at the end.

**Goal:** Label every big unknown folder with reasons, and clean proven downloads to the Trash.

**Architecture:** Two new proven rules, defined in `cachereaper.py` and ported in a new
`gui/core/src/downloads.rs`. `gui/core/src/folders.rs` turns a scan into labelled rows and
cannot delete. The app injects its Trash call into the existing purge.

**Tech Stack:** Python 3.9+ stdlib, Rust core (adds `sha1 0.10`), Tauri 2, plain JS.

**Spec:** `docs/superpowers/specs/2026-12-25-smart-search-design.md`

## Global Constraints
- Reason strings are byte-identical in Python and Rust.
- No network. No real file deleted: fixtures only. No commit, push or release.
- Both rules: tier medium, `os: "macos"`, `trash: true`.
- Regenerate `gui/rules.generated.json` with `python3 cachereaper.py dump-rules`.

## Review Focus
- A file saved into the folder after the scan: refused at clean time.
- Trash unavailable (external or network disk): nothing removed, reason shown.
- Two model folders cleaned together: each shows its own contents and mentions.
- A project with a huge tree: link search hits its limit and refuses, scan stays quick.
- Names with spaces, commas, quotes and non-English letters in `RECORD`.

## Task 1: Python proofs — `cachereaper.py`, `tests/test_cachereaper.py`
Produces: `hf_layout(path)`, `hf_contents(path)`, `packages_layout(path)`,
`packages_contents(path)` -> reason or `""`; `class Around` with `open_under(path)`,
`links_into(path)`; `why_not_free(path, around)`; `download_rule(name, siblings)`;
`ProvenRule.trash`, `ProvenRule.verify`.
- [ ] Tests for every refusal and pass in the spec's list, seen failing
- [ ] Implement; the project walk offers a folder on layout + surroundings
- [ ] `validate_for_delete` refuses a `trash` rule: "clean it in the Mac app, which moves it to the Trash"
- [ ] Chat history: `path_is_protected` refuses inside the three locations ("chat history");
      `validate_for_delete` refuses a folder holding one ("holds chat history"). Shared vectors.

## Task 2: Rust proofs and Trash — `downloads.rs`, `proven.rs`, `rules.rs`, `guard.rs`, `purge.rs`, `history.rs`, `plan.rs`, `payload.rs`, `main.rs`
Produces: `downloads::Around`; `downloads::offered(rule_id, path, &mut Around) -> String`;
`downloads::prove(rule_id, path) -> String` (layout, checksums, surroundings, open files last);
`downloads::contents(rule_id, path) -> Vec<String>`; `purge_reporting(.., trash: &Mover, ..)`;
`PurgeResult.trashed: u64`; `ReceiptItem.contents`, `ReceiptItem.trashed_to`.
- [ ] Port the tests, seen failing, then implement
- [ ] A failed move removes nothing; no receipt line, no move; no Planner policy picks either rule

## Task 3: Labels — `folders.rs`, `cachereaper explain`
Produces: `folders::big_folders(&Tree, &[Finding], &Path) -> Vec<BigFolder>` with
`path, label, size, modified, reasons, parts`. Labels: `irreplaceable`, `in-use`, `made-here`,
`not-sure`, `maybe-downloadable`, `rebuildable`, `downloadable`.
- [ ] Row walk pinned by the `tmp` example; care order; chat history rows; at most 3 reasons
- [ ] A folder inside a repository is not opened up just for holding another repository
- [ ] `explain <folder>` prints parts, labels and reasons, and runs checksums on downloads

## Task 4: App page — `gui/dist/views/folders.js`, clean sheet, names, nav, demo data
- [ ] Big Folders under Files; parts open in place; Clean only on downloads; Show in Finder on all
- [ ] The clean sheet lists contents and mentions per folder and says Trash, not "for good"
- [ ] The receipt says how much is waiting in the Trash

## Task 5: Verify
- [ ] All suites, clippy, fmt, generated rules in sync; review by fresh agents; real read-only
      scan of this Mac; look at the page in the running app; README
