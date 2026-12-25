//! Port of the Python safety guards (`path_is_protected`, `validate_for_delete`).
//!
//! This is the one place where the GUI duplicates logic rather than reading
//! generated data, because these are decisions, not tables. The duplication is
//! held honest by `tests/guard_vectors.json` at the repo root: the Python suite
//! and the test at the bottom of this file assert against the same cases, so a
//! guard changed in one language and not the other fails CI.
//!
//! Keep the returned reason strings byte-identical to the Python ones.

use std::path::{Component, Path, PathBuf};

use crate::proven::Locations;

/// Path components that are never candidates and never deletable.
pub const FORBIDDEN_PARTS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    ".ssh",
    ".gnupg",
    "Keychains",
    "CloudStorage",
    "Photos Library.photoslibrary",
    "Mobile Documents",
    ".cachereaper-quarantine",
];

pub const CLOUD_DIR_HINTS: &[&str] = &[
    "onedrive",
    "google drive",
    "dropbox",
    "icloud",
    "creative cloud",
    "pcloud",
    "mega",
    "megasync",
    "sync.com",
    "box sync",
    "nextcloud",
];

/// True for "OneDrive - Acme" and "Google Drive", false for "megaproject".
///
/// A bare prefix test would swallow any directory that merely starts with one of
/// these words, so a hint only matches at a name boundary.
pub fn looks_like_cloud_dir(name: &str) -> bool {
    let low = name.to_lowercase();
    CLOUD_DIR_HINTS.iter().any(|hint| {
        low == *hint || low.starts_with(&format!("{hint} ")) || low.starts_with(&format!("{hint}-"))
    })
}

fn components(path: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for comp in path.components() {
        match comp {
            Component::RootDir => out.push("/".to_string()),
            Component::Normal(s) => out.push(s.to_string_lossy().into_owned()),
            Component::CurDir => {}
            Component::ParentDir => out.push("..".to_string()),
            Component::Prefix(p) => out.push(p.as_os_str().to_string_lossy().into_owned()),
        }
    }
    out
}

#[cfg(not(windows))]
pub fn home() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// Windows has no `$HOME`. `USERPROFILE` is the equivalent, with the drive and
/// path pair as the fallback for the shells that set those instead.
#[cfg(windows)]
pub fn home() -> PathBuf {
    fn set(name: &str) -> Option<std::ffi::OsString> {
        std::env::var_os(name).filter(|value| !value.is_empty())
    }

    if let Some(profile) = set("USERPROFILE") {
        return PathBuf::from(profile);
    }
    if let (Some(drive), Some(path)) = (set("HOMEDRIVE"), set("HOMEPATH")) {
        let mut joined = PathBuf::from(drive);
        joined.push(PathBuf::from(path));
        return joined;
    }
    PathBuf::from("C:\\")
}

/// Returns a reason string when the path must never be touched, `""` when allowed.
pub fn path_is_protected(path: &Path) -> String {
    let parts = components(path);
    for part in &parts {
        if FORBIDDEN_PARTS.contains(&part.as_str()) {
            return format!("protected component: {part}");
        }
        if looks_like_cloud_dir(part) {
            return format!("cloud-sync folder: {part}");
        }
    }
    // "at least two named components below the root". A Windows path carries a
    // drive prefix on top of that root, so it spends one more part reaching the
    // same depth — count it out, or `C:\Users` reads as deep enough to delete.
    let floor = match path.components().next() {
        Some(Component::Prefix(_)) => 4,
        _ => 3,
    };
    if parts.len() < floor {
        return "path too shallow".to_string();
    }
    if path == home() || path == Path::new("/") {
        return "refusing home/root".to_string();
    }
    if chat_history(path, &home()) {
        return "chat history".to_string();
    }
    String::new()
}

/// Conversations with an assistant exist nowhere else, so no rule may touch them.
pub fn chat_history(path: &Path, home: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(home) else {
        return false;
    };
    let parts = components(rel);
    let part = |i: usize| parts.get(i).map_or("", String::as_str);
    matches!(
        (part(0), part(1)),
        (".claude", "projects") | (".codex", "sessions")
    ) || (part(0) == ".gemini" && part(2) == "conversations")
}

/// The conversation folders that exist here.
pub fn chat_history_folders(home: &Path) -> Vec<PathBuf> {
    let mut out = vec![
        home.join(".claude").join("projects"),
        home.join(".codex").join("sessions"),
    ];
    if let Ok(entries) = std::fs::read_dir(home.join(".gemini")) {
        out.extend(entries.flatten().map(|e| e.path().join("conversations")));
    }
    // one that cannot be looked at is still protected by its name
    out.retain(|path| !matches!(path.try_exists(), Ok(false)));
    out
}

/// `canonicalize`, but one answer for a folder macOS has under two paths: all of
/// `/Users` is also under `/System/Volumes/Data`, and neither is a link.
pub(crate) fn resolve(path: &Path) -> std::io::Result<PathBuf> {
    let real = path.canonicalize()?;
    #[cfg(target_os = "macos")]
    if let Ok(rest) = real.strip_prefix("/System/Volumes/Data") {
        use std::os::unix::fs::MetadataExt;
        let id = |path: &Path| std::fs::metadata(path).map(|md| (md.dev(), md.ino())).ok();
        let short = Path::new("/").join(rest);
        if id(&short).is_some_and(|short| Some(short) == id(&real)) {
            return Ok(short);
        }
    }
    Ok(real)
}

/// `chat_history` and the folders above it, by where the path really leads: a
/// Mac disk opens `.Claude` as `.claude`, and `.claude` may be a link.
pub fn why_chat_history(path: &Path, home: &Path) -> &'static str {
    let folders = chat_history_folders(home);
    let real = canonicalize_with_missing_tail(path);
    let any = |test: fn(&Path, &Path) -> bool| {
        folders.iter().any(|kept| {
            test(path, kept)
                || match (&real, resolve(kept)) {
                    (Some(real), Ok(kept)) => test(real, &kept),
                    _ => false,
                }
        })
    };
    if chat_history(path, home) || any(is_within) {
        "chat history"
    } else if any(|path, kept| is_within(kept, path)) {
        "holds chat history"
    } else {
        ""
    }
}

pub fn is_within(path: &Path, root: &Path) -> bool {
    path.starts_with(root)
}

/// Find an immutable reference boundary overlapping `path`.
///
/// The lexical comparison protects the saved namespace even while an external
/// volume is disconnected. Canonical comparison additionally prevents a path
/// outside that namespace from reaching a reference root through a symlinked
/// ancestor. The reverse comparison prevents removal of a parent that contains
/// a reference root. Callers still perform normal file-type and identity checks.
pub fn matching_reference_root<'a>(
    path: &Path,
    reference_roots: &'a [PathBuf],
) -> Option<&'a PathBuf> {
    let canonical_path = canonicalize_with_missing_tail(path);
    reference_roots.iter().find(|root| {
        is_within(path, root)
            || is_within(root, path)
            || canonical_path.as_ref().is_some_and(|candidate| {
                canonicalize_with_missing_tail(root).is_some_and(|canonical_root| {
                    is_within(candidate, &canonical_root) || is_within(&canonical_root, candidate)
                })
            })
    })
}

fn canonicalize_with_missing_tail(path: &Path) -> Option<PathBuf> {
    let mut cursor = path;
    let mut missing = Vec::new();
    loop {
        if let Ok(mut canonical) = resolve(cursor) {
            for component in missing.iter().rev() {
                canonical.push(component);
            }
            return Some(canonical);
        }
        missing.push(cursor.file_name()?.to_os_string());
        cursor = cursor.parent()?;
    }
}

/// A path selected for deletion, carried from scan time to delete time.
#[derive(Debug, Clone)]
pub struct Target {
    pub path: PathBuf,
    pub rule_id: String,
    pub tier: String,
    /// the basename recorded at scan time; a mismatch means the tree moved under us
    pub expect_name: String,
    pub size: u64,
    pub label: String,
    pub regen: String,
}

/// The desktop app cannot delete as root, so a system-scope proven rule (the
/// Adobe leftovers) is shown when asked for and never removed from here.
pub const SYSTEM_RULE_REFUSAL: &str =
    "system location: remove it with `sudo cachereaper clean --system`";

/// Re-validates immediately before deletion. Mirrors `validate_for_delete`.
pub fn validate_for_delete(target: &Target, allowed_roots: &[PathBuf]) -> String {
    validate_for_delete_in(target, allowed_roots, &Locations::system())
}

/// `validate_for_delete`, with the places the proven rules look at spelled out.
pub fn validate_for_delete_in(
    target: &Target,
    allowed_roots: &[PathBuf],
    at: &Locations,
) -> String {
    let why = validate_location_in(target, allowed_roots, at);
    if !why.is_empty() {
        return why;
    }
    if let Some(rule) = crate::proven::rule(&target.rule_id) {
        let why = crate::proven::prove(&rule.id, &target.path, at);
        if !why.is_empty() {
            return format!("no longer proven: {why}");
        }
    }
    String::new()
}

/// Everything in `validate_for_delete` except re-running a proven rule's proof,
/// which may walk the folder or call git. Good for describing a finding whose
/// proof held a moment ago; never enough on its own to delete one.
pub(crate) fn validate_location_in(
    target: &Target,
    allowed_roots: &[PathBuf],
    at: &Locations,
) -> String {
    let p = &target.path;
    if !p.is_absolute() {
        return "not absolute".to_string();
    }
    let reason = path_is_protected(p);
    if !reason.is_empty() {
        return reason;
    }
    let name = p
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    if name != target.expect_name {
        return "name changed since scan".to_string();
    }
    let proven = crate::proven::rule(&target.rule_id);
    let extra = proven.and_then(|rule| crate::proven::extra_allowed_root(rule, at));
    if !allowed_roots.iter().chain(&extra).any(|r| is_within(p, r)) {
        return "outside allowed roots".to_string();
    }
    match std::fs::symlink_metadata(p) {
        Err(_) => return "already gone".to_string(),
        Ok(md) if md.file_type().is_symlink() => return "symlink".to_string(),
        Ok(_) => {}
    }
    let chat = why_chat_history(p, &at.home);
    if !chat.is_empty() {
        return chat.to_string();
    }
    if proven.is_some_and(|rule| rule.system) {
        return SYSTEM_RULE_REFUSAL.to_string();
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Case {
        path: String,
        reason: String,
        why: String,
    }

    #[derive(Deserialize)]
    struct Vectors {
        cases: Vec<Case>,
    }

    fn vectors() -> Vectors {
        // gui/core/src/guard.rs -> repo root is three levels up
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/guard_vectors.json")
            .canonicalize()
            .expect("guard_vectors.json must be reachable from the core crate");
        let raw = std::fs::read_to_string(path).expect("read guard_vectors.json");
        serde_json::from_str(&raw).expect("parse guard_vectors.json")
    }

    /// The parity test. If this fails, the Rust guard and the Python guard have
    /// diverged and the GUI can no longer be trusted to refuse what the CLI refuses.
    #[test]
    fn matches_shared_vectors() {
        let home = home();
        let vectors = vectors();
        assert!(vectors.cases.len() >= 35, "vector file looks truncated");

        let mut failures = Vec::new();
        for case in &vectors.cases {
            let path = PathBuf::from(case.path.replace("$HOME", &home.to_string_lossy()));
            let got = path_is_protected(&path);
            if got != case.reason {
                failures.push(format!(
                    "  {}\n    expected: {:?}\n    got:      {:?}\n    ({})",
                    case.path, case.reason, got, case.why
                ));
            }
        }
        assert!(
            failures.is_empty(),
            "guard diverged from tests/guard_vectors.json:\n{}",
            failures.join("\n")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reference_roots_are_found_under_any_spelling() {
        let project = crate::downloads::tests::Project::new();
        let kept = project.path("Archive");
        std::fs::create_dir_all(kept.join("app")).unwrap();
        std::fs::create_dir_all(project.path("Archive2")).unwrap();
        let roots = [kept.clone()];
        let mut twin = std::ffi::OsString::from("/System/Volumes/Data");
        twin.push(&kept);
        for path in [kept.clone(), project.path("ARCHIVE"), twin.into()] {
            let found = matching_reference_root(&path.join("app"), &roots);
            assert_eq!(found, Some(&kept), "{path:?}");
        }
        assert!(matching_reference_root(&project.path("Archive2"), &roots).is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn chat_history_is_found_under_any_spelling() {
        let project = crate::downloads::tests::Project::new();
        let home = project.path("home");
        for rel in ["dots/claude/projects/a/x", ".codex/sessions/2026/x"] {
            std::fs::create_dir_all(home.join(rel)).unwrap();
        }
        std::os::unix::fs::symlink("dots/claude", home.join(".claude")).unwrap();
        for (rel, why) in [
            (".claude/projects/a/x", "chat history"),
            (".Claude/Projects/a/x", "chat history"),
            ("dots/claude/projects/a", "chat history"),
            (".CODEX/sessions/2026", "chat history"),
            ("dots", "holds chat history"),
            ("DOTS/claude", "holds chat history"),
            (".Codex", "holds chat history"),
            ("other", ""),
        ] {
            assert_eq!(why_chat_history(&home.join(rel), &home), why, "{rel}");
            let mut twin = std::ffi::OsString::from("/System/Volumes/Data");
            twin.push(home.join(rel));
            assert_eq!(why_chat_history(Path::new(&twin), &home), why, "{twin:?}");
        }
    }

    #[test]
    fn cloud_hint_matches_only_at_a_name_boundary() {
        assert!(looks_like_cloud_dir("OneDrive"));
        assert!(looks_like_cloud_dir("OneDrive - Acme Corp"));
        assert!(looks_like_cloud_dir("Google Drive"));
        assert!(!looks_like_cloud_dir("megaproject"));
        assert!(!looks_like_cloud_dir("boxes"));
        assert!(!looks_like_cloud_dir("dropboxer"));
    }

    #[test]
    fn rejects_targets_outside_allowed_roots() {
        #[cfg(not(windows))]
        let allowed = PathBuf::from("/home/example");
        #[cfg(not(windows))]
        let outside = PathBuf::from("/private/tmp/x/node_modules");
        #[cfg(windows)]
        let allowed = PathBuf::from(r"D:\Allowed");
        #[cfg(windows)]
        let outside = PathBuf::from(r"C:\CacheReaperOutside\x\node_modules");
        let target = Target {
            path: outside,
            rule_id: "node-modules".into(),
            tier: "medium".into(),
            expect_name: "node_modules".into(),
            size: 0,
            label: String::new(),
            regen: String::new(),
        };
        assert_eq!(
            validate_for_delete(&target, &[allowed]),
            "outside allowed roots"
        );
    }

    #[test]
    fn reference_roots_cover_the_root_and_descendants_but_not_siblings() {
        let reference = PathBuf::from("/Users/example/Archive");
        let roots = vec![reference.clone()];
        assert_eq!(
            matching_reference_root(&reference, &roots),
            Some(&reference)
        );
        assert_eq!(
            matching_reference_root(Path::new("/Users/example/Archive/photo.raw"), &roots),
            Some(&reference)
        );
        assert_eq!(
            matching_reference_root(Path::new("/Users/example"), &roots),
            Some(&reference),
            "removing an ancestor would also mutate the reference root"
        );
        assert!(
            matching_reference_root(Path::new("/Users/example/Archive-old/file"), &roots).is_none()
        );
    }

    #[cfg(unix)]
    #[test]
    fn reference_roots_cannot_be_reached_through_a_symlinked_ancestor() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!(
            "cachereaper-reference-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let reference = base.join("masters");
        std::fs::create_dir_all(&reference).unwrap();
        std::fs::write(reference.join("photo.raw"), b"master").unwrap();
        let alias = base.join("ordinary-looking-folder");
        symlink(&reference, &alias).unwrap();

        let roots = vec![reference.clone()];
        assert_eq!(
            matching_reference_root(&alias.join("photo.raw"), &roots),
            Some(&reference)
        );
        assert_eq!(
            matching_reference_root(&alias.join("not-created-yet.raw"), &roots),
            Some(&reference),
            "restore targets must resolve their existing parent"
        );
        std::fs::remove_dir_all(base).ok();
    }

    #[test]
    fn rejects_when_the_name_changed_since_scan() {
        let root = std::env::temp_dir();
        let target = Target {
            path: root.join("definitely-not-node-modules"),
            rule_id: "node-modules".into(),
            tier: "medium".into(),
            expect_name: "node_modules".into(),
            size: 0,
            label: String::new(),
            regen: String::new(),
        };
        assert_eq!(
            validate_for_delete(&target, &[root]),
            "name changed since scan"
        );
    }
}
