//! Local cleanup receipts. Every deletion session is an append-only JSONL file
//! under `~/.cachereaper`; history never implies undo.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

pub const RECEIPT_SCHEMA: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptHeader {
    pub schema: u32,
    pub kind: String,
    pub receipt_id: String,
    pub started_at: u128,
    pub root: String,
    pub estimated_bytes: u64,
    pub free_before: Option<u64>,
    /// Only on a repeated header; see [`ReceiptStarted`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started: Option<ReceiptStarted>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptItem {
    pub schema: u32,
    pub kind: String,
    pub path: String,
    pub rule: String,
    pub tier: String,
    pub label: String,
    pub regen: String,
    pub estimated_bytes: u64,
    pub status: String,
    pub reason: String,
    /// where the Trash put it, for a folder that was moved and not deleted
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub trashed_to: String,
    /// what was in it, so it can be downloaded again
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contents: Vec<String>,
}

/// Written just before a removal starts; the `ReceiptItem` that follows says how
/// it ended. One with no item after it is a removal that was cut short. The CLI
/// and versions before 3.0 do not write these, and their receipts read as before.
///
/// It is written inside the header line, repeated. Versions before 3.0 count a
/// line of a kind they do not know as damage, and would warn about every item of
/// a perfect receipt. A header they already know is read again to no effect.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptStarted {
    pub schema: u32,
    pub kind: String,
    pub at: u128,
    pub target: String,
    pub rule: String,
    pub tier: String,
    pub label: String,
    pub regen: String,
    pub estimated_bytes: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contents: Vec<String>,
}

const CUT_SHORT: &str =
    "CacheReaper stopped while this was being removed. Part of it may already be gone.";

impl ReceiptStarted {
    pub fn new(target: &crate::guard::Target) -> Self {
        ReceiptStarted {
            schema: RECEIPT_SCHEMA,
            kind: "started".to_string(),
            at: now_millis(),
            target: target.path.to_string_lossy().into_owned(),
            rule: target.rule_id.clone(),
            tier: target.tier.clone(),
            label: target.label.clone(),
            regen: target.regen.clone(),
            estimated_bytes: target.size,
            contents: Vec::new(),
        }
    }

    /// Reported as `skipped`, like a removal that failed part way: it was not
    /// cleaned, its size is not counted, and the reason says what happened.
    fn cut_short(self) -> ReceiptItem {
        ReceiptItem {
            schema: self.schema,
            kind: "item".to_string(),
            path: self.target,
            rule: self.rule,
            tier: self.tier,
            label: self.label,
            regen: self.regen,
            estimated_bytes: self.estimated_bytes,
            status: "skipped".to_string(),
            reason: CUT_SHORT.to_string(),
            trashed_to: String::new(),
            contents: self.contents,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiptSummary {
    pub schema: u32,
    pub kind: String,
    pub finished_at: u128,
    pub removed_count: usize,
    pub skipped_count: usize,
    pub estimated_removed_bytes: u64,
    pub free_after: Option<u64>,
    pub signed_free_space_change: Option<i128>,
    pub complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Receipt {
    pub receipt_id: String,
    pub started_at: u128,
    pub root: String,
    pub estimated_bytes: u64,
    pub free_before: Option<u64>,
    pub items: Vec<ReceiptItem>,
    pub summary: Option<ReceiptSummary>,
    pub complete: bool,
    pub legacy: bool,
    pub parse_warning: Option<String>,
    #[serde(skip)]
    pub file_name: String,
}

/// Stable, action-oriented projection over every durable M3 audit format.
/// Existing receipt and quarantine files remain readable without migration.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActionHistoryItem {
    pub path: String,
    pub state: String,
    pub detail: String,
    pub logical_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActionHistoryEntry {
    pub id: String,
    pub at: u128,
    pub action: String,
    pub state: String,
    pub root: String,
    pub estimated_bytes: u64,
    pub actual_free_space_change: Option<i128>,
    pub recoverable: bool,
    pub recovery: String,
    pub warning: Option<String>,
    pub items: Vec<ActionHistoryItem>,
}

pub fn audit_dir() -> PathBuf {
    crate::guard::home().join(".cachereaper")
}

pub fn now_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

pub fn signed_free_space_change(before: Option<u64>, after: Option<u64>) -> Option<i128> {
    before
        .zip(after)
        .map(|(before, after)| after as i128 - before as i128)
}

pub fn read_history_from(dir: &Path) -> std::io::Result<Vec<Receipt>> {
    let mut receipts = Vec::new();
    if !dir.exists() {
        return Ok(receipts);
    }
    for entry in std::fs::read_dir(dir)?.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !valid_receipt_filename(name) {
            continue;
        }
        if let Some(receipt) = parse_receipt(&path, name)? {
            receipts.push(receipt);
        }
    }
    receipts.sort_by(|left, right| {
        right
            .started_at
            .cmp(&left.started_at)
            .then_with(|| right.receipt_id.cmp(&left.receipt_id))
    });
    Ok(receipts)
}

pub fn read_history() -> std::io::Result<Vec<Receipt>> {
    read_history_from(&audit_dir())
}

pub fn action_history() -> Result<Vec<ActionHistoryEntry>, String> {
    action_history_from(&audit_dir())
}

pub fn action_history_from(dir: &Path) -> Result<Vec<ActionHistoryEntry>, String> {
    let mut actions: Vec<ActionHistoryEntry> = read_history_from(dir)
        .map_err(|error| error.to_string())?
        .into_iter()
        .map(|receipt| {
            let state = if receipt.complete {
                "completed"
            } else {
                "interrupted"
            };
            // Without a summary, count what is known to be gone, not everything
            // that was going to be cleaned.
            let removed_bytes = receipt
                .items
                .iter()
                .filter(|item| item.status == "removed")
                .map(|item| item.estimated_bytes)
                .sum();
            let in_trash = receipt.items.iter().any(|item| !item.trashed_to.is_empty());
            ActionHistoryEntry {
                id: receipt.receipt_id,
                at: receipt
                    .summary
                    .as_ref()
                    .map_or(receipt.started_at, |summary| summary.finished_at),
                action: "cache-purge".to_string(),
                state: state.to_string(),
                root: receipt.root,
                estimated_bytes: receipt
                    .summary
                    .as_ref()
                    .map_or(removed_bytes, |summary| summary.estimated_removed_bytes),
                actual_free_space_change: receipt
                    .summary
                    .as_ref()
                    .and_then(|summary| summary.signed_free_space_change),
                recoverable: in_trash,
                recovery: if in_trash {
                    "Put back what is still in the Trash. The rest was deleted".to_string()
                } else {
                    "Cleanup receipts are audit records, not undo data".to_string()
                },
                warning: receipt.parse_warning,
                items: receipt
                    .items
                    .into_iter()
                    .map(|item| ActionHistoryItem {
                        path: item.path,
                        state: item.status,
                        detail: if item.reason.is_empty() {
                            item.label
                        } else {
                            item.reason
                        },
                        logical_size: item.estimated_bytes,
                    })
                    .collect(),
            }
        })
        .collect();

    actions.extend(
        crate::quarantine::list_quarantine_from(dir)?
            .into_iter()
            .map(|record| {
                let recoverable = matches!(
                    record.state.as_str(),
                    "quarantined" | "planned" | "recovery-required"
                );
                ActionHistoryEntry {
                    id: record.id,
                    at: record.at,
                    action: "quarantine".to_string(),
                    state: record.state,
                    root: record.scan_root,
                    estimated_bytes: record.logical_size,
                    actual_free_space_change: Some(0),
                    recoverable,
                    recovery: if recoverable {
                        "Restore from CacheReaper Quarantine".to_string()
                    } else {
                        "No recovery action is currently available".to_string()
                    },
                    warning: record.parse_warning,
                    items: vec![ActionHistoryItem {
                        path: record.original_path,
                        state: "file".to_string(),
                        detail: record.reason,
                        logical_size: record.logical_size,
                    }],
                }
            }),
    );
    actions.extend(
        crate::trash::list_trash_from(dir)?
            .into_iter()
            .map(|record| {
                let recoverable = matches!(record.state.as_str(), "trashed" | "recovery-required");
                ActionHistoryEntry {
                    id: record.id,
                    at: record.at,
                    action: "trash".to_string(),
                    state: record.state,
                    root: record.scan_root,
                    estimated_bytes: record.logical_size,
                    actual_free_space_change: None,
                    recoverable,
                    recovery: if recoverable {
                        "Restore with the operating system Trash".to_string()
                    } else {
                        "No recovery action is currently available".to_string()
                    },
                    warning: record.parse_warning,
                    items: vec![ActionHistoryItem {
                        path: record.original_path,
                        state: "file".to_string(),
                        detail: record.reason,
                        logical_size: record.logical_size,
                    }],
                }
            }),
    );
    actions.sort_by(|left, right| right.at.cmp(&left.at).then_with(|| right.id.cmp(&left.id)));
    Ok(actions)
}

fn parse_receipt(path: &Path, file_name: &str) -> std::io::Result<Option<Receipt>> {
    let file = std::fs::File::open(path)?;
    let mut header: Option<ReceiptHeader> = None;
    let mut items: Vec<ReceiptItem> = Vec::new();
    let mut started: Option<ReceiptStarted> = None;
    let mut summary = None;
    let mut malformed = 0usize;
    let mut legacy_started = 0u128;

    for line in BufReader::new(file).lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) else {
            malformed += 1;
            continue;
        };
        match value.get("kind").and_then(|kind| kind.as_str()) {
            Some("header") => match serde_json::from_value::<ReceiptHeader>(value) {
                Ok(mut value) => {
                    if let Some(next) = value.started.take() {
                        items.extend(started.replace(next).map(ReceiptStarted::cut_short));
                    }
                    header = Some(value);
                }
                Err(_) => malformed += 1,
            },
            Some("item") => match serde_json::from_value::<ReceiptItem>(value) {
                Ok(value) => {
                    // Its own start, unless that one never ended.
                    items.extend(
                        started
                            .take()
                            .filter(|started| started.target != value.path)
                            .map(ReceiptStarted::cut_short),
                    );
                    items.push(value);
                }
                Err(_) => malformed += 1,
            },
            Some("summary") => match serde_json::from_value(value) {
                Ok(value) => summary = Some(value),
                Err(_) => malformed += 1,
            },
            _ if value.get("path").is_some() => {
                let timestamp = value
                    .get("ts")
                    .and_then(|value| value.as_f64())
                    .map(|value| (value * 1000.0) as u128)
                    .unwrap_or(0);
                legacy_started = legacy_started.max(timestamp);
                items.push(ReceiptItem {
                    schema: 0,
                    kind: "item".to_string(),
                    path: value["path"].as_str().unwrap_or_default().to_string(),
                    rule: value["rule"].as_str().unwrap_or_default().to_string(),
                    tier: value["tier"].as_str().unwrap_or_default().to_string(),
                    label: String::new(),
                    regen: value["regen"].as_str().unwrap_or_default().to_string(),
                    estimated_bytes: value["bytes"].as_u64().unwrap_or(0),
                    status: "removed".to_string(),
                    reason: String::new(),
                    trashed_to: String::new(),
                    contents: Vec::new(),
                });
            }
            _ => malformed += 1,
        }
    }

    items.extend(started.map(ReceiptStarted::cut_short));

    if let Some(header) = header {
        let complete = summary
            .as_ref()
            .is_some_and(|value: &ReceiptSummary| value.complete);
        return Ok(Some(Receipt {
            receipt_id: header.receipt_id,
            started_at: header.started_at,
            root: header.root,
            estimated_bytes: header.estimated_bytes,
            free_before: header.free_before,
            items,
            summary,
            complete,
            legacy: false,
            parse_warning: (malformed > 0).then(|| format!("ignored {malformed} malformed lines")),
            file_name: file_name.to_string(),
        }));
    }

    if items.is_empty() && malformed == 0 {
        return Ok(None);
    }
    let id = file_name.trim_end_matches(".jsonl").to_string();
    let estimated_bytes = items.iter().map(|item| item.estimated_bytes).sum();
    Ok(Some(Receipt {
        receipt_id: id,
        started_at: legacy_started,
        root: String::new(),
        estimated_bytes,
        free_before: None,
        items,
        summary: None,
        complete: malformed == 0,
        legacy: true,
        parse_warning: (malformed > 0).then(|| format!("ignored {malformed} malformed lines")),
        file_name: file_name.to_string(),
    }))
}

pub fn valid_receipt_filename(name: &str) -> bool {
    name.ends_with(".jsonl")
        && (name.starts_with("receipt-") || name.starts_with("reap-"))
        && name
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || ".-_".contains(character))
}

pub fn delete_receipt(receipt_id: &str) -> Result<bool, String> {
    let receipt = read_history()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|receipt| receipt.receipt_id == receipt_id)
        .ok_or_else(|| "receipt not found".to_string())?;
    if !valid_receipt_filename(&receipt.file_name) {
        return Err("invalid receipt filename".to_string());
    }
    std::fs::remove_file(audit_dir().join(receipt.file_name))
        .map(|_| true)
        .map_err(|error| error.to_string())
}

pub fn clear_history() -> Result<usize, String> {
    let receipts = read_history().map_err(|error| error.to_string())?;
    let mut removed = 0;
    for receipt in receipts {
        if valid_receipt_filename(&receipt.file_name) {
            std::fs::remove_file(audit_dir().join(receipt.file_name))
                .map_err(|error| error.to_string())?;
            removed += 1;
        }
    }
    Ok(removed)
}

#[cfg(unix)]
pub fn free_space(path: &Path) -> Option<u64> {
    let output = std::process::Command::new("df")
        .args(["-Pk"])
        .arg(path)
        .output()
        .ok()?;
    let last = String::from_utf8(output.stdout)
        .ok()?
        .lines()
        .last()?
        .to_string();
    last.split_whitespace()
        .nth(3)?
        .parse::<u64>()
        .ok()
        .map(|kilobytes| kilobytes.saturating_mul(1024))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};

    static FIXTURE_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn fixture() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "cachereaper-history-{}-{}-{}",
            std::process::id(),
            now_millis(),
            FIXTURE_COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn parses_complete_truncated_and_legacy_receipts() {
        let dir = fixture();
        let mut complete = std::fs::File::create(dir.join("receipt-a.jsonl")).unwrap();
        writeln!(complete, "{}", serde_json::json!({"schema":1,"kind":"header","receipt_id":"a","started_at":2,"root":"/tmp","estimated_bytes":4,"free_before":10})).unwrap();
        writeln!(complete, "not-json").unwrap();
        writeln!(complete, "{}", serde_json::json!({"schema":1,"kind":"summary","finished_at":3,"removed_count":0,"skipped_count":0,"estimated_removed_bytes":0,"free_after":10,"signed_free_space_change":0,"complete":true})).unwrap();
        std::fs::write(dir.join("receipt-b.jsonl"), "{\"schema\":1,\"kind\":\"header\",\"receipt_id\":\"b\",\"started_at\":1,\"root\":\"/tmp\",\"estimated_bytes\":0,\"free_before\":null}\n").unwrap();
        std::fs::write(
            dir.join("reap-old.jsonl"),
            "{\"ts\":1.0,\"path\":\"/tmp/cache\",\"rule\":\"r\",\"tier\":\"low\",\"bytes\":7}\n",
        )
        .unwrap();

        let history = read_history_from(&dir).unwrap();
        assert_eq!(history.len(), 3);
        assert!(history
            .iter()
            .find(|receipt| receipt.receipt_id == "a")
            .unwrap()
            .parse_warning
            .is_some());
        assert!(
            !history
                .iter()
                .find(|receipt| receipt.receipt_id == "b")
                .unwrap()
                .complete
        );
        assert!(history.iter().find(|receipt| receipt.legacy).is_some());
        std::fs::remove_dir_all(dir).ok();
    }

    fn write_receipt(dir: &Path, lines: &[serde_json::Value]) {
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        std::fs::write(dir.join("receipt-x.jsonl"), text).unwrap();
    }

    fn header() -> serde_json::Value {
        serde_json::json!({"schema":1,"kind":"header","receipt_id":"x","started_at":2,"root":"/tmp","estimated_bytes":12,"free_before":10})
    }

    fn started(path: &str) -> serde_json::Value {
        let mut line = header();
        line["started"] = serde_json::json!({"schema":1,"kind":"started","at":3,"target":path,"rule":"r","tier":"low","label":"Cache","regen":"npm install","estimated_bytes":4});
        line
    }

    fn removed(path: &str) -> serde_json::Value {
        serde_json::json!({"schema":1,"kind":"item","path":path,"rule":"r","tier":"low","label":"Cache","regen":"npm install","estimated_bytes":4,"status":"removed","reason":""})
    }

    #[test]
    fn a_removal_that_was_cut_short_shows_in_history() {
        let dir = fixture();
        write_receipt(
            &dir,
            &[
                header(),
                started("/tmp/a"),
                removed("/tmp/a"),
                started("/tmp/b"),
            ],
        );

        let entry = &action_history_from(&dir).unwrap()[0];
        assert_eq!(entry.state, "interrupted");
        assert_eq!(entry.warning, None);
        assert_eq!(entry.estimated_bytes, 4, "only what is known to be gone");
        let items: Vec<_> = entry
            .items
            .iter()
            .map(|item| (item.path.as_str(), item.state.as_str()))
            .collect();
        assert_eq!(items, [("/tmp/a", "removed"), ("/tmp/b", "skipped")]);
        assert_eq!(entry.items[1].detail, CUT_SHORT);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_start_line_whose_end_was_lost_does_not_hide_the_next_item() {
        let dir = fixture();
        write_receipt(&dir, &[header(), started("/tmp/a"), removed("/tmp/b")]);
        let receipt = &read_history_from(&dir).unwrap()[0];
        assert_eq!(receipt.items[0].reason, CUT_SHORT);
        assert_eq!(receipt.items[1].path, "/tmp/b");
        std::fs::remove_dir_all(dir).ok();
    }

    /// What cachereaper.py and versions before 3.0 write.
    #[test]
    fn receipts_without_start_lines_read_as_before() {
        let dir = fixture();
        let summary = serde_json::json!({"schema":1,"kind":"summary","finished_at":3,"removed_count":1,"skipped_count":0,"estimated_removed_bytes":4,"free_after":14,"signed_free_space_change":4,"complete":true});
        write_receipt(&dir, &[header(), removed("/tmp/a"), summary]);
        let receipt = &read_history_from(&dir).unwrap()[0];
        assert!(receipt.complete && receipt.parse_warning.is_none());
        assert_eq!(receipt.items.len(), 1);
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn action_history_projects_every_m3_record_type_in_one_timeline() {
        let dir = fixture();
        std::fs::write(
            dir.join("receipt-one.jsonl"),
            concat!(
                "{\"schema\":1,\"kind\":\"header\",\"receipt_id\":\"one\",\"started_at\":1,\"root\":\"/tmp\",\"estimated_bytes\":4,\"free_before\":10}\n",
                "{\"schema\":1,\"kind\":\"summary\",\"finished_at\":2,\"removed_count\":0,\"skipped_count\":0,\"estimated_removed_bytes\":0,\"free_after\":10,\"signed_free_space_change\":0,\"complete\":true}\n"
            ),
        )
        .unwrap();
        std::fs::write(
            dir.join("quarantine-two.jsonl"),
            "{\"schema\":1,\"kind\":\"quarantine\",\"id\":\"two\",\"at\":3,\"state\":\"restored\",\"original_path\":\"/tmp/two\",\"quarantined_path\":\"/tmp/vault/two\",\"scan_root\":\"/tmp\",\"sha256\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"logical_size\":2}\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("trash-three.jsonl"),
            "{\"schema\":1,\"kind\":\"trash\",\"id\":\"three\",\"at\":4,\"state\":\"trashed\",\"original_path\":\"/tmp/three\",\"trashed_path\":\"/tmp/.Trash/three\",\"scan_root\":\"/tmp\",\"sha256\":\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\",\"logical_size\":3}\n",
        )
        .unwrap();

        let actions = action_history_from(&dir).unwrap();
        assert_eq!(
            actions
                .iter()
                .map(|entry| entry.action.as_str())
                .collect::<Vec<_>>(),
            vec!["trash", "quarantine", "cache-purge"]
        );
        assert!(actions[0].recoverable);
        assert!(!actions[1].recoverable);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn filename_validation_rejects_escape_attempts() {
        assert!(valid_receipt_filename("receipt-1-2-3.jsonl"));
        assert!(!valid_receipt_filename("../receipt-1.jsonl"));
        assert!(!valid_receipt_filename("config.json"));
    }

    #[test]
    fn free_space_deltas_keep_their_sign() {
        assert_eq!(signed_free_space_change(Some(10), Some(15)), Some(5));
        assert_eq!(signed_free_space_change(Some(10), Some(10)), Some(0));
        assert_eq!(signed_free_space_change(Some(15), Some(10)), Some(-5));
        assert_eq!(signed_free_space_change(None, Some(10)), None);
    }
}

#[cfg(windows)]
pub fn free_space(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(
            directory_name: *const u16,
            free_bytes_available: *mut u64,
            total_bytes: *mut u64,
            total_free_bytes: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0;
    // SAFETY: the path is NUL terminated and the output pointer is valid.
    if unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        None
    } else {
        Some(free)
    }
}
