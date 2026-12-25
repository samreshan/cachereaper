//! What a project's own scripts and notes say about a folder in it.
//!
//! A mention never blocks a cleaning. It says what stops working. Port of
//! `project_notes` and `mentions` in cachereaper.py.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};

use crate::downloads::{holds_home, is_repo_name, project_root, slashed};
use crate::proven::name_of;

const NOTE_ENDINGS: [&str; 15] = [
    ".md", ".txt", ".py", ".sh", ".toml", ".yml", ".yaml", ".json", ".cfg", ".ini", ".js", ".ts",
    ".rs", ".go", ".ipynb",
];
const FILES_LIMIT: usize = 5000;
/// so that a data set of small text files cannot use up `FILES_LIMIT`
const FOLDER_LIMIT: usize = 500;
const SIZE_LIMIT: u64 = 1 << 20;
const PROJECT_LIMIT: u64 = 64 << 20;
const TOTAL_LIMIT: u64 = 256 << 20;
const UNFINISHED: &str = "Not every file was checked for mentions of it";

struct Note {
    name: String,
    text: String,
}

#[derive(Default)]
struct Project {
    notes: Vec<Note>,
    /// a limit was reached, so finding nothing means nothing
    unfinished: bool,
}

/// The notes of each project asked about, read once.
#[derive(Default)]
pub struct Notes {
    projects: HashMap<PathBuf, Project>,
    read: u64,
}

impl Notes {
    fn of(&mut self, root: &Path) -> &Project {
        let read = &mut self.read;
        self.projects.entry(root.to_path_buf()).or_insert_with(|| {
            let project = read_notes(root, PROJECT_LIMIT.min(TOTAL_LIMIT - *read));
            *read += project
                .notes
                .iter()
                .map(|n| n.text.len() as u64)
                .sum::<u64>();
            *read = TOTAL_LIMIT.min(*read);
            project
        })
    }

    /// "8 files in this project use it, such as training/POCKET.md", or "" for
    /// none, or that not every file was checked.
    pub fn used_by(&mut self, path: &Path) -> String {
        let root = project_root(path);
        let spellings = spellings(&root, path);
        let Ok(inside) = path.strip_prefix(&root) else {
            return String::new();
        };
        let project = self.of(&root);
        let found: Vec<&str> = project
            .notes
            .iter()
            .filter(|note| !Path::new(&note.name).starts_with(inside))
            .filter(|note| spellings.iter().any(|name| names(&note.text, name)))
            .map(|note| note.name.as_str())
            .collect();
        match found.as_slice() {
            [] if project.unfinished => UNFINISHED.to_string(),
            [] => String::new(),
            [one] => format!("1 file in this project uses it: {one}"),
            [first, ..] => format!(
                "{} files in this project use it, such as {first}",
                found.len()
            ),
        }
    }

    /// File names at the end of a web address in the project's notes, and the
    /// note each is in.
    pub fn linked_files(&mut self, root: &Path) -> HashMap<String, String> {
        let mut out = HashMap::new();
        for note in &self.of(root).notes {
            for (at, _) in note.text.match_indices("://") {
                // a file:// address may be where the only copy came from
                if !["http", "https"]
                    .iter()
                    .any(|web| note.text[..at].ends_with(web))
                {
                    continue;
                }
                let rest = &note.text[at + 3..];
                let end = rest
                    .find(|c: char| c.is_whitespace() || "\"'<>()[]?#".contains(c))
                    .unwrap_or(rest.len());
                if let Some((_, name)) = rest[..end].rsplit_once('/') {
                    if !name.is_empty() {
                        out.entry(name.to_string())
                            .or_insert_with(|| note.name.clone());
                    }
                }
            }
        }
        out
    }
}

/// The project's scripts and notes, not its packages. Folders near the top come
/// first, and in each one the data files come last.
fn read_notes(root: &Path, size_limit: u64) -> Project {
    let mut out = Project::default();
    // Everything in home is not one project, and reading it all would take long.
    if holds_home(root) {
        out.unfinished = true;
        return out;
    }
    let mut read = 0;
    let mut folders = VecDeque::from([root.to_path_buf()]);
    'search: while let Some(folder) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(folder) else {
            out.unfinished = true;
            continue;
        };
        let mut entries: Vec<_> = entries
            .flatten()
            .map(|entry| (entry.file_name().to_string_lossy().into_owned(), entry))
            .collect();
        if entries.iter().any(|(name, _)| name.ends_with(".dist-info")) {
            continue;
        }
        let data = |name: &str| name.ends_with(".txt") || name.ends_with(".json");
        entries.sort_by(|(a, _), (b, _)| (data(a), a).cmp(&(data(b), b)));
        let mut here = 0;
        for (name, entry) in entries {
            // DirEntry::metadata does not follow symlinks
            let Ok(md) = entry.metadata() else { continue };
            if md.is_dir() {
                if !name.starts_with('.') && name != "node_modules" {
                    folders.push_back(entry.path());
                }
            } else if md.is_file()
                && md.len() <= SIZE_LIMIT
                && NOTE_ENDINGS.iter().any(|ending| name.ends_with(ending))
            {
                if here == FOLDER_LIMIT {
                    out.unfinished = true;
                    continue;
                }
                if out.notes.len() == FILES_LIMIT || read + md.len() > size_limit {
                    out.unfinished = true;
                    break 'search;
                }
                here += 1;
                read += md.len();
                let path = entry.path();
                match std::fs::read(&path) {
                    Ok(bytes) => out.notes.push(Note {
                        name: slashed(path.strip_prefix(root).unwrap_or(&path)),
                        text: String::from_utf8_lossy(&bytes).into_owned(),
                    }),
                    Err(_) => out.unfinished = true,
                }
            }
        }
    }
    out.notes.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// How a script in the project would name `path`. A model is named by the cache
/// folder it is in.
fn spellings(root: &Path, path: &Path) -> Vec<String> {
    let mut folders = vec![path];
    if is_repo_name(name_of(path)) {
        if let Some(hub) = path.parent() {
            folders.push(hub);
            if name_of(hub) == "hub" {
                folders.extend(hub.parent());
            }
        }
    }
    folders
        .into_iter()
        .filter_map(|folder| folder.strip_prefix(root).ok())
        .map(slashed)
        .filter(|rel| !rel.is_empty())
        .flat_map(|rel| {
            let backwards = cfg!(windows) && rel.contains('/');
            let other = backwards.then(|| rel.replace('/', "\\"));
            [Some(rel), other].into_iter().flatten()
        })
        .collect()
}

fn names(text: &str, rel: &str) -> bool {
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '-';
    text.match_indices(rel).any(|(at, _)| {
        let (before, after) = (&text[..at], &text[at + rel.len()..]);
        let starts = !before.ends_with(|c: char| word(c) || c == '.');
        let ends = !after.starts_with(word);
        if rel.contains(['/', '\\']) {
            return starts && ends;
        }
        // one word alone, like "lib", says nothing unless it is written as a path
        (starts && after.starts_with('/'))
            || (ends && (before.ends_with("./") || before.ends_with('=')))
    })
}

#[cfg(test)]
mod word_tests {
    use super::*;

    #[test]
    fn a_path_counts_as_a_mention_and_a_bare_word_does_not() {
        assert!(names("PYTHONPATH=tmp/lib python", "tmp/lib"));
        assert!(names("(tmp/lib)", "tmp/lib"));
        assert!(!names("tmp/library", "tmp/lib"));
        assert!(!names("mytmp/lib", "tmp/lib"));
        assert!(!names("the lib folder", "lib"));
        assert!(names("cp lib/x .", "lib"));
        assert!(names("--target ./lib", "lib"));
        assert!(names("HOME=lib", "lib"));
    }

    #[test]
    fn a_folder_is_spelled_the_way_scripts_write_it() {
        let root = Path::new("project");
        let found = spellings(root, &root.join("tmp").join("lib"));
        assert_eq!(found[0], "tmp/lib");
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::downloads::tests::{put, Project};

    #[test]
    fn a_search_that_was_cut_short_says_so() {
        let project = Project::new();
        let lib = project.path("tmp/lib");
        for i in 0..FOLDER_LIMIT {
            put(project.path(&format!("wavs/{i}.txt")), b"hello");
        }
        assert_eq!(Notes::default().used_by(&lib), "");
        put(project.path("wavs/more.txt"), b"hello");
        assert_eq!(Notes::default().used_by(&lib), UNFINISHED);
        // scripts are read first, so a pile of text does not hide them
        put(project.path("wavs/run.sh"), b"PYTHONPATH=tmp/lib python");
        assert_eq!(
            Notes::default().used_by(&lib),
            "1 file in this project uses it: wavs/run.sh"
        );
        assert!(read_notes(&project.0, 20).unfinished);
    }

    #[test]
    fn only_a_web_address_is_a_source() {
        let project = Project::new();
        put(
            project.path("n.md"),
            b"file:///Users/me/a.bin s3://x/y/b.bin http://e.org/c.bin https://e.org/d.bin?x=1/z https://e.org/x/e.bin/",
        );
        let linked = Notes::default().linked_files(&project.0);
        let mut names: Vec<_> = linked.into_keys().collect();
        names.sort();
        assert_eq!(names, ["c.bin", "d.bin"]);
    }

    #[test]
    fn mentions_name_the_files_outside_the_folder() {
        let project = Project::new();
        let model = project.path("tmp/hf/hub/models--a--b");
        put(model.join("notes.md"), b"tmp/hf");
        assert_eq!(Notes::default().used_by(&model), "");
        put(project.path("run.sh"), b"HF_HOME=tmp/hf ./go");
        assert_eq!(
            Notes::default().used_by(&model),
            "1 file in this project uses it: run.sh"
        );
        put(project.path("docs/a.md"), b"see tmp/hf/hub");
        let mut notes = Notes::default();
        assert_eq!(
            notes.used_by(&model),
            "2 files in this project use it, such as docs/a.md"
        );
        put(project.path("get.md"), b"[x](https://e.org/f/big.bin?dl=1)");
        assert_eq!(
            Notes::default().linked_files(&project.0)["big.bin"],
            "get.md"
        );
    }
}
