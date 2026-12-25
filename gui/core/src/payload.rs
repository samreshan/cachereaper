//! The map as the window receives it: the scanned tree, cut down to what can be
//! seen, with every id already pointing into the smaller array.
//!
//! A scan of `/` finds around 930,000 folders. Sending all of them cost hundreds
//! of megabytes of JSON to describe tiles a fraction of a pixel wide, so folders
//! below a size floor are folded into the parent that is still shown. The parent
//! absorbs their bytes, which keeps every total exact.
//!
//! [`CompactTree`] owns the findings from the moment it is built and hands them
//! back with their ids rewritten. Insights and cleanup plans are made from those,
//! so there is one numbering outside the scanner and no way to mix the two.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};
use std::path::PathBuf;

use serde::Serialize;

use crate::insights::{Insight, InsightKind, PermittedAction};
use crate::mentions::Notes;
use crate::{can_clean, Finding, NodeState, Target, Tree, NONE};

/// A tree this small is sent whole. It costs a few megabytes and is typically
/// one project, where a 40 KB folder can be the thing someone came to look at.
const KEEP_WHOLE: usize = 20_000;
/// Smallest folder worth its own tile once a tree is being cut down.
const MIN_FLOOR: u64 = 256 * 1024;
/// The largest map is around two million pixels, so 1/60,000 of it is a tile
/// some 6px across: about the least that can be pointed at.
const FLOOR_FRACTION: u64 = 60_000;
/// The floor alone bounds how many folders sit side by side, not how deeply they
/// nest, so it is raised until the tree fits.
const MAX_NODES: usize = 40_000;
/// Folders that could not be read, or were excluded, have no size to survive the
/// floor on. The shallowest are kept; the full list is in the scan stats.
const MAX_MARKERS: usize = 1_000;
/// How many individual files the map is given to draw inside folders.
pub const MAX_MAP_FILES: usize = 3_000;

/// One folder. The keys are short because they repeat tens of thousands of times.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct NodePayload {
    /// name
    pub n: String,
    /// parent id, -1 for the root
    pub p: i64,
    /// child ids
    pub c: Vec<u32>,
    /// bytes in this folder and everything below it
    pub s: u64,
    /// bytes not covered by `c`: its own files plus the folders folded into it
    pub o: u64,
    /// files in this folder and everything below it
    pub f: u64,
    /// newest modification time below it, unix seconds
    pub m: i64,
    /// could not be read
    pub u: bool,
    /// tier, rule id and how to get it back, when a rule claims this folder
    pub t: Option<String>,
    pub r: Option<String>,
    pub g: Option<String>,
    pub x: NodeState,
    /// how many folders below this one were folded into it
    pub k: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FindingPayload {
    pub node_id: u32,
    pub rule_id: String,
    pub tier: String,
    pub label: String,
    pub regen: String,
    pub warning: String,
    pub source: String,
    pub reclaimable_size: u64,
    pub path: String,
    /// whether `purge` would accept it; false means "look, but not from here"
    pub can_clean: bool,
    /// cleaning moves it to the Trash; it is not deleted
    pub to_trash: bool,
    /// the packages or the model in a download
    pub contents: Vec<String>,
    /// who in the project mentions it: "1 file in this project uses it: run.sh"
    pub used_by: String,
}

/// One large file, for drawing inside its folder. Never a deletion target.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MapFile {
    /// id of the folder it is drawn in; its bytes are part of that folder's `o`
    pub p: u32,
    pub n: String,
    pub s: u64,
    pub m: i64,
}

pub struct CompactTree<'a> {
    tree: &'a Tree,
    findings: Vec<Finding>,
    /// compact id -> scanned id
    kept: Vec<u32>,
    /// scanned id -> compact id of the folder itself or the one it folded into
    ids: Vec<u32>,
}

impl<'a> CompactTree<'a> {
    pub fn new(tree: &'a Tree, mut findings: Vec<Finding>) -> Self {
        let keep = choose(tree, &findings);
        let mut kept = Vec::new();
        let mut ids: Vec<u32> = Vec::with_capacity(tree.nodes.len());
        // A parent always precedes its children, so its new id is already known.
        for (index, node) in tree.nodes.iter().enumerate() {
            if keep[index] {
                ids.push(kept.len() as u32);
                kept.push(index as u32);
            } else {
                ids.push(ids[node.parent as usize]);
            }
        }
        for finding in &mut findings {
            finding.node = ids[finding.node as usize];
        }
        Self {
            tree,
            findings,
            kept,
            ids,
        }
    }

    /// The findings, with `node` indexing [`Self::nodes`] and not the scan.
    pub fn findings(&self) -> &[Finding] {
        &self.findings
    }

    pub fn nodes(&self) -> Vec<NodePayload> {
        let mut nodes: Vec<NodePayload> = self
            .kept
            .iter()
            .map(|&index| {
                let node = &self.tree.nodes[index as usize];
                NodePayload {
                    n: node.name.clone(),
                    p: if node.parent == NONE {
                        -1
                    } else {
                        i64::from(self.ids[node.parent as usize])
                    },
                    c: Vec::new(),
                    s: node.total_size,
                    o: node.own_size,
                    f: node.total_files,
                    m: node.newest_mtime,
                    u: node.unreadable,
                    t: None,
                    r: None,
                    g: None,
                    x: node.state,
                    k: 0,
                }
            })
            .collect();

        for (index, node) in self.tree.nodes.iter().enumerate().skip(1) {
            let id = self.ids[index];
            if self.kept[id as usize] == index as u32 {
                let parent = nodes[id as usize].p as usize;
                nodes[parent].c.push(id);
            } else {
                nodes[id as usize].k += 1;
                nodes[id as usize].o += node.own_size;
            }
        }
        for finding in &self.findings {
            let node = &mut nodes[finding.node as usize];
            node.t = Some(finding.tier.clone());
            node.r = Some(finding.rule_id.clone());
            node.g = Some(finding.regen.clone());
        }
        nodes
    }

    /// The largest files the scan recorded, biggest first. Empty after a cache
    /// scan, which keeps no file inventory.
    pub fn map_files(&self) -> Vec<MapFile> {
        let mut largest = BinaryHeap::with_capacity(MAX_MAP_FILES + 1);
        for (index, file) in self.tree.files.iter().enumerate() {
            if file.reclaimable_size == 0 {
                continue;
            }
            largest.push(Reverse((file.reclaimable_size, index)));
            if largest.len() > MAX_MAP_FILES {
                largest.pop();
            }
        }
        // ascending `Reverse` is descending size
        largest
            .into_sorted_vec()
            .into_iter()
            .map(|Reverse((_, index))| {
                let file = &self.tree.files[index];
                MapFile {
                    p: self.ids[file.parent as usize],
                    n: file.name.clone(),
                    s: file.reclaimable_size,
                    m: file.mtime,
                }
            })
            .collect()
    }

    pub fn finding_payload(
        &self,
        allowed: &[PathBuf],
        reference_roots: &[PathBuf],
        notes: &mut Notes,
    ) -> Vec<FindingPayload> {
        self.findings
            .iter()
            .map(|finding| {
                let to_trash = crate::proven::rule(&finding.rule_id).is_some_and(|rule| rule.trash);
                let (contents, used_by) = if to_trash {
                    (
                        crate::downloads::summary(&finding.rule_id, &finding.path),
                        notes.used_by(&finding.path),
                    )
                } else {
                    Default::default()
                };
                FindingPayload {
                    to_trash,
                    contents,
                    used_by,
                    node_id: finding.node,
                    rule_id: finding.rule_id.clone(),
                    tier: finding.tier.clone(),
                    label: finding.label.clone(),
                    regen: finding.regen.clone(),
                    warning: finding.warn.clone(),
                    source: finding.source.to_string(),
                    reclaimable_size: finding.size,
                    path: finding.path.to_string_lossy().into_owned(),
                    can_clean: can_clean(&target(finding), allowed, reference_roots),
                }
            })
            .collect()
    }
}

/// Take the purge action off cache insights the app would refuse to act on, so a
/// plan made after a whole-disk scan never counts space it cannot free.
pub fn withhold_uncleanable(insights: &mut [Insight], findings: &[FindingPayload]) {
    let cleanable: HashMap<&str, bool> = findings
        .iter()
        .map(|finding| (finding.path.as_str(), finding.can_clean))
        .collect();
    for insight in insights
        .iter_mut()
        .filter(|insight| insight.kind == InsightKind::CacheArtifact)
    {
        if !insight
            .paths
            .iter()
            .all(|path| cleanable.get(path.as_str()) == Some(&true))
        {
            insight
                .permitted_actions
                .retain(|action| *action != PermittedAction::PurgeCache);
        }
    }
}

/// The request the window would send to delete this finding.
fn target(finding: &Finding) -> Target {
    Target {
        path: finding.path.clone(),
        rule_id: finding.rule_id.clone(),
        tier: finding.tier.clone(),
        expect_name: finding
            .path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        size: finding.size,
        label: finding.label.clone(),
        regen: finding.regen.clone(),
    }
}

/// Which folders keep a node of their own.
///
/// The answer always contains the parent of everything in it: a parent is never
/// smaller than its child, and findings bring their ancestors with them.
fn choose(tree: &Tree, findings: &[Finding]) -> Vec<bool> {
    let total = tree.nodes.len();
    if total <= KEEP_WHOLE {
        return vec![true; total];
    }

    let mut pinned = vec![false; total];
    pinned[0] = true;
    for finding in findings {
        let mut index = finding.node as usize;
        while !pinned[index] {
            pinned[index] = true;
            index = tree.nodes[index].parent as usize;
        }
    }

    let mut floor = MIN_FLOOR.max(tree.root().total_size / FLOOR_FRACTION);
    let keep = loop {
        let keep: Vec<bool> = tree
            .nodes
            .iter()
            .zip(&pinned)
            .map(|(node, pinned)| *pinned || node.total_size >= floor)
            .collect();
        // Past the root's own size only findings are left, and those all stay.
        if keep.iter().filter(|kept| **kept).count() <= MAX_NODES || floor > tree.root().total_size
        {
            break keep;
        }
        floor = floor.saturating_mul(2);
    };
    with_markers(tree, keep)
}

/// Add the unreadable and excluded folders whose parent is still shown.
fn with_markers(tree: &Tree, mut keep: Vec<bool>) -> Vec<bool> {
    let mut markers: Vec<usize> = (1..tree.nodes.len())
        .filter(|&index| {
            let node = &tree.nodes[index];
            !keep[index] && node.state != NodeState::Readable && keep[node.parent as usize]
        })
        .collect();
    markers.sort_by_key(|&index| tree.nodes[index].depth);
    for index in markers.into_iter().take(MAX_MARKERS) {
        keep[index] = true;
    }
    keep
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::{FileRecord, Node, ScanStats};
    use crate::{build_insights, generate_cleanup_plan, AnalysisSummary, PlanPolicy};

    /// A tree built by hand, so its shape and size are exactly what a test says.
    struct Builder {
        nodes: Vec<Node>,
        files: Vec<FileRecord>,
    }

    impl Builder {
        fn new() -> Self {
            Self {
                nodes: vec![node("disk", NONE, 0, 0)],
                files: Vec::new(),
            }
        }

        fn dir(&mut self, parent: u32, name: &str, own: u64) -> u32 {
            let id = self.nodes.len() as u32;
            let depth = self.nodes[parent as usize].depth + 1;
            self.nodes.push(node(name, parent, depth, own));
            self.nodes[parent as usize].children.push(id);
            id
        }

        fn file(&mut self, parent: u32, name: &str, size: u64) {
            self.nodes[parent as usize].own_size += size;
            self.files.push(FileRecord {
                parent,
                name: name.into(),
                reclaimable_size: size,
                logical_size: size,
                mtime: 7,
                volume_id: 0,
                file_id: 0,
                modified_ns: 0,
            });
        }

        /// Enough tiny folders to push the tree over the keep-whole limit.
        fn dust(&mut self, parent: u32) {
            for index in 0..KEEP_WHOLE {
                self.dir(parent, &format!("dust-{index}"), 100);
            }
        }

        fn build(mut self) -> Tree {
            for index in (0..self.nodes.len()).rev() {
                let node = &mut self.nodes[index];
                node.total_size += node.own_size;
                node.total_files += u64::from(node.own_files);
                let (size, files, parent) = (node.total_size, node.total_files, node.parent);
                if parent != NONE {
                    self.nodes[parent as usize].total_size += size;
                    self.nodes[parent as usize].total_files += files;
                }
            }
            Tree {
                nodes: self.nodes,
                files: self.files,
                root_path: PathBuf::from("/disk"),
                stats: ScanStats::default(),
            }
        }
    }

    fn node(name: &str, parent: u32, depth: u16, own_size: u64) -> Node {
        Node {
            name: name.into(),
            parent,
            children: Vec::new(),
            own_size,
            total_size: 0,
            own_files: 1,
            total_files: 0,
            newest_mtime: 0,
            depth,
            unreadable: false,
            state: NodeState::Readable,
            own_allocated_reference_size: 0,
            total_allocated_reference_size: 0,
            own_logical_size: 0,
            total_logical_size: 0,
            markers: Vec::new(),
        }
    }

    fn finding(tree: &Tree, node: u32) -> Finding {
        Finding {
            node,
            path: tree.path_of(node),
            rule_id: "node-modules".into(),
            tier: "low".into(),
            label: "Installed packages".into(),
            regen: "npm install".into(),
            warn: String::new(),
            size: tree.nodes[node as usize].total_size,
            source: "project",
        }
    }

    /// The invariants the window relies on, whatever was folded.
    fn check(tree: &Tree, nodes: &[NodePayload]) {
        assert_eq!(nodes[0].p, -1);
        assert_eq!(nodes[0].s, tree.root().total_size, "the total moved");
        assert_eq!(nodes[0].f, tree.root().total_files);
        for (id, node) in nodes.iter().enumerate() {
            let children: u64 = node.c.iter().map(|&child| nodes[child as usize].s).sum();
            assert_eq!(node.o + children, node.s, "{} does not add up", node.n);
            for &child in &node.c {
                assert_eq!(nodes[child as usize].p, id as i64);
            }
        }
        let folded: usize = nodes.iter().map(|node| node.k as usize).sum();
        assert_eq!(
            folded + nodes.len(),
            tree.nodes.len(),
            "folders went missing"
        );
        let linked: usize = nodes.iter().map(|node| node.c.len()).sum();
        assert_eq!(linked + 1, nodes.len(), "a node is not reachable");
    }

    fn path(nodes: &[NodePayload], id: u32) -> String {
        let mut parts = Vec::new();
        let mut id = i64::from(id);
        while id > 0 {
            parts.push(nodes[id as usize].n.as_str());
            id = nodes[id as usize].p;
        }
        parts.reverse();
        format!("/disk/{}", parts.join("/"))
    }

    #[test]
    fn a_small_scan_is_sent_whole() {
        let mut tree = Builder::new();
        let a = tree.dir(0, "a", 10);
        tree.dir(a, "tiny", 1);
        tree.dir(0, "empty", 0);
        let tree = tree.build();
        let nodes = CompactTree::new(&tree, Vec::new()).nodes();
        check(&tree, &nodes);
        assert_eq!(nodes.len(), tree.nodes.len());
        assert!(nodes.iter().all(|node| node.k == 0));
    }

    #[test]
    fn small_folders_fold_into_the_nearest_parent_still_shown() {
        let mut tree = Builder::new();
        let big = tree.dir(0, "big", MIN_FLOOR);
        let small = tree.dir(big, "small", 1_000);
        tree.dir(small, "smaller", 10);
        tree.dust(0);
        let tree = tree.build();
        let nodes = CompactTree::new(&tree, Vec::new()).nodes();
        check(&tree, &nodes);
        assert_eq!(nodes.len(), 2, "root and big");
        assert_eq!(nodes[1].n, "big");
        assert_eq!(nodes[1].o, MIN_FLOOR + 1_010);
        assert_eq!(nodes[1].k, 2);
        assert_eq!(nodes[0].k as usize, KEEP_WHOLE);
    }

    #[test]
    fn findings_survive_with_their_ancestors_and_correct_ids() {
        let mut tree = Builder::new();
        tree.dust(0);
        let home = tree.dir(0, "home", 5);
        let project = tree.dir(home, "project", 5);
        let modules = tree.dir(project, "node_modules", 5);
        tree.dir(modules, "package", 5);
        let tree = tree.build();
        let compact = CompactTree::new(&tree, vec![finding(&tree, modules)]);
        let nodes = compact.nodes();
        check(&tree, &nodes);

        let id = compact.findings()[0].node;
        assert_ne!(id, modules, "the fixture must actually renumber");
        assert_eq!(path(&nodes, id), "/disk/home/project/node_modules");
        assert_eq!(nodes[id as usize].r.as_deref(), Some("node-modules"));
        assert_eq!(nodes[id as usize].k, 1, "its contents still fold");
        assert_eq!(nodes.iter().filter(|node| node.r.is_some()).count(), 1);
        assert_eq!(
            compact.finding_payload(&[], &[], &mut Notes::default())[0].node_id,
            id
        );
    }

    /// The planner answers from the insights the shell stored, so ids have to
    /// survive finding -> insight -> plan and still index the window's array.
    #[test]
    fn insights_and_plans_carry_the_ids_the_window_holds() {
        let mut tree = Builder::new();
        tree.dust(0);
        let first = tree.dir(0, "node_modules", 5_000);
        let project = tree.dir(0, "project", 5);
        let second = tree.dir(project, "node_modules", 9_000);
        let tree = tree.build();
        let found = vec![finding(&tree, first), finding(&tree, second)];
        let compact = CompactTree::new(&tree, found);
        let nodes = compact.nodes();
        let insights = build_insights(compact.findings(), &AnalysisSummary::cache());
        let plan = generate_cleanup_plan("scan", u64::MAX, PlanPolicy::Maximum, &insights, &[]);

        assert_eq!(insights.len(), 2);
        assert_eq!(plan.actions.len(), 2);
        for (ids, paths) in insights
            .iter()
            .map(|insight| (&insight.node_ids, &insight.paths))
            .chain(
                plan.actions
                    .iter()
                    .map(|action| (&action.node_ids, &action.paths)),
            )
        {
            assert_eq!(ids.len(), 1);
            // `path` writes "/", and Windows joins with "\\".
            assert_eq!(path(&nodes, ids[0]), paths[0].replace('\\', "/"));
        }
    }

    #[test]
    fn a_plan_never_counts_what_cannot_be_cleaned() {
        let mut tree = Builder::new();
        let outside = tree.dir(0, "node_modules", 5_000);
        let tree = tree.build();
        let compact = CompactTree::new(&tree, vec![finding(&tree, outside)]);
        let findings =
            compact.finding_payload(&[PathBuf::from("/elsewhere")], &[], &mut Notes::default());
        assert!(!findings[0].can_clean);
        let mut insights = build_insights(compact.findings(), &AnalysisSummary::cache());
        withhold_uncleanable(&mut insights, &findings);
        assert_eq!(insights[0].permitted_actions, [PermittedAction::Reveal]);
        let plan = generate_cleanup_plan("scan", 1, PlanPolicy::Maximum, &insights, &[]);
        assert!(plan.actions.is_empty());
        assert_eq!(plan.estimated_reclaimable_bytes, 0);
    }

    #[test]
    fn unreadable_folders_stay_only_where_their_parent_is_shown() {
        let mut tree = Builder::new();
        tree.dust(0);
        let big = tree.dir(0, "big", MIN_FLOOR);
        let seen = tree.dir(big, "locked", 0);
        let excluded = tree.dir(0, "excluded", 0);
        let small = tree.dir(0, "small", 1);
        let unseen = tree.dir(small, "locked", 0);
        for id in [seen, unseen] {
            tree.nodes[id as usize].unreadable = true;
            tree.nodes[id as usize].state = NodeState::Unreadable;
        }
        tree.nodes[excluded as usize].state = NodeState::Excluded;
        let tree = tree.build();
        let nodes = CompactTree::new(&tree, Vec::new()).nodes();
        check(&tree, &nodes);
        let names: Vec<&str> = nodes.iter().map(|node| node.n.as_str()).collect();
        assert_eq!(names, ["disk", "big", "locked", "excluded"]);
        assert!(nodes[2].u);
        assert_eq!(nodes[3].x, NodeState::Excluded);
    }

    /// 930k folders is what a real `/` scan returned.
    #[test]
    fn a_whole_disk_fits_the_budget() {
        let mut tree = Builder::new();
        let mut seed = 1u64;
        // every folder over the first floor, nested, so only raising it can help
        for index in 0..930_000u32 {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let parent = (seed >> 33) as u32 % (index + 1);
            tree.dir(parent, "d", (seed >> 40) % 400_000);
        }
        let tree = tree.build();
        let deep = finding(&tree, 929_999);
        let expected = tree.path_of(929_999);
        let compact = CompactTree::new(&tree, vec![deep]);
        let nodes = compact.nodes();
        check(&tree, &nodes);
        assert!(nodes.len() <= MAX_NODES + 100, "{} nodes", nodes.len());
        assert!(nodes.len() > 5_000, "cut too far: {}", nodes.len());
        assert_eq!(
            PathBuf::from(path(&nodes, compact.findings()[0].node)),
            expected
        );
    }

    #[test]
    fn map_files_are_the_largest_and_sit_in_a_folder_that_exists() {
        let mut tree = Builder::new();
        tree.dust(0);
        let big = tree.dir(0, "big", 0);
        let folded = tree.dir(big, "folded", 0);
        tree.file(big, "movie", MIN_FLOOR * 4);
        tree.file(folded, "clip", 900);
        tree.file(big, "placeholder", 0);
        for index in 0..MAX_MAP_FILES {
            tree.file(big, &format!("f{index}"), 1 + index as u64 % 800);
        }
        let tree = tree.build();
        let compact = CompactTree::new(&tree, Vec::new());
        let nodes = compact.nodes();
        let files = compact.map_files();

        assert_eq!(files.len(), MAX_MAP_FILES);
        assert_eq!((files[0].n.as_str(), files[0].m), ("movie", 7));
        assert_eq!(files[1].n, "clip");
        assert_eq!(nodes[files[1].p as usize].n, "big", "drawn where it folded");
        assert!(files.windows(2).all(|pair| pair[0].s >= pair[1].s));
        assert!(files.iter().all(|file| file.s > 0));
        for (id, node) in nodes.iter().enumerate() {
            let inside: u64 = files
                .iter()
                .filter(|file| file.p == id as u32)
                .map(|file| file.s)
                .sum();
            assert!(inside <= node.o, "files overflow {}", node.n);
        }
    }

    #[test]
    fn a_cache_scan_has_no_map_files() {
        let mut tree = Builder::new();
        tree.dir(0, "a", 10);
        let tree = tree.build();
        assert!(CompactTree::new(&tree, Vec::new()).map_files().is_empty());
    }
}
