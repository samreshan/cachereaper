//! Deletion, behind the same guards the CLI uses.
//!
//! Every target is re-validated immediately before removal, so a selection that
//! went stale between the scan and the click is skipped rather than deleted.
//! Each attempt is appended to a uniquely named durable receipt under
//! `~/.cachereaper`, using the same schema as the CLI plus a line before each
//! removal starts.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::guard::{
    home, matching_reference_root, validate_for_delete_in, validate_location_in, Target,
};
use crate::history::{
    free_space, now_millis, signed_free_space_change, ReceiptHeader, ReceiptItem, ReceiptStarted,
    ReceiptSummary, RECEIPT_SCHEMA,
};
use crate::proven::Locations;

#[derive(Debug, Default, serde::Serialize)]
pub struct PurgeResult {
    pub freed: u64,
    /// bytes moved to the Trash, which are not free until it is emptied
    pub trashed: u64,
    pub removed: usize,
    /// human-readable "path: why" lines for anything refused or failed
    pub skipped: Vec<String>,
    pub receipt_id: Option<String>,
    pub audit_error: Option<String>,
}

/// Deletion is confined to $HOME plus any roots explicitly scanned, except the
/// disk home is on. Scanning that is how you look at the whole disk, not a
/// request to clean all of it.
pub fn allowed_roots(extra: &[PathBuf]) -> Vec<PathBuf> {
    let home = home();
    let whole_disk = |root: &Path| {
        (root.parent().is_none() && home.starts_with(root))
            // the same disk under its other name; see `scan::DATA_VOLUME`
            || Path::new("/System/Volumes/Data").starts_with(root)
    };
    let mut roots = vec![home.clone()];
    for root in extra {
        if !whole_disk(root) && root.components().count() >= 2 {
            roots.push(root.clone());
        }
    }
    roots
}

/// Why `target` may not be touched where it is, or `""`. A reference root always
/// wins; after that `validate` says how much of the guard to run.
fn refusal(
    target: &Target,
    reference_roots: &[PathBuf],
    validate: impl FnOnce() -> String,
) -> String {
    matching_reference_root(&target.path, reference_roots)
        .map(|root| format!("reference root is immutable: {}", root.display()))
        .unwrap_or_else(validate)
}

/// Whether `purge` would accept a target the scan just found: the same reference
/// roots, allowed roots and guard. Only a proven rule's proof is not run again.
/// This decides what the app offers; `purge` still decides what it removes.
pub fn can_clean(target: &Target, allowed: &[PathBuf], reference_roots: &[PathBuf]) -> bool {
    refusal(target, reference_roots, || {
        validate_location_in(target, allowed, &Locations::system())
    })
    .is_empty()
}

static RECEIPT_COUNTER: AtomicU64 = AtomicU64::new(0);

fn log_path(dir: &Path) -> std::io::Result<(String, PathBuf)> {
    std::fs::create_dir_all(dir)?;
    let stamp = now_millis();
    let counter = RECEIPT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let id = format!("{stamp}-{}-{counter}", std::process::id());
    Ok((id.clone(), dir.join(format!("receipt-{id}.jsonl"))))
}

fn write_line<T: serde::Serialize>(file: &mut std::fs::File, value: &T) -> std::io::Result<()> {
    serde_json::to_writer(&mut *file, value)
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))?;
    file.write_all(b"\n")?;
    file.flush()
}

/// Moves a path to the system Trash and says where it went. The app supplies it;
/// without one, a rule that only allows the Trash removes nothing.
pub type Mover<'a> = &'a dyn Fn(&Path) -> Result<PathBuf, String>;

fn no_trash(_: &Path) -> Result<PathBuf, String> {
    Err("there is no Trash to move it to".to_string())
}

pub fn purge(
    targets: &[Target],
    allowed: &[PathBuf],
    reference_roots: &[PathBuf],
    dry_run: bool,
) -> PurgeResult {
    purge_reporting(targets, allowed, reference_roots, dry_run, &no_trash, || {})
}

/// `purge`, calling `finished` whenever one target is done, removed or not, and
/// another follows. That is how a caller tells a long cleaning from a stalled one.
pub fn purge_reporting(
    targets: &[Target],
    allowed: &[PathBuf],
    reference_roots: &[PathBuf],
    dry_run: bool,
    trash: Mover<'_>,
    finished: impl Fn(),
) -> PurgeResult {
    purge_in(
        targets,
        allowed,
        reference_roots,
        dry_run,
        &home().join(".cachereaper"),
        &Locations::system(),
        trash,
        &finished,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn purge_in(
    targets: &[Target],
    allowed: &[PathBuf],
    reference_roots: &[PathBuf],
    dry_run: bool,
    audit_dir: &Path,
    at: &Locations,
    trash: Mover<'_>,
    finished: &dyn Fn(),
) -> PurgeResult {
    let mut result = PurgeResult::default();
    let mut receipt_skipped = 0usize;

    let root = targets
        .first()
        .and_then(|target| {
            allowed
                .iter()
                .filter(|root| target.path.starts_with(root))
                .max_by_key(|root| root.components().count())
        })
        .cloned()
        .unwrap_or_else(home);
    let free_before = free_space(&root);

    let mut log = if dry_run {
        None
    } else {
        match log_path(audit_dir).and_then(|(id, path)| {
            let mut file = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)?;
            let header = ReceiptHeader {
                schema: RECEIPT_SCHEMA,
                kind: "header".to_string(),
                receipt_id: id.clone(),
                started_at: now_millis(),
                root: root.to_string_lossy().into_owned(),
                estimated_bytes: targets.iter().map(|target| target.size).sum(),
                free_before,
                started: None,
            };
            write_line(&mut file, &header)?;
            file.sync_all()?;
            Ok((header, file))
        }) {
            Ok((header, file)) => {
                result.receipt_id = Some(header.receipt_id.clone());
                Some((header, file))
            }
            Err(err) => {
                // The audit trail is part of the deletion contract. Quietly
                // continuing here makes the GUI less accountable than the CLI
                // and leaves no record of what disappeared.
                result.skipped.push(format!(
                    "deletion aborted: could not open the audit log: {err}"
                ));
                result.audit_error = Some(err.to_string());
                return result;
            }
        }
    };

    for (index, target) in targets.iter().enumerate() {
        if index > 0 {
            finished();
        }
        let why = refusal(target, reference_roots, || {
            validate_for_delete_in(target, allowed, at)
        });
        if !why.is_empty() {
            receipt_skipped += 1;
            if why != "already gone" {
                result
                    .skipped
                    .push(format!("{}: {}", target.path.display(), why));
            }
            if let Some((_, file)) = log.as_mut() {
                let item = receipt_item(target, "skipped", &why);
                if let Err(error) = write_line(file, &item) {
                    result.audit_error = Some(error.to_string());
                    result.skipped.push(format!("audit append failed: {error}"));
                    break;
                }
            }
            continue;
        }
        let to_trash = crate::proven::rule(&target.rule_id).is_some_and(|rule| rule.trash);
        if dry_run {
            *(if to_trash {
                &mut result.trashed
            } else {
                &mut result.freed
            }) += target.size;
            result.removed += 1;
            continue;
        }

        let contents = if to_trash {
            crate::downloads::contents(&target.rule_id, &target.path)
        } else {
            Vec::new()
        };

        // Written before anything is touched, so that if the process ends during
        // the removal the receipt still names what was being removed. A quit or a
        // crash cannot lose a finished write. A power cut can: only the header
        // and the end of the receipt are synced, because syncing every line would
        // slow a cleaning of thousands of small folders badly.
        if let Some((header, file)) = log.as_mut() {
            header.started = Some(ReceiptStarted {
                contents: contents.clone(),
                ..ReceiptStarted::new(target)
            });
            let mut written = write_line(file, header);
            // What was in a folder is the one thing here worth a sync: it is how
            // to get it back once the Trash is emptied.
            if to_trash && written.is_ok() {
                written = file.sync_all();
            }
            if let Err(error) = written {
                result.audit_error = Some(error.to_string());
                result.skipped.push(format!(
                    "audit append failed before deletion; stopped: {error}"
                ));
                break;
            }
        }

        // a Codex worktree goes through `git worktree remove`, which also drops
        // the main repo's record of it; everything else is a plain delete
        let mut trashed_to = String::new();
        let outcome = if to_trash {
            if contents.is_empty() {
                Err("could not record what is in it".to_string())
            } else {
                trash(&target.path).map(|place| trashed_to = place.to_string_lossy().into_owned())
            }
        } else {
            crate::proven::remove(&target.rule_id, &target.path).unwrap_or_else(|| {
                if target.path.is_dir() {
                    std::fs::remove_dir_all(&target.path)
                } else {
                    std::fs::remove_file(&target.path)
                }
                .map_err(|err| err.to_string())
            })
        };
        match outcome {
            Err(err) => {
                receipt_skipped += 1;
                result
                    .skipped
                    .push(format!("{}: {err}", target.path.display()));
                if let Some((_, file)) = log.as_mut() {
                    let item = receipt_item(target, "skipped", &err);
                    if let Err(error) = write_line(file, &item) {
                        result.audit_error = Some(error.to_string());
                        result.skipped.push(format!("audit append failed: {error}"));
                        break;
                    }
                }
                continue;
            }
            Ok(()) => {
                *(if to_trash {
                    &mut result.trashed
                } else {
                    &mut result.freed
                }) += target.size;
                result.removed += 1;
            }
        }

        if let Some((_, file)) = log.as_mut() {
            let item = ReceiptItem {
                reason: if to_trash { "Moved to the Trash" } else { "" }.to_string(),
                trashed_to,
                contents,
                ..receipt_item(target, "removed", "")
            };
            if let Err(error) = write_line(file, &item) {
                result.audit_error = Some(error.to_string());
                result.skipped.push(format!(
                    "audit append failed after deletion; stopped: {error}"
                ));
                break;
            }
        }
    }

    if let Some((_, file)) = log.as_mut() {
        let free_after = free_space(&root);
        let summary = ReceiptSummary {
            schema: RECEIPT_SCHEMA,
            kind: "summary".to_string(),
            finished_at: now_millis(),
            removed_count: result.removed,
            skipped_count: receipt_skipped,
            estimated_removed_bytes: result.freed + result.trashed,
            free_after,
            signed_free_space_change: signed_free_space_change(free_before, free_after),
            complete: result.audit_error.is_none(),
        };
        if let Err(error) = write_line(file, &summary).and_then(|_| file.sync_all()) {
            result.audit_error = Some(error.to_string());
            result
                .skipped
                .push(format!("could not finish receipt: {error}"));
        }
    }

    result
}

fn receipt_item(target: &Target, status: &str, reason: &str) -> ReceiptItem {
    ReceiptItem {
        schema: RECEIPT_SCHEMA,
        kind: "item".to_string(),
        path: target.path.to_string_lossy().into_owned(),
        rule: target.rule_id.clone(),
        tier: target.tier.clone(),
        label: target.label.clone(),
        regen: target.regen.clone(),
        estimated_bytes: target.size,
        status: status.to_string(),
        reason: reason.to_string(),
        trashed_to: String::new(),
        contents: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn purge_to(
        targets: &[Target],
        allowed: &[PathBuf],
        reference_roots: &[PathBuf],
        dry_run: bool,
        audit_dir: &Path,
    ) -> PurgeResult {
        let at = Locations::system();
        purge_in(
            targets,
            allowed,
            reference_roots,
            dry_run,
            audit_dir,
            &at,
            &no_trash,
            &|| {},
        )
    }

    fn fixture() -> PathBuf {
        // The clock alone gives two tests that start together the same folder.
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "cachereaper-purge-{}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(dir.join("proj/node_modules/pkg")).unwrap();
        std::fs::create_dir_all(dir.join("proj/src")).unwrap();
        std::fs::write(dir.join("proj/node_modules/pkg/blob"), vec![0u8; 4096]).unwrap();
        std::fs::write(dir.join("proj/src/main.rs"), b"fn main() {}").unwrap();
        dir
    }

    fn target(path: PathBuf, name: &str) -> Target {
        Target {
            path,
            rule_id: "node-modules".into(),
            tier: "medium".into(),
            expect_name: name.into(),
            size: 4096,
            label: "Installed packages".into(),
            regen: "npm install".into(),
        }
    }

    #[test]
    fn removes_the_target_and_leaves_source_alone() {
        let root = fixture();
        let t = target(root.join("proj/node_modules"), "node_modules");
        let result = purge_to(
            &[t],
            std::slice::from_ref(&root),
            &[],
            false,
            &root.join(".audit"),
        );

        assert_eq!(result.removed, 1);
        assert!(result.skipped.is_empty(), "{:?}", result.skipped);
        assert!(!root.join("proj/node_modules").exists());
        assert!(
            root.join("proj/src/main.rs").exists(),
            "source must survive"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn dry_run_removes_nothing() {
        let root = fixture();
        let t = target(root.join("proj/node_modules"), "node_modules");
        let result = purge_to(
            &[t],
            std::slice::from_ref(&root),
            &[],
            true,
            &root.join(".audit"),
        );

        assert_eq!(result.removed, 1);
        assert!(
            root.join("proj/node_modules").exists(),
            "dry run deleted a path"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn receipt_failure_aborts_before_deletion() {
        let root = fixture();
        let victim = root.join("proj/node_modules");
        let t = target(victim.clone(), "node_modules");
        let impossible = root.join("audit-is-a-file");
        std::fs::write(&impossible, b"not a directory").unwrap();
        let result = purge_to(&[t], std::slice::from_ref(&root), &[], false, &impossible);

        assert_eq!(result.removed, 0);
        assert!(result.audit_error.is_some());
        assert!(victim.exists(), "deletion began without a durable header");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn refuses_a_target_outside_the_allowed_roots() {
        let root = fixture();
        let t = target(root.join("proj/node_modules"), "node_modules");
        let result = purge_to(&[t], &[home()], &[], false, &root.join(".audit"));

        assert_eq!(result.removed, 0);
        assert_eq!(result.skipped.len(), 1);
        assert!(result.skipped[0].contains("outside allowed roots"));
        assert!(root.join("proj/node_modules").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn refuses_when_the_name_changed_since_the_scan() {
        let root = fixture();
        // the selection said node_modules; the path now points at source
        let t = target(root.join("proj/src"), "node_modules");
        let result = purge_to(
            &[t],
            std::slice::from_ref(&root),
            &[],
            false,
            &root.join(".audit"),
        );

        assert_eq!(result.removed, 0);
        assert!(result.skipped[0].contains("name changed since scan"));
        assert!(root.join("proj/src/main.rs").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn refuses_protected_paths_even_when_asked_directly() {
        let root = fixture();
        std::fs::create_dir_all(root.join("proj/.git/objects")).unwrap();
        let t = Target {
            path: root.join("proj/.git"),
            rule_id: "none".into(),
            tier: "high".into(),
            expect_name: ".git".into(),
            size: 0,
            label: String::new(),
            regen: String::new(),
        };
        let result = purge_to(
            &[t],
            std::slice::from_ref(&root),
            &[],
            false,
            &root.join(".audit"),
        );

        assert_eq!(result.removed, 0);
        assert!(result.skipped[0].contains("protected component"));
        assert!(root.join("proj/.git/objects").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn refuses_cache_targets_inside_reference_roots() {
        let root = fixture();
        let victim = root.join("proj/node_modules");
        let t = target(victim.clone(), "node_modules");
        let references = vec![root.join("proj")];
        let result = purge_to(
            &[t],
            std::slice::from_ref(&root),
            &references,
            false,
            &root.join(".audit"),
        );

        assert_eq!(result.removed, 0);
        assert!(result.skipped[0].contains("reference root is immutable"));
        assert!(victim.exists());
        std::fs::remove_dir_all(&root).ok();
    }

    /// A whole-disk scan is for looking. Having scanned "/" must leave exactly
    /// the delete roots there were before it.
    #[cfg(unix)]
    #[test]
    fn scanning_the_whole_disk_never_widens_deletion_beyond_home() {
        let before = allowed_roots(&[]);
        assert_eq!(before, vec![home()]);
        for whole_disk in ["/", "/System", "/System/Volumes/Data"] {
            assert_eq!(allowed_roots(&[PathBuf::from(whole_disk)]), before);
        }

        // a perfectly ordinary cache folder that is not under home
        let root = fixture();
        let victim = root.join("proj/node_modules");
        let t = target(victim.clone(), "node_modules");
        let allowed = allowed_roots(&[PathBuf::from("/")]);
        assert!(!victim.starts_with(home()), "fixture must be outside home");

        assert!(!can_clean(&t, &allowed, &[]), "offered as cleanable");
        let result = purge_to(&[t], &allowed, &[], false, &root.join(".audit"));
        assert_eq!(result.removed, 0);
        assert!(result.skipped[0].contains("outside allowed roots"));
        assert!(victim.exists());

        // home itself stays cleanable from a "/" scan, so the refusal above is
        // about where the target is and not about the scan
        assert!(allowed.contains(&home()));
        std::fs::remove_dir_all(&root).ok();
    }

    #[cfg(windows)]
    #[test]
    fn scanning_the_home_drive_never_widens_deletion_beyond_home() {
        let drive: PathBuf = home().components().take(2).collect();
        assert_eq!(allowed_roots(&[drive]), vec![home()]);
        let external = PathBuf::from("Q:\\");
        assert!(allowed_roots(&[external.clone()]).contains(&external));
    }

    /// What the list offers and what `purge` accepts are one decision.
    #[test]
    fn can_clean_agrees_with_purge() {
        let root = fixture();
        std::fs::create_dir_all(root.join("proj/.git/target")).unwrap();
        let good = target(root.join("proj/node_modules"), "node_modules");
        let mut system = target(root.join("proj/src"), "src");
        system.rule_id = "adobe-orphaned".into();
        let cases = [
            (good.clone(), vec![], true),
            (good, vec![root.join("proj")], false),
            (
                target(root.join("proj/.git/target"), "target"),
                vec![],
                false,
            ),
            (target(root.join("proj/src"), "node_modules"), vec![], false),
            (target(root.join("proj/missing"), "missing"), vec![], false),
            (system, vec![], false),
        ];
        let allowed = std::slice::from_ref(&root);
        for (t, references, expected) in cases {
            assert_eq!(can_clean(&t, allowed, &references), expected, "{t:?}");
            let dry = purge_to(std::slice::from_ref(&t), allowed, &references, true, &root);
            assert_eq!(dry.removed == 1, expected, "{t:?}: {:?}", dry.skipped);
        }
        std::fs::remove_dir_all(&root).ok();
    }

    fn receipt_lines(audit: &Path) -> Vec<serde_json::Value> {
        let receipt = std::fs::read_dir(audit).unwrap().next().unwrap().unwrap();
        std::fs::read_to_string(receipt.path())
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    }

    #[test]
    fn each_removal_is_recorded_before_it_starts() {
        let root = fixture();
        let audit = root.join(".audit");
        let targets = [
            target(root.join("proj/src"), "node_modules"), // refused, never started
            target(root.join("proj/node_modules"), "node_modules"),
        ];
        let finished = std::cell::Cell::new(0);
        let result = purge_in(
            &targets,
            std::slice::from_ref(&root),
            &[],
            false,
            &audit,
            &Locations::system(),
            &no_trash,
            &|| finished.set(finished.get() + 1),
        );
        assert_eq!(result.removed, 1);
        assert_eq!(finished.get(), 1, "one item ended before the last one");

        let lines = receipt_lines(&audit);
        let kinds: Vec<_> = lines
            .iter()
            .map(|line| line["kind"].as_str().unwrap())
            .collect();
        // Only kinds that versions before 3.0 know, and nothing else changed in them.
        assert_eq!(kinds, ["header", "item", "header", "item", "summary"]);
        assert_eq!(lines[2]["started"]["target"], lines[3]["path"]);
        let mut repeated = lines[2].clone();
        repeated.as_object_mut().unwrap().remove("started");
        assert_eq!(repeated, lines[0]);

        let receipts = crate::history::read_history_from(&audit).unwrap();
        assert!(receipts[0].complete);
        assert!(receipts[0].parse_warning.is_none());
        assert_eq!(receipts[0].items.len(), 2, "a finished item is listed once");
        std::fs::remove_dir_all(&root).ok();
    }

    /// The real case: another process ends while it is deleting. It runs
    /// this same test binary with only `victim_that_ends`, stopped from inside
    /// `finished`, then its receipt is read here.
    #[test]
    fn an_ended_cleaning_keeps_what_it_had_finished() {
        let root = fixture();
        std::fs::create_dir_all(root.join("other/node_modules")).unwrap();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "purge::tests::victim_that_ends", "--ignored"])
            .env("CACHEREAPER_TEST_VICTIM", &root)
            .status()
            .unwrap();
        assert!(!status.success());

        let receipts = crate::history::read_history_from(&root.join(".audit")).unwrap();
        assert!(!receipts[0].complete);
        assert_eq!(receipts[0].items.len(), 1);
        assert_eq!(receipts[0].items[0].status, "removed");
        assert!(root.join("other/node_modules").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    #[ignore = "run by an_ended_cleaning_keeps_what_it_had_finished"]
    fn victim_that_ends() {
        let Some(root) = std::env::var_os("CACHEREAPER_TEST_VICTIM").map(PathBuf::from) else {
            return;
        };
        let targets = [
            target(root.join("proj/node_modules"), "node_modules"),
            target(root.join("other/node_modules"), "node_modules"),
        ];
        purge_in(
            &targets,
            std::slice::from_ref(&root),
            &[],
            false,
            &root.join(".audit"),
            &Locations::system(),
            &no_trash,
            &|| std::process::exit(9), // no unwinding, no destructors
        );
    }

    /// Runs one package folder through the whole purge with a made-up Trash.
    #[cfg(target_os = "macos")]
    fn trash_packages(
        project: &crate::downloads::tests::Project,
        trash: Mover<'_>,
    ) -> (PurgeResult, String) {
        let lib = project.path("tmp/lib");
        let audit = project.path(".audit");
        let mut target = target(lib, "lib");
        target.rule_id = crate::downloads::PACKAGES.into();
        target.size = 7;
        let result = purge_in(
            &[target],
            std::slice::from_ref(&project.0),
            &[],
            false,
            &audit,
            &Locations::system(),
            trash,
            &|| {},
        );
        let id = result.receipt_id.clone().unwrap();
        let receipt = std::fs::read_to_string(audit.join(format!("receipt-{id}.jsonl"))).unwrap();
        (result, receipt)
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_download_moves_to_the_trash_and_the_receipt_says_what_it_was() {
        use crate::downloads::tests::{install, Project};
        let project = Project::new();
        install(&project.path("tmp/lib"), "pkg", false);
        let bin = project.path("bin-of-the-test");
        let (result, receipt) = trash_packages(&project, &|path| {
            std::fs::rename(path, &bin).map_err(|error| error.to_string())?;
            Ok(bin.clone())
        });
        assert_eq!(result.skipped, Vec::<String>::new());
        assert_eq!((result.removed, result.trashed, result.freed), (1, 7, 0));
        assert!(bin.join("pkg/__init__.py").is_file(), "moved, not deleted");
        let item = receipt
            .lines()
            .find(|line| line.contains("\"item\""))
            .unwrap();
        assert!(
            item.contains("pkg==1.0") && item.contains("bin-of-the-test"),
            "{item}"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_trash_that_fails_leaves_everything_in_place() {
        use crate::downloads::tests::{install, Project};
        let project = Project::new();
        install(&project.path("tmp/lib"), "pkg", false);
        let (result, _) = trash_packages(&project, &no_trash);
        assert_eq!((result.removed, result.trashed, result.freed), (0, 0, 0));
        assert!(
            result.skipped[0].contains("there is no Trash"),
            "{:?}",
            result.skipped
        );
        assert!(project.path("tmp/lib/pkg/__init__.py").is_file());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_file_saved_after_the_scan_stops_the_move() {
        use crate::downloads::tests::{install, put, Project};
        let project = Project::new();
        install(&project.path("tmp/lib"), "pkg", false);
        put(project.path("tmp/lib/pkg/__init__.py"), b"my own edit");
        let (result, _) = trash_packages(&project, &|_| panic!("it must not get this far"));
        assert!(
            result.skipped[0].ends_with("a file does not match its checksum"),
            "{:?}",
            result.skipped
        );
    }
}
