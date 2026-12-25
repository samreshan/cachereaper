//! Dump a scan as JSON.
//!
//!   snapshot findings ~          # findings only, shaped like `cachereaper scan --json`
//!   snapshot tree ~ out.json     # the treemap payload
//!
//! `tree` is a whole-disk scan put through the same code as the app, so the
//! frontend sees real ids, folded folders and `map_files`. The output lists what
//! is on your disk: never leave it in gui/dist for a release build.
//!
//! `findings` exists so the Rust rule engine can be diffed directly against the
//! Python CLI, which is the cross-check the plan asks for. `tree` feeds the
//! frontend during development without needing the Tauri shell built.

use cachereaper_core::folders::big_folders;
use cachereaper_core::rules::{all_findings, marker_vocabulary};
use cachereaper_core::{
    allowed_roots, analyze, build_insights, human, scan_with_options, withhold_uncleanable,
    CancellationToken, CompactTree, ScanMode, ScanOptions, PROJECT_MARKERS, SCAN_SCHEMA,
};
use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let mode = args.next().unwrap_or_else(|| "findings".into());
    let root: PathBuf = args
        .next()
        .map(PathBuf::from)
        .unwrap_or_else(cachereaper_core::guard::home);
    let out = args.next();

    // Nothing extra to skip: a dev snapshot has no permission record to consult,
    // and the scanner refuses the dialog-raising locations on its own.
    let mut markers = marker_vocabulary();
    markers.extend(PROJECT_MARKERS.iter().map(|marker| marker.to_string()));
    let scan_mode = match mode.as_str() {
        "tree" => ScanMode::Whole,
        _ => ScanMode::Cache,
    };
    let options = ScanOptions {
        markers,
        mode: scan_mode,
        ..ScanOptions::default()
    };
    let tree = match scan_with_options(&root, options) {
        Ok(t) => t,
        Err(err) => {
            eprintln!("scan failed: {err}");
            std::process::exit(1);
        }
    };
    let findings = all_findings(&tree, false);

    match mode.as_str() {
        "findings" => {
            let rows: Vec<_> = findings
                .iter()
                .map(|f| {
                    serde_json::json!({
                        "path": f.path.to_string_lossy(),
                        "rule": f.rule_id,
                        "tier": f.tier,
                        "bytes": f.size,
                        "source": f.source,
                    })
                })
                .collect();
            println!("{}", serde_json::to_string_pretty(&rows).unwrap());
        }
        "tree" => {
            let analysis = analyze(&tree, scan_mode, &CancellationToken::new());
            let mut notes = cachereaper_core::mentions::Notes::default();
            // before CompactTree gives the findings new ids
            let big_folders = big_folders(&tree, &findings, &mut notes);
            let compact = CompactTree::new(&tree, findings);
            let nodes = compact.nodes();
            let findings = compact.finding_payload(
                &allowed_roots(std::slice::from_ref(&tree.root_path)),
                &[],
                &mut notes,
            );
            let mut insights = build_insights(compact.findings(), &analysis);
            withhold_uncleanable(&mut insights, &findings);
            let doc = serde_json::json!({
                "schema": SCAN_SCHEMA,
                "scan_id": "snapshot",
                "mode": scan_mode,
                "root_path": tree.root_path.to_string_lossy(),
                "home_path": cachereaper_core::guard::home().to_string_lossy(),
                "stats": {
                    "dirs": tree.stats.dirs,
                    "files": tree.stats.files,
                    "bytes": tree.stats.bytes,
                    "unreadable": tree.stats.unreadable,
                    "elapsed_ms": tree.stats.elapsed_ms,
                    "reclaimable_bytes": tree.stats.reclaimable_bytes,
                    "allocated_reference_bytes": tree.stats.allocated_reference_bytes,
                    "logical_bytes": tree.stats.logical_bytes,
                    "shared_or_snapshot_bytes": tree.stats.shared_or_snapshot_bytes,
                    "excluded": tree.stats.excluded,
                    "unreadable_paths": tree.stats.unreadable_paths,
                    "excluded_paths": tree.stats.excluded_paths,
                    "volume_capacity": null,
                    "volume_free": null,
                },
                "findings": &findings,
                "big_folders": big_folders,
                "analysis": analysis,
                "insights": insights,
                "map_files": compact.map_files(),
                "nodes": &nodes,
            });
            let text = serde_json::to_string(&doc).unwrap();
            match out {
                Some(path) => {
                    std::fs::write(&path, &text).expect("write snapshot");
                    eprintln!(
                        "wrote {} ({}) — {} of {} nodes, {} findings, total {}",
                        path,
                        human(text.len() as u64),
                        nodes.len(),
                        tree.nodes.len(),
                        findings.len(),
                        human(tree.stats.bytes)
                    );
                }
                None => println!("{text}"),
            }
        }
        other => {
            eprintln!("unknown mode {other:?}; expected 'findings' or 'tree'");
            std::process::exit(2);
        }
    }
}
