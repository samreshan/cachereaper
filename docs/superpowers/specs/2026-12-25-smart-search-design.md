# Smart search: explain big unknown folders, clean the ones that prove themselves

Status: draft, waiting for approval. Nothing here is built.

## Why
The rules only know folders by name. A folder called `tmp` can hold 13 GB and get
no answer. Smart search looks at what is inside, says what it is and why, and lets
you clean the parts that are proven copies of a download.

The user chose "Allow cleaning" over "Advice only" on 2026-12-25.

## What the test case showed
Read-only checks of `~/Programming/TTS_Biz/tmp` (13 GB):

| Part | Size | Finding |
|---|---|---|
| Two Hugging Face model folders in `pocket/hf/hub` | 556 MB | all 17 files match the checksum in their name |
| Four `pip install --target` folders | 1.06 GB | every installed file matches the package's own `RECORD` |
| One virtual environment, `pyrun` | 260 MB | same, but left out of version 1 (see Part 1) |
| Everything else: `.pt`, `.onnx`, `.npz`, audio, scripts | about 11 GB | made here or of unknown origin; no proof |

So about 1.9 GB is provable, and version 1 offers about 1.6 GB of it. Project notes and scripts mention every provable
part except `pyrun`, mostly as `PYTHONPATH` or `HF_HUB_CACHE`. They use the
folder; they do not make it irreplaceable.

## Goals
- Every big unknown folder gets one label and the reasons for it.
- Cleaning is offered only where the folder proves it is an unmodified download.
- Anything unclear is "Keep".

## Non-goals and anti-goals
- No online check. Only `update` reaches the network in the command-line tool.
- No cleaning on weak clues: a link in notes, a name, age or size.
- No cleaning of a folder because most of it is a download.
- No AI model decides a label.
- Chat history (`~/.claude/projects`, `~/.codex/sessions`,
  `~/.gemini/*/conversations`) is always "Irreplaceable" and never cleanable.

## Approaches
1. **New proven rules plus read-only labels (this design).** The provable folders
   become ordinary proven rules, so they get the existing re-check before delete,
   receipts, reference folders and Python/Rust parity, but go to the Trash. The labels are separate and
   can only offer Show in Finder. Trade-off: it cleans less than a guesser would.
2. **A score that unlocks cleaning above a threshold.** Covers more folders, but a
   wrong score deletes real work. Rejected.
3. **Advice only.** Safest, but the user chose cleaning.

## Part 1: two cleanable rules
**`hf-model-copy`: a Hugging Face download outside the default cache.**
Target: one `models--*`, `datasets--*` or `spaces--*` folder. Proven when:
- every entry in `blobs` is a regular file whose name equals its content hash: SHA-256
  for 64 characters, git blob SHA-1 for 40. Anything else, including `.incomplete` or
  a link to a shared store, refuses the folder;
- it has at least one snapshot, and every snapshot entry is a link into its `blobs`;
- `refs` files hold exactly one 40-character commit, `.no_exist` files are empty,
  `trees` holds only `<commit>.json` listings;
- there is nothing else except `.DS_Store`.

**`python-packages-copy`: a `pip install --target` folder.** Proven when:
- every `.dist-info` directly inside has a `RECORD`, an `INSTALLER` of `pip` or `uv`,
  and no `direct_url.json`. Nested ones, such as `setuptools/_vendor`, are ordinary
  files covered by the outer `RECORD` and never targets themselves;
- every listed file is present and matches its SHA-256. Only `RECORD` itself and
  `.pyc` files may lack a hash, and such a `.pyc` may be missing. pip lists commands
  as `../../bin/<name>`; that is read as `bin/<name>`. Any other outside path refuses;
- every other file is `.lock`, `.DS_Store`, or a `.pyc` whose source is a listed file.

It never claims a path with `site-packages`, `dist-packages` or `_vendor` in it, or
anything inside a virtual or conda environment. Those are live installs: the Python
3.14 user folder on this Mac passes every content check.

**Virtual environments are left out of version 1.** People put keys in `bin/activate`,
and no record covers that file. They get the label "Can be rebuilt". The existing
`venv` rule is unchanged.

**Both also refuse when:**
- git tracks anything inside;
- a link elsewhere in the same project points into it, or that search hit its limit;
- a file cannot be read;
- another program has a file inside open, or that cannot be checked. This runs last.

**Cleaning means Trash, not permanent delete.** The checksums prove files are
unmodified since they were installed. They cannot prove a stranger can download them
again: a package you built yourself passes, a model can be withdrawn, and a file can
be saved into the folder while it is being checked. Trash makes all of these
undoable. Space is freed when you empty the Trash, and the app says so.
- Only the Mac app cleans these two, because it already has a Trash call. If Trash
  fails, nothing is removed; there is no permanent fallback.
- The command line lists them and says to clean them in the app. On Windows they are
  never offered, because the open-file check is not available there.

**When each check runs.** A scan runs everything except the checksums and says "Looks
like an unmodified download. Checked fully before cleaning." Any failure removes the
Clean button. Right before cleaning, all of it runs again, plus the checksums (about
10 seconds for 1.9 GB on this Mac).

**Never chosen for you.** Both are medium risk, never preselected, and left out of
every Planner plan with the reason "choose this one yourself".

**The confirm dialog** names the packages or model, and says to check that none is
your own or no longer available. If project files mention the folder it adds "8 files
in this project use it, such as `training/POCKET.md`. They stop working until you
download it again." A mention warns; it does not block.

**Getting it back.** Put Back from the Trash. The receipt also records, before the
move, every model commit with its file names and hashes, or the `name==version` list
with "package index unknown". If that cannot be saved, nothing is moved.

## Part 2: labels for everything else
For folders of 500 MB or more that no rule explains. First match wins:

| Label | When | Offers |
|---|---|---|
| Irreplaceable | chat history, or the part holds files git tracks | Show in Finder |
| In use | a file inside is open, or a link from the project points in | Show in Finder |
| Can be downloaded again | matches a Part 1 rule | Clean |
| Probably made here | model checkpoints, datasets, media or documents with no proof of origin | Show in Finder |
| Can be rebuilt | a virtual environment, or build output beside its project file, not covered by a rule | Show in Finder |
| Maybe downloadable | project notes hold a link whose file name matches | Show in Finder |
| Not sure, keep | everything else | Show in Finder |

**What is a row.** Start at the scan root and walk down while a folder is a git root,
contains one, or has a child of 500 MB or more holding most of its unexplained data. The
row is the folder where that stops, if it still holds 500 MB. Its parts are its direct children
plus any provable folders inside. A folder and its ancestor are never both rows. The
search covers the same places as the project walk, plus the three chat-history
folders as fixed rows. In `TTS_Biz`, no child of `tmp` holds most
of it, so `tmp` is the row and `rasa`, `pocket`, `asha3` and `phase1` are its parts;
a part opens to show its own parts. A test pins this example.

**A parent's label** is the most careful among its parts, in this order: Irreplaceable,
In use, Probably made here, Not sure, Maybe downloadable, Can be rebuilt, Can be
downloaded again. A parent is never cleanable itself. So `tmp/pocket` says "Probably
made here" and lists the 445 MB model copy inside it.

**Chat history guard.** The shared delete guard refuses the three chat-history
locations, anything in them, and any folder containing one, for every rule. This also
stops the existing `antigravity-backup` rule when that backup holds conversations.

Each row shows size, last change and at most three reasons. A check that did not
finish is shown as "not checked", never as a clean result.

## Where it appears
- **App:** a "Big Folders" page under Files, after a full scan. Provable parts also
  appear in Developer Junk through the normal cleaning flow.
- **Command line:** `scan` lists the two rules; `clean` does not remove them. A new read-only
  `cachereaper explain <folder>` prints the labels and reasons.

## Constraints
- Python defines the rules; Rust ports the proofs with the same reason strings;
  `gui/rules.generated.json` is regenerated.
- The search for mentions and links stays inside the nearest git repository, or the
  folder's parent when there is none. A mention from another project is missed.
- A running script that has already read its Python files and closed them does not
  count as open. Loaded libraries do.
- Tests use made-up folders only. No real file is deleted during development.

## Tests that must exist
- Each of these refuses, in Python and in Rust: one changed byte, one extra file
  (also in `refs` and `.no_exist`), a partial download, a missing `RECORD` or
  `INSTALLER`, a `direct_url.json`, a path leading outside, a `site-packages` folder,
  anything under a virtual environment, a tracked file, an open file, an incoming link.
- Each of these passes: a pip layout with commands, a uv layout, setuptools with its
  `_vendor`, cleared `.pyc` files, a model folder with `trees`.
- A file changed after the scan refuses. A failed Trash move removes nothing.
- No Planner policy picks either rule.
- A folder holding a provable part and a checkpoint is never cleanable as a whole.
- Chat history is never cleanable, whatever is inside it.
- No receipt entry, no move to Trash.

## Left to the builder
Search limits, file-type lists, the exact receipt field, page layout within the
existing components, and how the scan finds candidates without slowing down.
