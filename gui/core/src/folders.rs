//! What the big folders that no rule explains are, and why.
//!
//! This only looks. The label follows the evidence in one fixed order, and
//! anything the evidence does not settle is "not sure". Nothing here can delete:
//! the one label that comes with a Clean button is a finding, and goes through
//! `purge` like any other. `cachereaper explain` answers the same way.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::downloads::{offered, project_root, real_path, Around, Tracked};
use crate::guard::{chat_history_folders, home};
use crate::mentions::Notes;
use crate::rules::{download_rule, find_node, project_places, rules};
use crate::{Finding, Tree, NONE};

const MB: u64 = 1024 * 1024;
const ROW: u64 = 500 * MB;
const PART: u64 = 10 * MB;
const MAX_ROWS: usize = 100;
const MAX_PARTS: usize = 40;
/// row, part, and the parts of a part
const DEEPEST: u8 = 2;
/// Folders macOS shows as one file.
const PACKAGES: [&str; 8] = [
    ".app",
    ".photoslibrary",
    ".musiclibrary",
    ".tvlibrary",
    ".fcpbundle",
    ".logicx",
    ".band",
    ".xcarchive",
];

/// Least careful first. A folder takes the most careful label among its parts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Label {
    Downloadable,
    Rebuildable,
    MaybeDownloadable,
    NotSure,
    MadeHere,
    InUse,
    Irreplaceable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BigFolder {
    pub path: String,
    pub label: Label,
    pub size: u64,
    pub modified: i64,
    /// at most three
    pub reasons: Vec<String>,
    pub parts: Vec<BigFolder>,
    /// the first reason is about one of its parts, and starts with its name
    #[serde(skip)]
    about_a_part: bool,
}

/// Folders of 500 MB or more that no rule explains, largest first. Empty after a
/// cache scan, which does not record files.
pub fn big_folders(tree: &Tree, findings: &[Finding], notes: &mut Notes) -> Vec<BigFolder> {
    big_folders_in(tree, findings, notes, &home(), Around::default(), ROW, PART)
}

fn big_folders_in(
    tree: &Tree,
    findings: &[Finding],
    notes: &mut Notes,
    home: &Path,
    around: Around,
    row: u64,
    part: u64,
) -> Vec<BigFolder> {
    if tree.files.is_empty() {
        return Vec::new();
    }
    let mut look = Look::new(tree, findings, notes, home, around, part);
    let mut rows = Vec::new();
    look.find_rows(0, false, row, &project_places(tree, home), &mut rows);
    rows.sort_by_key(|&idx| std::cmp::Reverse(look.size[idx as usize]));
    rows.truncate(MAX_ROWS);
    let mut out: Vec<BigFolder> = rows.into_iter().map(|idx| look.describe(idx, 0)).collect();
    // always listed, whatever their size
    for path in chat_history_folders(home) {
        if let Some(idx) = find_node(tree, &path) {
            let node = &tree.nodes[idx as usize];
            out.push(BigFolder {
                path: path.to_string_lossy().into_owned(),
                label: Label::Irreplaceable,
                size: node.total_size,
                modified: node.newest_mtime,
                reasons: vec!["Your chat history".to_string()],
                parts: Vec::new(),
                about_a_part: false,
            });
        }
    }
    out.sort_by_key(|folder| std::cmp::Reverse(folder.size));
    out
}

struct Look<'a> {
    tree: &'a Tree,
    home: &'a Path,
    notes: &'a mut Notes,
    around: Around,
    part: u64,
    /// bytes no rule explains, per folder; a proven download still counts
    size: Vec<u64>,
    /// bytes of proven downloads, per folder
    downloads: Vec<u64>,
    download: Vec<bool>,
    /// bytes of files people make, leaving out what a package brought along
    own_work: Vec<u64>,
    /// files that hold something, and those of them in proven downloads
    files: Vec<u64>,
    files_downloaded: Vec<u64>,
    /// a git repository, or a folder holding one
    repository: Vec<bool>,
    holds_repository: Vec<bool>,
    environment: Vec<bool>,
    /// `None` when it could not be told which files are open
    open: Option<HashSet<u32>>,
    tracked: HashMap<PathBuf, Option<Tracked>>,
    linked: HashMap<PathBuf, HashMap<String, String>>,
    files_in: HashMap<u32, Vec<u32>>,
}

impl<'a> Look<'a> {
    fn new(
        tree: &'a Tree,
        findings: &[Finding],
        notes: &'a mut Notes,
        home: &'a Path,
        mut around: Around,
        part: u64,
    ) -> Self {
        let count = tree.nodes.len();
        let mut explained = vec![false; count];
        let mut download = vec![false; count];
        for finding in findings {
            let trash = crate::proven::rule(&finding.rule_id).is_some_and(|rule| rule.trash);
            if trash {
                download[finding.node as usize] = true;
            } else {
                explained[finding.node as usize] = true;
            }
        }
        // A parent always precedes its children.
        let mut ready_made = vec![false; count];
        let mut repository = vec![false; count];
        let mut environment = vec![false; count];
        for idx in 0..count {
            let node = &tree.nodes[idx];
            let child = |name: &str| {
                node.children
                    .iter()
                    .any(|&c| tree.nodes[c as usize].name == name)
            };
            repository[idx] = child(".git");
            environment[idx] = child("conda-meta");
            ready_made[idx] = download[idx]
                || node.name == "node_modules"
                || node
                    .children
                    .iter()
                    .any(|&c| tree.nodes[c as usize].name.ends_with(".dist-info"));
            if node.parent != NONE {
                explained[idx] |= explained[node.parent as usize];
                ready_made[idx] |= ready_made[node.parent as usize];
            }
        }

        let open_files = around.open_files(home);
        let mut open = open_files.map(|_| HashSet::new());
        let mut own_work = vec![0; count];
        let mut files = vec![0; count];
        let mut files_downloaded = vec![0; count];
        let mut files_in: HashMap<u32, Vec<u32>> = HashMap::new();
        for (index, file) in tree.files.iter().enumerate() {
            let parent = file.parent as usize;
            repository[parent] |= file.name == ".git"; // a linked worktree
            environment[parent] |= file.name == "pyvenv.cfg";
            if explained[parent] {
                continue;
            }
            files_in.entry(file.parent).or_default().push(index as u32);
            if file.logical_size > 0 && ![".DS_Store", "CACHEDIR.TAG"].contains(&&*file.name) {
                files[parent] += 1;
            }
            if !ready_made[parent] && is_own_work(&file.name) {
                own_work[parent] += file.reclaimable_size;
            }
            if let (Some(others), Some(open)) = (open_files, open.as_mut()) {
                if others.contains(&(file.volume_id, file.file_id)) {
                    let mut at = file.parent;
                    while at != NONE && open.insert(at) {
                        at = tree.nodes[at as usize].parent;
                    }
                }
            }
        }

        let mut size = vec![0; count];
        let mut downloads = vec![0; count];
        let mut holds_repository = repository.clone();
        for idx in (0..count).rev() {
            if explained[idx] {
                continue;
            }
            size[idx] += tree.nodes[idx].own_size;
            if download[idx] {
                downloads[idx] = size[idx];
                files_downloaded[idx] = files[idx];
            }
            let parent = tree.nodes[idx].parent;
            if parent != NONE {
                let parent = parent as usize;
                size[parent] += size[idx];
                downloads[parent] += downloads[idx];
                files[parent] += files[idx];
                files_downloaded[parent] += files_downloaded[idx];
                own_work[parent] += own_work[idx];
                holds_repository[parent] |= holds_repository[idx];
            }
        }
        Look {
            tree,
            home,
            notes,
            around,
            part,
            size,
            downloads,
            download,
            own_work,
            files,
            files_downloaded,
            repository,
            holds_repository,
            environment,
            open,
            tracked: HashMap::new(),
            linked: HashMap::new(),
            files_in,
        }
    }

    /// Walk down to the folders worth a row: past anything that is a repository
    /// or a mere container, to where the data spreads out. Stops before the parts
    /// get too small for a row, or the folder would not be listed at all.
    fn find_rows(&self, idx: u32, in_repo: bool, row: u64, places: &[bool], out: &mut Vec<u32>) {
        let i = idx as usize;
        let node = &self.tree.nodes[i];
        if !places[i] || self.size[i] < row {
            return;
        }
        let one_thing = self.download[i]
            || self.environment[i]
            || PACKAGES.iter().any(|ending| node.name.ends_with(ending));
        let container = self.home.starts_with(self.tree.path_of(idx))
            || idx == 0
            || self.repository[i]
            || (!in_repo && self.holds_repository[i])
            || node.children.iter().any(|&child| {
                places[child as usize]
                    && self.size[child as usize] > (self.size[i] / 2).max(row - 1)
            });
        if one_thing || !container {
            out.push(idx);
            return;
        }
        for &child in &node.children {
            self.find_rows(child, in_repo || self.repository[i], row, places, out);
        }
    }

    fn describe(&mut self, idx: u32, depth: u8) -> BigFolder {
        let i = idx as usize;
        let path = self.tree.path_of(idx);
        let mut size = self.size[i];
        let real = real_path(&path);
        let used_by = self.notes.used_by(&real);
        let mut parts = Vec::new();
        let mut listed_files = 0;
        let mut found: Vec<(Label, Vec<String>)> = Vec::new();
        let mut unchecked = Vec::new();

        if self.download[i] {
            found.push((
                Label::Downloadable,
                vec!["Looks like an unmodified download. Checked fully before cleaning".into()],
            ));
        } else {
            if depth < DEEPEST && !self.environment[i] {
                (parts, listed_files) = self.parts_of(idx, depth);
            } else {
                // its downloads are listed beside it
                size -= self.downloads[i];
            }
            self.look_around(idx, &real, &mut found, &mut unchecked);
            let listed: u64 = parts.iter().map(|part| part.size).sum();
            let rest = size.saturating_sub(listed);
            // a rest too small to matter does not get to speak for the parts, but
            // it must not hide behind their label
            let others = self.files[i].saturating_sub(listed_files);
            if let Some(content) = self.content(idx, &real, parts.is_empty() || rest > size / 100) {
                found.push(content);
            } else if others > 0 {
                let why = if others == 1 {
                    "Also holds 1 other file".to_string()
                } else {
                    format!("Also holds {others} other files")
                };
                found.push((Label::NotSure, vec![why]));
            }
            if let Some(part) = parts.iter().max_by_key(|part| part.label) {
                let name = Path::new(&part.path)
                    .strip_prefix(&path)
                    .unwrap_or(Path::new(&part.path));
                let why = part.reasons.first().map_or("", String::as_str);
                found.push((
                    part.label,
                    vec![format!(
                        "{}{}{why}",
                        name.display(),
                        if part.about_a_part { "/" } else { ": " }
                    )],
                ));
            }
        }

        let own: Option<Label> = found
            .iter()
            .rev()
            .skip(usize::from(!parts.is_empty()))
            .map(|(label, _)| *label)
            .max();
        // the first of the most careful
        let label = found
            .iter()
            .map(|(label, _)| *label)
            .max()
            .unwrap_or(Label::NotSure);
        let about_a_part = !parts.is_empty() && own.is_none_or(|own| own < label);
        let mut reasons = found
            .into_iter()
            .find(|(found, _)| *found == label)
            .map(|(_, reasons)| reasons)
            .unwrap_or_default();
        reasons.extend(unchecked);
        reasons.extend(Some(used_by).filter(|text| !text.is_empty()));
        reasons.truncate(3);
        BigFolder {
            path: path.to_string_lossy().into_owned(),
            label,
            size,
            modified: self.tree.nodes[i].newest_mtime,
            reasons,
            parts,
            about_a_part,
        }
    }

    /// The folders directly in it, and in the last level every download below.
    /// Also how many files are in them.
    fn parts_of(&mut self, idx: u32, depth: u8) -> (Vec<BigFolder>, u64) {
        let last = depth + 1 == DEEPEST;
        let mut stack = self.tree.nodes[idx as usize].children.clone();
        let mut chosen: Vec<u32> = Vec::new();
        for &child in &stack {
            let c = child as usize;
            let own = self.size[c] - if last { self.downloads[c] } else { 0 };
            if !self.download[c] && own >= self.part {
                chosen.push(child);
            }
        }
        while let Some(at) = stack.pop() {
            if self.download[at as usize] {
                chosen.push(at);
            } else if last && self.downloads[at as usize] > 0 {
                stack.extend(&self.tree.nodes[at as usize].children);
            }
        }
        // what `describe` will say its size is
        let shown = |look: &Self, all: &[u64], downloaded: &[u64], child: u32| {
            let c = child as usize;
            let apart = last && !look.download[c];
            all[c] - if apart { downloaded[c] } else { 0 }
        };
        chosen.sort_by_key(|&c| std::cmp::Reverse(shown(self, &self.size, &self.downloads, c)));
        chosen.truncate(MAX_PARTS);
        let files = chosen
            .iter()
            .map(|&c| shown(self, &self.files, &self.files_downloaded, c))
            .sum();
        let parts = chosen
            .into_iter()
            .map(|child| self.describe(child, depth + 1))
            .collect();
        (parts, files)
    }

    /// Evidence that does not depend on what the files are.
    fn look_around(
        &mut self,
        idx: u32,
        path: &Path,
        found: &mut Vec<(Label, Vec<String>)>,
        unchecked: &mut Vec<String>,
    ) {
        match &self.open {
            None => unchecked.push("Not checked for open files".to_string()),
            Some(open) if open.contains(&idx) => found.push((
                Label::InUse,
                vec!["A program has a file in it open".to_string()],
            )),
            Some(_) => {}
        }
        let root = project_root(path);
        match self.around.link_into(&self.tree.path_of(idx)) {
            Err(()) => unchecked.push("Not checked for links into it".to_string()),
            Ok(Some(link)) => {
                let why = format!("{} links into it", link.display());
                found.push((Label::InUse, vec![why]));
            }
            Ok(None) => {}
        }
        let tracked = self
            .tracked
            .entry(root.clone())
            .or_insert_with_key(|root| Tracked::in_project(root));
        match tracked {
            None => unchecked.push("Not checked for files git keeps".to_string()),
            Some(tracked) if tracked.holds(&root, path) => found.push((
                Label::Irreplaceable,
                vec!["Git keeps files from it".to_string()],
            )),
            Some(_) => {}
        }
    }

    /// What the files in it say.
    fn content(&mut self, idx: u32, path: &Path, speaks: bool) -> Option<(Label, Vec<String>)> {
        let i = idx as usize;
        let size = self.size[i] - self.downloads[i];
        if size > 0 && self.own_work[i] >= size.div_ceil(10) {
            let own = spaced(crate::human(self.own_work[i]));
            let why = format!(
                "Holds {own} of models, data or media with no record of where they came from"
            );
            return Some((Label::MadeHere, vec![why]));
        }
        if !speaks {
            return None;
        }
        let mut reasons = Vec::new();
        if let Some(rule) = download_rule(self.tree, &self.tree.nodes[i]) {
            let why = offered(&rule.id, path, &mut self.around);
            if !why.is_empty() {
                reasons.push(format!("Looks like a download, but: {why}"));
            }
        }
        if self.holds_repository[i] {
            reasons.push("Holds a git repository".to_string());
            return Some((Label::NotSure, reasons));
        }
        if self.environment[i] {
            reasons.push("A Python environment, made from a list of packages".to_string());
            return Some((Label::Rebuildable, reasons));
        }
        if let Some((name, note)) = self.linked_file(idx, path, size) {
            reasons.push(format!("{note} has a link to a file called {name}"));
            return Some((Label::MaybeDownloadable, reasons));
        }
        if reasons.is_empty() {
            reasons.push("Nothing shows what made it".to_string());
        }
        Some((Label::NotSure, reasons))
    }

    /// A file that makes up much of the folder and whose name ends a web address
    /// in the project's notes.
    fn linked_file(&mut self, idx: u32, path: &Path, size: u64) -> Option<(String, String)> {
        let root = project_root(path);
        let notes = &mut *self.notes;
        let linked = self
            .linked
            .entry(root)
            .or_insert_with_key(|root| notes.linked_files(root));
        if linked.is_empty() {
            return None;
        }
        let mut stack = vec![idx];
        while let Some(at) = stack.pop() {
            for &index in self.files_in.get(&at).into_iter().flatten() {
                let file = &self.tree.files[index as usize];
                if file.reclaimable_size >= size.div_ceil(10) {
                    if let Some(note) = linked.get(&file.name) {
                        return Some((file.name.clone(), note.clone()));
                    }
                }
            }
            stack.extend(&self.tree.nodes[at as usize].children);
        }
        None
    }
}

/// "5.6G" as the app writes it: "5.6 GB"
fn spaced(size: String) -> String {
    match size.strip_suffix(['K', 'M', 'G', 'T']) {
        Some(number) => format!("{number} {}B", &size[number.len()..]),
        None => size,
    }
}

fn is_own_work(name: &str) -> bool {
    let name = name.to_lowercase();
    rules()
        .own_work_suffixes
        .iter()
        .any(|ending| name.ends_with(ending.as_str()))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use crate::downloads::tests::{download_model, install, put, Project};
    use crate::proven::git;
    use crate::rules::artifact_findings_in;
    use crate::scan::{scan_with_options, ScanOptions};
    use crate::ScanMode;

    /// Rows for a scan of the project, with 100 KB standing in for 500 MB.
    fn rows(project: &Project) -> Vec<BigFolder> {
        let options = ScanOptions {
            mode: ScanMode::Whole,
            ..ScanOptions::default()
        };
        let tree = scan_with_options(&project.0, options).unwrap();
        let home = project.path("home");
        let findings = artifact_findings_in(&tree, &home);
        let mut notes = Notes::default();
        let around = Around::nothing_open();
        big_folders_in(&tree, &findings, &mut notes, &home, around, 100_000, 6_000)
    }

    fn part<'a>(row: &'a BigFolder, name: &str) -> &'a BigFolder {
        let ends = |part: &&BigFolder| part.path.ends_with(&format!("/{name}"));
        row.parts
            .iter()
            .find(ends)
            .unwrap_or_else(|| panic!("no {name} in {row:#?}"))
    }

    fn data(project: &Project, rel: &str, size: usize) {
        put(project.path(rel), &vec![7; size]);
    }

    /// The folder this was made for: `TTS_Biz/tmp`.
    fn lab() -> Project {
        let project = Project::new();
        data(&project, "tmp/rasa/run/best.pt", 90_000);
        install(&project.path("tmp/rasa/lib"), "pkg", false);
        data(&project, "tmp/pocket/out/a.wav", 60_000);
        download_model(&project.path("tmp/pocket/hf/hub"));
        data(&project, "tmp/asha3/corpus.jsonl", 40_000);
        data(&project, "tmp/pyrun/pyvenv.cfg", 20_000);
        data(&project, "tmp/pyrun/lib/site-packages/a.dist-info/x", 10);
        data(&project, "tmp/pyrun/lib/site-packages/a/sample.csv", 30_000);
        data(&project, "tmp/third/clone/.git/objects/pack", 20_000);
        data(&project, "src/small.py", 10);
        project
    }

    #[test]
    fn the_folder_where_the_data_spreads_out_is_the_row() {
        let project = lab();
        let rows = rows(&project);
        assert_eq!(rows.len(), 1, "{rows:#?}");
        let tmp = &rows[0];
        assert!(tmp.path.ends_with("/tmp"));
        assert_eq!(tmp.label, Label::MadeHere);
        assert_eq!(part(tmp, "rasa").label, Label::MadeHere);
        assert_eq!(part(tmp, "asha3").label, Label::MadeHere);
        assert_eq!(part(tmp, "pyrun").label, Label::Rebuildable);
        assert_eq!(part(tmp, "third").label, Label::NotSure);
        // a part opens to show the downloads inside it, however deep
        assert_eq!(part(part(tmp, "rasa"), "lib").label, Label::Downloadable);
        let model = part(part(tmp, "pocket"), "models--org--voice");
        assert_eq!(model.label, Label::Downloadable);
    }

    #[test]
    fn a_folder_is_not_lost_because_its_parts_are_small() {
        let project = Project::new();
        data(&project, "tmp/big/a/x.bin", 90_000);
        data(&project, "tmp/big/b/x.bin", 60_000);
        let rows = rows(&project);
        assert_eq!(rows.len(), 1, "{rows:#?}");
        assert!(rows[0].path.ends_with("/tmp/big"), "{rows:#?}");

        // nor because most of it is in a hidden folder
        let project = Project::new();
        data(&project, "tmp/big/x.bin", 110_000);
        data(&project, "tmp/big/.hid/x.bin", 150_000);
        let rows = self::rows(&project);
        assert_eq!(rows.len(), 1, "{rows:#?}");
        assert!(rows[0].path.ends_with("/tmp/big"), "{rows:#?}");
    }

    #[test]
    fn a_download_beside_a_checkpoint_never_makes_the_whole_downloadable() {
        let project = Project::new();
        data(&project, "tmp/mix/tiny.pt", 9_000);
        install(&project.path("tmp/mix/lib"), "pkg", false);
        data(&project, "tmp/a/x.bin", 90_000);
        data(&project, "tmp/b/x.bin", 90_000);
        let rows = rows(&project);
        assert_eq!(part(&rows[0], "mix").label, Label::MadeHere);
    }

    #[test]
    fn evidence_from_around_the_folder_is_shown() {
        let project = Project::new();
        for name in ["kept", "linked", "fetched", "unknown"] {
            data(&project, &format!("tmp/{name}/{name}.bin"), 50_000);
        }
        git(&project.0, &["add", "-f", "tmp/kept"]).unwrap();
        std::os::unix::fs::symlink("tmp/linked", project.path("current")).unwrap();
        put(
            project.path("notes.md"),
            b"from https://example.org/v1/fetched.bin and see tmp/unknown",
        );
        let rows = rows(&project);
        let row = &rows[0];
        assert_eq!(row.label, Label::Irreplaceable);
        assert_eq!(part(row, "kept").reasons, ["Git keeps files from it"]);
        assert_eq!(part(row, "linked").reasons, ["current links into it"]);
        assert_eq!(part(row, "linked").label, Label::InUse);
        assert_eq!(part(row, "fetched").label, Label::MaybeDownloadable);
        assert_eq!(part(row, "unknown").label, Label::NotSure);
        assert_eq!(
            part(row, "unknown").reasons,
            [
                "Nothing shows what made it",
                "1 file in this project uses it: notes.md"
            ]
        );
    }

    #[test]
    fn a_few_files_of_your_own_beside_downloads_are_not_hidden() {
        let project = Project::new();
        let hub = project.path("tmp/models");
        download_model(&hub);
        data(&project, "tmp/other/x.bin", 900_000);
        data(&project, "tmp/more/x.bin", 900_000);
        // stands in for gigabytes of model beside a small file
        put(hub.join("models--org--voice/.DS_Store"), &vec![7; 900_000]);
        put(hub.join(".DS_Store"), b"x");
        put(hub.join("empty.lock"), b"");
        let models = |project: &Project| {
            let row = rows(project).remove(0);
            part(&row, "models").clone()
        };
        assert_eq!(models(&project).label, Label::Downloadable);
        put(hub.join("my-work/thesis.tex"), b"mine");
        let found = models(&project);
        assert_eq!(found.label, Label::NotSure);
        assert_eq!(found.reasons[0], "Also holds 1 other file");
    }

    #[test]
    fn chat_history_has_a_row_of_its_own_whatever_its_size() {
        let project = Project::new();
        data(&project, "home/.claude/projects/x/1.jsonl", 10);
        let rows = rows(&project);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].label, Label::Irreplaceable);
        assert_eq!(rows[0].reasons, ["Your chat history"]);
    }
}
