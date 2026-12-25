//! Port of "downloads that prove themselves" in cachereaper.py.
//!
//! A Hugging Face repo folder names every file after its hash, and pip writes
//! the hash of every file it installs into the package's RECORD. So these two
//! can show that nothing in them was changed or added, wherever they are. One
//! file that is not accounted for refuses the whole folder: it may be the only
//! copy.
//!
//! That is not proof that anyone can download them again. A package built here
//! passes, and a model can be withdrawn. So `purge` moves these to the Trash and
//! has no other way to remove them.
//!
//! Keep the returned reason strings byte-identical to the Python ones.

use std::collections::{HashMap, HashSet};
use std::fs::Metadata;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use sha1::Sha1;
use sha2::{Digest, Sha256};

use crate::proven::{
    child_dirs, files_open_elsewhere, git, is_real_dir, lsof_output, name_of, why_open_under,
    FileIds,
};

pub const HF_MODEL: &str = "hf-model-copy";
pub const PACKAGES: &str = "python-packages-copy";

const NOT_DOWNLOADED: &str = "a download does not have this file";
const CHANGED: &str = "a file does not match its checksum";
const UNREADABLE: &str = "cannot read it";
const LINK_SEARCH_LIMIT: usize = 500_000;

/// The rule that may claim a folder with this name and these folders in it.
pub fn rule_for<'a>(
    name: &str,
    mut inside: impl Iterator<Item = &'a str> + Clone,
) -> Option<&'static str> {
    if is_repo_name(name) && inside.clone().any(|entry| entry == "blobs") {
        return Some(HF_MODEL);
    }
    inside
        .any(|entry| entry.ends_with(".dist-info"))
        .then_some(PACKAGES)
}

pub(crate) fn is_repo_name(name: &str) -> bool {
    ["models--", "datasets--", "spaces--"]
        .iter()
        .any(|kind| name.len() > kind.len() && name.starts_with(kind))
}

/// Where a folder really is. The project around it is found by walking up, and a
/// link above it, or another spelling, would hide that project.
pub(crate) fn real_path(path: &Path) -> PathBuf {
    if cfg!(windows) {
        return path.to_path_buf(); // it would come back as `\\?\C:\...`
    }
    crate::guard::resolve(path).unwrap_or_else(|_| path.to_path_buf())
}

/// The scan's version of the proof: everything but the checksums.
pub fn offered(rule_id: &str, path: &Path, around: &mut Around) -> String {
    let why = layout(rule_id, path);
    if why.is_empty() {
        why_not_free(path, around)
    } else {
        why
    }
}

/// The whole proof, run right before the folder is moved.
pub fn prove(rule_id: &str, path: &Path) -> String {
    let mut why = layout(rule_id, path);
    if why.is_empty() {
        why = match rule_id {
            HF_MODEL => hf_contents(path),
            _ => packages_contents(path),
        };
    }
    if why.is_empty() {
        why = why_not_free(path, &mut Around::default());
    }
    why
}

fn layout(rule_id: &str, path: &Path) -> String {
    match rule_id {
        HF_MODEL => hf_layout(path),
        PACKAGES => packages_layout(path),
        _ => "the desktop app has no proof for this rule".to_string(),
    }
}

/// What the receipt keeps, so the folder can be downloaded again without the
/// Trash. Empty when it cannot be told, and then nothing is moved.
pub fn contents(rule_id: &str, path: &Path) -> Vec<String> {
    let found = match rule_id {
        HF_MODEL => hf_versions(path),
        PACKAGES => package_versions(path),
        _ => return Vec::new(),
    };
    found.unwrap_or_default()
}

/// A few words for the review sheet: package or model names.
pub fn summary(rule_id: &str, path: &Path) -> Vec<String> {
    if rule_id == HF_MODEL {
        return vec![repo_name(path)];
    }
    package_infos(path)
        .iter()
        .filter_map(|info| package_name(info))
        .collect()
}

/// `models--org--name` -> `org/name`
fn repo_name(path: &Path) -> String {
    let name = name_of(path);
    name.split_once("--")
        .map_or(name, |(_, repo)| repo)
        .replace("--", "/")
}

fn hf_versions(path: &Path) -> std::io::Result<Vec<String>> {
    let repo = repo_name(path);
    let mut out = Vec::new();
    for (rel, md) in files_under(&path.join("snapshots"))? {
        if md.file_type().is_symlink() && rel.len() > 1 {
            let link = path.join("snapshots").join(rel.join("/"));
            let blob = std::fs::read_link(link)?;
            out.push(format!(
                "{repo}@{} {} {}",
                rel[0],
                rel[1..].join("/"),
                name_of(&blob)
            ));
        }
    }
    Ok(out)
}

fn package_name(info: &Path) -> Option<String> {
    let stem = name_of(info).strip_suffix(".dist-info")?;
    let (name, version) = stem.rsplit_once('-')?;
    Some(format!("{name}=={version}"))
}

fn package_versions(path: &Path) -> std::io::Result<Vec<String>> {
    let infos = package_infos(path);
    let names: Vec<String> = infos.iter().filter_map(|info| package_name(info)).collect();
    if names.len() != infos.len() || names.is_empty() {
        return Ok(Vec::new());
    }
    Ok(names
        .into_iter()
        .chain(["package index unknown".to_string()])
        .collect())
}

/// (relative parts, metadata) of everything in `root` that is not a folder, sorted.
fn files_under(root: &Path) -> std::io::Result<Vec<(Vec<String>, Metadata)>> {
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), Vec::<String>::new())];
    while let Some((folder, parts)) = stack.pop() {
        for entry in std::fs::read_dir(folder)? {
            let entry = entry?;
            // DirEntry::metadata does not follow symlinks
            let md = entry.metadata()?;
            let mut rel = parts.clone();
            rel.push(entry.file_name().to_string_lossy().into_owned());
            if md.is_dir() {
                stack.push((entry.path(), rel));
            } else {
                out.push((rel, md));
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn digest<D: Digest>(path: &Path, start: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut hasher = D::new();
    hasher.update(start);
    let mut file = std::fs::File::open(path)?;
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            return Ok(hasher.finalize().to_vec());
        }
        hasher.update(&buffer[..read]);
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// URL-safe base64 without padding, the way RECORD writes a hash.
fn base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let word = chunk.iter().enumerate().fold(0u32, |word, (i, byte)| {
            word | u32::from(*byte) << (16 - 8 * i)
        });
        for i in 0..=chunk.len() {
            out.push(ALPHABET[(word >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

fn is_hex(text: &str, lengths: &[usize]) -> bool {
    lengths.contains(&text.len())
        && text
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn is_commit(text: &str) -> bool {
    is_hex(text, &[40])
}

fn text_of(path: &Path) -> std::io::Result<String> {
    Ok(String::from_utf8_lossy(&std::fs::read(path)?).into_owned())
}

// ---------------------------------------------------------------------------
// Hugging Face
// ---------------------------------------------------------------------------

pub fn hf_layout(path: &Path) -> String {
    if !is_repo_name(name_of(path)) || !is_real_dir(path) || !is_real_dir(&path.join("blobs")) {
        return "not a Hugging Face download".to_string();
    }
    hf_layout_of(path).unwrap_or_else(|_| UNREADABLE.to_string())
}

fn hf_layout_of(path: &Path) -> std::io::Result<String> {
    let mut versions = 0;
    for (rel, md) in files_under(path)? {
        let (regular, link) = (md.is_file(), md.file_type().is_symlink());
        let last = rel[rel.len() - 1].as_str();
        if last == ".DS_Store" && regular {
            continue;
        }
        let file = path.join(rel.join("/"));
        let known = match (rel[0].as_str(), rel.len()) {
            ("blobs", 2) => {
                if last.ends_with(".incomplete") {
                    return Ok("the download is not finished".to_string());
                }
                if link {
                    return Ok("its files are shared with other models".to_string());
                }
                regular && is_hex(last, &[40, 64])
            }
            ("snapshots", 3..) => {
                versions += 1;
                is_commit(&rel[1]) && link && links_to_blob(path, &file)?
            }
            ("refs", 2..) => regular && md.len() < 100 && is_commit(text_of(&file)?.trim()),
            (".no_exist", 3..) => regular && md.len() == 0,
            ("trees", 2) => {
                regular
                    && last.strip_suffix(".json").is_some_and(is_commit)
                    && serde_json::from_str::<serde_json::Value>(&text_of(&file)?)
                        .is_ok_and(|value| value.is_array() || value.is_object())
            }
            _ => false,
        };
        if !known {
            return Ok(NOT_DOWNLOADED.to_string());
        }
    }
    Ok(if versions == 0 {
        "has no downloaded version".to_string()
    } else {
        String::new()
    })
}

fn links_to_blob(repo: &Path, link: &Path) -> std::io::Result<bool> {
    let target = std::fs::read_link(link)?;
    let Some(folder) = link.parent() else {
        return Ok(false);
    };
    let mut full = PathBuf::new();
    for part in folder.join(target).components() {
        match part {
            Component::ParentDir => {
                full.pop();
            }
            Component::CurDir => {}
            part => full.push(part),
        }
    }
    Ok(full.parent() == Some(repo.join("blobs").as_path()) && full.is_file())
}

fn hf_contents(path: &Path) -> String {
    let check = || -> std::io::Result<bool> {
        for (rel, md) in files_under(&path.join("blobs"))? {
            let name = rel.join("/");
            if name == ".DS_Store" {
                continue;
            }
            let file = path.join("blobs").join(&name);
            let found = if name.len() == 64 {
                digest::<Sha256>(&file, b"")?
            } else {
                digest::<Sha1>(&file, format!("blob {}\0", md.len()).as_bytes())?
            };
            if hex(&found) != name {
                return Ok(false);
            }
        }
        Ok(true)
    };
    match check() {
        Ok(true) => String::new(),
        Ok(false) => CHANGED.to_string(),
        Err(_) => UNREADABLE.to_string(),
    }
}

// ---------------------------------------------------------------------------
// Python packages
// ---------------------------------------------------------------------------

/// Only the ones directly inside: setuptools carries packages of its own, which
/// its own RECORD already covers.
fn package_infos(path: &Path) -> Vec<PathBuf> {
    child_dirs(path)
        .into_iter()
        .filter(|dir| name_of(dir).ends_with(".dist-info"))
        .collect()
}

/// Rows of a CSV file, read the way Python's `csv.reader` does.
fn csv_rows(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let (mut quoted, mut fresh) = (false, true);
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if fresh => {
                quoted = true;
                fresh = false;
            }
            ',' if !quoted => {
                row.push(std::mem::take(&mut field));
                fresh = true;
            }
            '\n' | '\r' if !quoted => {
                if !row.is_empty() || !field.is_empty() || !fresh {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                fresh = true;
            }
            c => {
                field.push(c);
                fresh = false;
            }
        }
    }
    if !row.is_empty() || !field.is_empty() || !fresh {
        row.push(field);
        rows.push(row);
    }
    rows
}

/// (file, its hash or "") from every package's RECORD, or why not.
fn package_records(path: &Path) -> Result<Vec<(String, String)>, &'static str> {
    let mut listed = Vec::new();
    for info in package_infos(path) {
        let own_record = format!("{}/RECORD", name_of(&info));
        let rows = csv_rows(&text_of(&info.join("RECORD")).unwrap_or_default());
        if !rows
            .iter()
            .any(|row| row.get(1).is_some_and(|hash| !hash.is_empty()))
        {
            return Err("a package has no install record");
        }
        if std::fs::symlink_metadata(info.join("direct_url.json")).is_ok() {
            return Err("a package came from a folder or a link");
        }
        let installer = text_of(&info.join("INSTALLER")).unwrap_or_default();
        if !["pip", "uv"].contains(&installer.trim()) {
            return Err("a package was not installed by pip or uv");
        }
        for row in rows {
            let value = row.get(1).map_or("", String::as_str);
            let bytecode = row[0].ends_with(".pyc") && value.is_empty();
            let mut parts: Vec<&str> = row[0].split('/').collect();
            // pip records a command as if it were still where pip first built it
            if parts.len() == 4 && parts[..3] == ["..", "..", "bin"] {
                parts.drain(..2);
            }
            if parts.iter().any(|part| ["", ".", ".."].contains(part)) {
                if bytecode {
                    continue; // rebuilt on import, and not in here anyway
                }
                return Err("a package lists a file outside the folder");
            }
            let rel = parts.join("/");
            if value.is_empty() && (bytecode || rel == own_record) {
                listed.push((rel, String::new()));
            } else {
                match value
                    .strip_prefix("sha256=")
                    .map(|h| h.trim_end_matches('='))
                {
                    Some(hash) if hash.len() == 43 => listed.push((rel, hash.to_string())),
                    _ => return Err("a package file has no checksum"),
                }
            }
        }
    }
    Ok(listed)
}

fn is_live_python(path: &Path) -> bool {
    let named = path.components().any(|part| {
        let part = part.as_os_str().to_string_lossy();
        ["site-packages", "dist-packages", "_vendor"].contains(&part.as_ref())
            || part.ends_with(".app")
            || part.ends_with(".framework")
    });
    named
        || path.ancestors().any(|folder| {
            ["pyvenv.cfg", "conda-meta"]
                .iter()
                .any(|marker| std::fs::symlink_metadata(folder.join(marker)).is_ok())
        })
}

pub fn packages_layout(path: &Path) -> String {
    if !is_real_dir(path) || package_infos(path).is_empty() {
        return "not a folder of installed packages".to_string();
    }
    if is_live_python(path) || is_live_python(&real_path(path)) {
        return "part of a live Python installation".to_string();
    }
    let listed = match package_records(path) {
        Ok(listed) => listed,
        Err(why) => return why.to_string(),
    };
    let names: HashSet<&str> = listed.iter().map(|(rel, _)| rel.as_str()).collect();
    let Ok(files) = files_under(path) else {
        return UNREADABLE.to_string();
    };
    let mut seen: HashSet<&str> = HashSet::new();
    for (parts, md) in files {
        let rel = parts.join("/");
        if md.file_type().is_symlink() {
            return "holds a link".to_string();
        }
        if md.is_file() {
            if let Some(name) = names.get(rel.as_str()) {
                seen.insert(name);
                continue;
            }
            if parts.last().is_some_and(|name| name == ".DS_Store")
                || rel == ".lock"
                || source_of(&parts).is_some_and(|source| names.contains(source.as_str()))
            {
                continue;
            }
        }
        return "holds a file no package installed".to_string();
    }
    if listed
        .iter()
        .any(|(rel, hash)| !hash.is_empty() && !seen.contains(rel.as_str()))
    {
        return "a package file is missing".to_string();
    }
    String::new()
}

/// `a/__pycache__/b.cpython-312.pyc` -> `a/b.py`
fn source_of(parts: &[String]) -> Option<String> {
    let (name, folders) = parts.split_last()?;
    let (cache, folders) = folders.split_last()?;
    if cache != "__pycache__" || !name.ends_with(".pyc") {
        return None;
    }
    let stem = name.split('.').next()?;
    let mut source = folders.to_vec();
    source.push(format!("{stem}.py"));
    Some(source.join("/"))
}

fn packages_contents(path: &Path) -> String {
    let listed = match package_records(path) {
        Ok(listed) => listed,
        Err(why) => return why.to_string(),
    };
    for (rel, hash) in listed.iter().filter(|(_, hash)| !hash.is_empty()) {
        match digest::<Sha256>(&path.join(rel), b"") {
            Ok(found) if base64url(&found) == *hash => {}
            Ok(_) => return CHANGED.to_string(),
            Err(_) => return UNREADABLE.to_string(),
        }
    }
    String::new()
}

// ---------------------------------------------------------------------------
// the world around the folder
// ---------------------------------------------------------------------------

/// The repository `path` is in, or else the folder it is in.
pub fn project_root(path: &Path) -> PathBuf {
    let up = path.parent().unwrap_or(path);
    repository(path).unwrap_or(up).to_path_buf()
}

/// The repository `path` is in.
fn repository(path: &Path) -> Option<&Path> {
    path.ancestors()
        .skip(1)
        .find(|folder| std::fs::symlink_metadata(folder.join(".git")).is_ok())
}

pub(crate) fn holds_home(root: &Path) -> bool {
    let home = crate::guard::home();
    home.starts_with(root) || real_path(&home).starts_with(real_path(root))
}

type Links = Option<Vec<(PathBuf, PathBuf)>>;

/// What a scan needs to know about the world outside a folder, asked once.
pub struct Around {
    links: HashMap<PathBuf, Links>,
    open: Option<Option<FileIds>>,
    link_limit: usize,
}

impl Default for Around {
    fn default() -> Self {
        Around {
            links: HashMap::new(),
            open: None,
            link_limit: LINK_SEARCH_LIMIT,
        }
    }
}

impl Around {
    pub(crate) fn open_files(&mut self, near: &Path) -> Option<&FileIds> {
        self.open
            .get_or_insert_with(|| files_open_elsewhere(near, lsof_output))
            .as_ref()
    }

    /// Nothing open anywhere, so a test does not depend on lsof.
    #[cfg(all(test, unix))]
    pub(crate) fn nothing_open() -> Self {
        Around {
            open: Some(Some(FileIds::new())),
            ..Around::default()
        }
    }

    /// (link, where it leads) for each working link in a project, or `None` if
    /// that cannot be told.
    pub(crate) fn links(&mut self, root: &Path) -> Option<&[(PathBuf, PathBuf)]> {
        let limit = self.link_limit;
        self.links
            .entry(root.to_path_buf())
            .or_insert_with(|| find_links(root, limit))
            .as_deref()
    }

    /// The first link into `path` from elsewhere in the project it is in, or in
    /// one whose link `path` goes through; `Err` if that cannot be told.
    pub(crate) fn link_into(&mut self, path: &Path) -> Result<Option<PathBuf>, ()> {
        let real = crate::guard::resolve(path).map_err(|_| ())?;
        let place = real_path(path);
        let mut roots = vec![project_root(&place)];
        for link in path.ancestors().filter(|part| part.is_symlink()) {
            roots.extend(repository(link).map(real_path));
        }
        roots.dedup();
        for root in roots {
            let links = self.links(&root).ok_or(())?;
            if let Some((link, _)) = links
                .iter()
                .find(|(link, target)| target.starts_with(&real) && !link.starts_with(&place))
            {
                return Ok(Some(link.strip_prefix(&root).unwrap_or(link).to_path_buf()));
            }
        }
        Ok(None)
    }
}

fn find_links(root: &Path, limit: usize) -> Links {
    // Everything in home is not one project. Walking it would take long, and
    // would reach into folders macOS asks about.
    if holds_home(root) {
        return None;
    }
    let mut found = Vec::new();
    let mut seen = 0;
    let mut stack = vec![root.to_path_buf()];
    while let Some(folder) = stack.pop() {
        for entry in std::fs::read_dir(folder).ok()? {
            let entry = entry.ok()?;
            seen += 1;
            if seen > limit {
                return None;
            }
            let kind = entry.file_type().ok()?;
            if kind.is_symlink() {
                // a link that leads nowhere has nothing to lose
                if let Ok(target) = crate::guard::resolve(&entry.path()) {
                    found.push((entry.path(), target));
                }
            } else if kind.is_dir() && entry.file_name() != ".git" {
                stack.push(entry.path());
            }
        }
    }
    Some(found)
}

/// Every folder in a repository that git keeps a file from, or `None` if git
/// could not say. A folder renamed only by case keeps its old name in git, and
/// macOS opens it under both, so names are compared without it.
pub(crate) struct Tracked {
    names: HashSet<String>,
    /// ones whose spelling on disk may differ by more than case
    real: HashSet<PathBuf>,
}

impl Tracked {
    pub(crate) fn in_project(root: &Path) -> Option<Self> {
        let mut out = Tracked {
            names: HashSet::new(),
            real: HashSet::new(),
        };
        if std::fs::symlink_metadata(root.join(".git")).is_err() {
            return Some(out);
        }
        let listing = git(root, &["ls-files", "-z"]).filter(|out| out.status.success())?;
        for file in listing.stdout.split(|&byte| byte == 0) {
            let file = String::from_utf8_lossy(file).into_owned();
            for folder in Path::new(&file).ancestors().skip(1) {
                let name = folder.to_string_lossy();
                if name.is_empty() || !out.names.insert(name.to_lowercase()) {
                    break;
                }
                if !name.is_ascii() {
                    out.real.insert(real_path(&root.join(folder)));
                }
            }
        }
        Some(out)
    }

    /// `path` is a real path in the project at `root`.
    pub(crate) fn holds(&self, root: &Path, path: &Path) -> bool {
        let rel = path.strip_prefix(root).unwrap_or(path);
        self.names.contains(&slashed(rel).to_lowercase()) || self.real.contains(path)
    }
}

/// A relative path the way git and scripts write it.
pub(crate) fn slashed(path: &Path) -> String {
    let parts: Vec<_> = path.iter().map(|part| part.to_string_lossy()).collect();
    parts.join("/")
}

/// `""` when git keeps no file from `path`, otherwise why not.
pub(crate) fn tracked(path: &Path) -> String {
    let root = project_root(path);
    match Tracked::in_project(&root) {
        None => "git ls-files failed".to_string(),
        Some(tracked) if tracked.holds(&root, path) => "git tracks files in it".to_string(),
        Some(_) => String::new(),
    }
}

fn why_not_free(path: &Path, around: &mut Around) -> String {
    let real = real_path(path);
    let why = tracked(&real);
    if !why.is_empty() {
        return why;
    }
    match around.link_into(path) {
        Err(()) => return "cannot check for links into it".to_string(),
        Ok(Some(_)) => return "a link elsewhere in the project points into it".to_string(),
        Ok(None) => {}
    }
    // last, so that as little time as possible passes before the folder moves
    why_open_under(&real, around.open_files(&real))
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::sync::atomic::{AtomicU64, Ordering};

    pub const COMMIT: &str = "0123456789abcdef0123456789abcdef01234567";

    /// A project that is a git repository, removed when dropped.
    pub struct Project(pub PathBuf);

    impl Project {
        pub fn new() -> Self {
            static COUNTER: AtomicU64 = AtomicU64::new(0);
            let root = std::env::temp_dir().join(format!(
                "cachereaper-downloads-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&root).unwrap();
            let root = root.canonicalize().unwrap();
            assert!(git(&root, &["init", "-q"]).unwrap().status.success());
            Project(root)
        }

        pub fn path(&self, rel: &str) -> PathBuf {
            self.0.join(rel)
        }
    }

    impl Drop for Project {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    pub fn put(path: PathBuf, data: &[u8]) -> PathBuf {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        crate::scan::write_to_disk(&path, data).unwrap();
        path
    }

    pub fn record_hash(data: &[u8]) -> String {
        format!("sha256={}", base64url(&Sha256::digest(data)))
    }

    /// What `pip install --target` leaves.
    pub fn install(target: &Path, name: &str, pip: bool) -> PathBuf {
        let info = format!("{name}-1.0.dist-info");
        let installer: &[u8] = if pip { b"pip\n" } else { b"uv" };
        let mut record = String::new();
        for (rel, data) in [
            (format!("{name}/__init__.py"), b"x = 1\n".as_slice()),
            (format!("{name}/lib, \u{e9}.so"), &[0u8; 64]),
            (format!("{info}/INSTALLER"), installer),
        ] {
            put(target.join(&rel), data);
            record += &format!("\"{rel}\",{},{}\n", record_hash(data), data.len());
        }
        put(target.join("bin").join(name), b"#!python\n");
        let up = if pip { "../../" } else { "" };
        record += &format!("{up}bin/{name},{},9\n", record_hash(b"#!python\n"));
        record += &format!("{info}/RECORD,,\n");
        put(target.join(&info).join("RECORD"), record.as_bytes());
        target.join(info)
    }

    pub fn download_model(hub: &Path) -> PathBuf {
        let repo = hub.join("models--org--voice");
        let (big, small) = (b"weights".repeat(50), b"{\"a\": 1}");
        let mut sha1 = Sha1::new();
        sha1.update(format!("blob {}\0", small.len()));
        sha1.update(small);
        let snapshot = repo.join("snapshots").join(COMMIT);
        for (blob, rel, up, data) in [
            (
                hex(&Sha256::digest(&big)),
                "model.pt",
                "../../",
                big.as_slice(),
            ),
            (hex(&sha1.finalize()), "sub/config.json", "../../../", small),
        ] {
            put(repo.join("blobs").join(&blob), data);
            let link = snapshot.join(rel);
            std::fs::create_dir_all(link.parent().unwrap()).unwrap();
            symlink(format!("{up}blobs/{blob}"), link).unwrap();
        }
        put(repo.join("refs/main"), COMMIT.as_bytes());
        put(repo.join(".no_exist").join(COMMIT).join("extra.json"), b"");
        put(repo.join("trees").join(format!("{COMMIT}.json")), b"[]");
        repo
    }

    fn check(rule: &str, path: &Path) -> String {
        let why = layout(rule, path);
        if !why.is_empty() {
            return why;
        }
        if rule == HF_MODEL {
            hf_contents(path)
        } else {
            packages_contents(path)
        }
    }

    fn quiet() -> Around {
        Around::nothing_open()
    }

    #[test]
    fn hashes_are_spelled_the_way_pip_spells_them() {
        assert_eq!(
            base64url(&Sha256::digest(b"")),
            "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"
        );
        assert_eq!(base64url(b"a"), "YQ");
        assert_eq!(base64url(b"ab"), "YWI");
    }

    #[test]
    fn csv_reads_quotes_commas_and_blank_lines() {
        assert_eq!(
            csv_rows("a,b\r\n\"x, \"\"y\"\"\",\n\nz"),
            vec![vec!["a", "b"], vec!["x, \"y\"", ""], vec!["z"]]
        );
    }

    #[test]
    fn ordinary_package_folders_pass() {
        let project = Project::new();
        let lib = project.path("tmp/lib");
        let info = install(&lib, "pkg", false);
        install(&lib, "other", true);
        put(lib.join(".lock"), b"");
        put(lib.join(".DS_Store"), b"x");
        put(lib.join("pkg/__pycache__/__init__.cpython-312.pyc"), b"x");
        let record = info.join("RECORD");
        let extra = "pkg/__pycache__/gone.cpython-312.pyc,,\n../../../Caches/x.cpython-39.pyc,,\n";
        std::fs::write(&record, text_of(&record).unwrap() + extra).unwrap();
        assert_eq!(check(PACKAGES, &lib), "");
        assert_eq!(offered(PACKAGES, &lib, &mut quiet()), "");
        assert_eq!(
            contents(PACKAGES, &lib),
            ["other==1.0", "pkg==1.0", "package index unknown"]
        );
    }

    #[test]
    fn each_of_these_refuses_a_package_folder() {
        type Spoil = fn(&Path, &Path);
        fn record(info: &Path, line: &str) {
            let path = info.join("RECORD");
            std::fs::write(&path, text_of(&path).unwrap() + line).unwrap();
        }
        let cases: &[(Spoil, &str)] = &[
            (
                |lib, _| drop(put(lib.join("pkg/__init__.py"), b"x = 2\n")),
                CHANGED,
            ),
            (
                |lib, _| drop(put(lib.join("notes.txt"), b"mine")),
                "holds a file no package installed",
            ),
            (
                |lib, _| drop(put(lib.join("pkg/__pycache__/mine.cpython-312.pyc"), b"")),
                "holds a file no package installed",
            ),
            (
                |lib, _| symlink("/", lib.join("pkg/link")).unwrap(),
                "holds a link",
            ),
            (
                |lib, _| std::fs::remove_file(lib.join("pkg/__init__.py")).unwrap(),
                "a package file is missing",
            ),
            (
                |_, info| std::fs::remove_file(info.join("RECORD")).unwrap(),
                "a package has no install record",
            ),
            (
                |_, info| drop(put(info.join("RECORD"), b"")),
                "a package has no install record",
            ),
            (
                |_, info| std::fs::remove_file(info.join("INSTALLER")).unwrap(),
                "a package was not installed by pip or uv",
            ),
            (
                |_, info| drop(put(info.join("INSTALLER"), b"conda")),
                "a package was not installed by pip or uv",
            ),
            (
                |_, info| drop(put(info.join("direct_url.json"), b"{}")),
                "a package came from a folder or a link",
            ),
            (
                |_, info| record(info, "../../secret.txt,sha256=x,0\n"),
                "a package lists a file outside the folder",
            ),
            (
                |_, info| record(info, "/etc/hosts,sha256=x,0\n"),
                "a package lists a file outside the folder",
            ),
            (
                |_, info| record(info, "../../bin/../../x,sha256=x,0\n"),
                "a package lists a file outside the folder",
            ),
            (
                |_, info| record(info, "a.txt,,\n"),
                "a package file has no checksum",
            ),
            (
                |_, info| record(info, "a.txt,md5=abc,\n"),
                "a package file has no checksum",
            ),
            (
                |lib, info| {
                    put(lib.join("a.txt"), b"the only copy");
                    record(info, "a.txt,sha256=,\n");
                },
                "a package file has no checksum",
            ),
        ];
        for (spoil, reason) in cases {
            let project = Project::new();
            let lib = project.path("lib");
            let info = install(&lib, "pkg", false);
            assert_eq!(check(PACKAGES, &lib), "");
            spoil(&lib, &info);
            assert_eq!(&check(PACKAGES, &lib), reason);
        }
    }

    #[test]
    fn a_live_python_is_never_a_copy() {
        let project = Project::new();
        let live = "part of a live Python installation";
        for rel in [
            "py/site-packages",
            "x/dist-packages",
            "x/_vendor",
            "Tool.app/lib",
        ] {
            install(&project.path(rel), "pkg", false);
            assert_eq!(check(PACKAGES, &project.path(rel)), live, "{rel}");
        }
        for (env, marker) in [("a", "pyvenv.cfg"), ("b", "conda-meta/history")] {
            put(project.path(env).join(marker), b"");
            let libs = project.path(env).join("libs");
            install(&libs, "pkg", false);
            assert_eq!(check(PACKAGES, &libs), live, "{marker}");
        }
    }

    #[test]
    fn an_ordinary_model_passes() {
        let project = Project::new();
        let repo = download_model(&project.path("hub"));
        put(repo.join(".DS_Store"), b"x");
        assert_eq!(check(HF_MODEL, &repo), "");
        assert_eq!(offered(HF_MODEL, &repo, &mut quiet()), "");
        assert_eq!(summary(HF_MODEL, &repo), ["org/voice"]);
        let kept = contents(HF_MODEL, &repo);
        assert_eq!(kept.len(), 2);
        assert!(kept[0].starts_with(&format!("org/voice@{COMMIT} model.pt ")));
    }

    #[test]
    fn each_of_these_refuses_a_model_folder() {
        type Spoil = fn(&Path);
        fn blob(repo: &Path) -> PathBuf {
            let mut blobs = files_under(&repo.join("blobs")).unwrap();
            blobs.retain(|(rel, _)| rel[0].len() == 64);
            repo.join("blobs").join(&blobs[0].0[0])
        }
        let cases: &[(Spoil, &str)] = &[
            (|r| drop(put(blob(r), b"changed")), CHANGED),
            (
                |r| drop(put(r.join("blobs/abc.incomplete"), b"")),
                "the download is not finished",
            ),
            (
                |r| drop(put(r.join("blobs/notes.txt"), b"")),
                NOT_DOWNLOADED,
            ),
            (|r| drop(put(r.join("blobs/deep/x"), b"")), NOT_DOWNLOADED),
            (
                |r| drop(put(r.join("refs/eval-notes.md"), b"mine")),
                NOT_DOWNLOADED,
            ),
            (
                |r| drop(put(r.join(".no_exist").join(COMMIT).join("n.txt"), b"mine")),
                NOT_DOWNLOADED,
            ),
            (
                |r| drop(put(r.join("trees/notes.json"), b"[]")),
                NOT_DOWNLOADED,
            ),
            (
                |r| drop(put(r.join("trees").join(format!("{COMMIT}.json")), b"mine")),
                NOT_DOWNLOADED,
            ),
            (|r| drop(put(r.join("mine.txt"), b"")), NOT_DOWNLOADED),
            (
                |r| drop(put(r.join("snapshots").join(COMMIT).join("tuned.pt"), b"")),
                NOT_DOWNLOADED,
            ),
            (
                |r| symlink("/", r.join("snapshots").join(COMMIT).join("out")).unwrap(),
                NOT_DOWNLOADED,
            ),
            (
                |r| std::fs::remove_dir_all(r.join("snapshots")).unwrap(),
                "has no downloaded version",
            ),
            (
                |r| {
                    let (blob, store) = (blob(r), r.with_file_name("store"));
                    std::fs::rename(&blob, &store).unwrap();
                    symlink(store, blob).unwrap();
                },
                "its files are shared with other models",
            ),
        ];
        for (spoil, reason) in cases {
            let project = Project::new();
            let repo = download_model(&project.path("hub"));
            spoil(&repo);
            assert_eq!(&check(HF_MODEL, &repo), reason);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn another_spelling_of_the_path_hides_nothing() {
        let project = Project::new();
        for (old, new) in [("Vendor", "vendor"), ("\u{c9}tude", "\u{e9}tude")] {
            install(&project.path(old).join("lib"), "pkg", false);
            git(&project.0, &["add", "-f", old]).unwrap();
            std::fs::rename(project.path(old), project.path(new)).unwrap();
            let lib = project.path(new).join("lib");
            let why = offered(PACKAGES, &lib, &mut quiet());
            assert_eq!(why, "git tracks files in it", "{new}");
        }

        // reached through a link that is not in the project
        let elsewhere = Project::new();
        symlink(project.path("vendor"), elsewhere.path("models")).unwrap();
        assert_eq!(
            offered(PACKAGES, &elsewhere.path("models/lib"), &mut quiet()),
            "git tracks files in it"
        );

        let other = Project::new();
        install(&other.path("tmp/lib"), "pkg", false);
        symlink("TMP/LIB/pkg", other.path("uses")).unwrap();
        assert_eq!(
            offered(PACKAGES, &other.path("tmp/lib"), &mut quiet()),
            "a link elsewhere in the project points into it"
        );

        // the same disk under its other path
        let twin = Project::new();
        install(&twin.path("tmp/lib"), "pkg", false);
        let target = format!("/System/Volumes/Data{}/tmp/lib/pkg", twin.0.display());
        symlink(target, twin.path("uses")).unwrap();
        assert_eq!(
            offered(PACKAGES, &twin.path("tmp/lib"), &mut quiet()),
            "a link elsewhere in the project points into it"
        );

        // reached through a project that links to it, from outside that project
        let (store, user) = (Project::new(), Project::new());
        install(&store.path("x/lib"), "pkg", false);
        symlink(&store.0, user.path("vendor")).unwrap();
        let lib = user.path("vendor/x/lib");
        assert_eq!(offered(PACKAGES, &lib, &mut quiet()), "");
        symlink("vendor/x/lib/pkg", user.path("uses")).unwrap();
        assert_eq!(
            offered(PACKAGES, &lib, &mut quiet()),
            "a link elsewhere in the project points into it"
        );
    }

    #[test]
    fn the_world_around_can_refuse() {
        use std::os::unix::fs::MetadataExt;
        let project = Project::new();
        let lib = project.path("tmp/lib");
        install(&lib, "pkg", false);
        assert_eq!(offered(PACKAGES, &lib, &mut quiet()), "");

        let md = std::fs::metadata(lib.join("pkg/__init__.py")).unwrap();
        let mut held = quiet();
        held.open = Some(Some([(md.dev(), md.ino())].into_iter().collect()));
        assert_eq!(offered(PACKAGES, &lib, &mut held), "a file in it is open");
        held.open = Some(None);
        assert_eq!(
            offered(PACKAGES, &lib, &mut held),
            "cannot check for open files"
        );

        let mut short = quiet();
        short.link_limit = 3;
        assert_eq!(
            offered(PACKAGES, &lib, &mut short),
            "cannot check for links into it"
        );

        let alias = project.path("tmp/pkg");
        symlink("lib/pkg", &alias).unwrap();
        assert_eq!(
            offered(PACKAGES, &lib, &mut quiet()),
            "a link elsewhere in the project points into it"
        );
        std::fs::remove_file(alias).unwrap();

        git(&project.0, &["add", "-f", "tmp/lib/pkg/__init__.py"]).unwrap();
        assert_eq!(
            offered(PACKAGES, &lib, &mut quiet()),
            "git tracks files in it"
        );
    }
}
