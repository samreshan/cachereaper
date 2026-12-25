"""Tests for cachereaper. Run: python3 -m unittest discover -s tests -v"""

import base64
import contextlib
import csv
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import unittest.mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import cachereaper as cr  # noqa: E402


def cand(path, rule="r", tier="low", size=0, **kw):
    return cr.Candidate(path=Path(path), rule_id=rule, tier=tier, label="", regen="",
                        size=size, **kw)


def write(path: Path, mb: int = 1):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as fh:
        fh.write(b"\0" * (mb * 1024 * 1024))


class TestFormatting(unittest.TestCase):
    def test_parse_size(self):
        self.assertEqual(cr.parse_size("0"), 0)
        self.assertEqual(cr.parse_size("512"), 512)
        self.assertEqual(cr.parse_size("10M"), 10 * 1024 ** 2)
        self.assertEqual(cr.parse_size("1.5G"), int(1.5 * 1024 ** 3))

    def test_human_roundtrip(self):
        self.assertEqual(cr.human(0), "0B")
        self.assertTrue(cr.human(1536).endswith("K"))
        self.assertTrue(cr.human(5 * 1024 ** 3).endswith("G"))


VECTORS = Path(__file__).resolve().parent / "guard_vectors.json"


def load_vectors():
    import json
    doc = json.loads(VECTORS.read_text())
    for case in doc["cases"]:
        yield case, case["path"].replace("$HOME", str(cr.HOME))


class TestPathGuards(unittest.TestCase):
    """Asserts against tests/guard_vectors.json, the same file the Rust GUI uses.

    A guard changed in one language and not the other fails here or in `cargo test`.
    """

    def test_shared_vectors(self):
        checked = 0
        for case, path in load_vectors():
            with self.subTest(path=case["path"], why=case["why"]):
                self.assertEqual(cr.path_is_protected(Path(path)), case["reason"])
            checked += 1
        self.assertGreaterEqual(checked, 35, "vector file looks truncated")

    def test_vectors_cover_both_outcomes(self):
        reasons = [case["reason"] for case, _ in load_vectors()]
        self.assertGreaterEqual(sum(1 for r in reasons if r), 20, "need blocked cases")
        self.assertGreaterEqual(sum(1 for r in reasons if not r), 10, "need allowed cases")

    def test_cloud_hint_matches_only_at_a_name_boundary(self):
        self.assertTrue(cr._looks_like_cloud_dir("OneDrive"))
        self.assertTrue(cr._looks_like_cloud_dir("OneDrive - Acme Corp"))
        self.assertTrue(cr._looks_like_cloud_dir("Google Drive"))
        self.assertFalse(cr._looks_like_cloud_dir("megaproject"))
        self.assertFalse(cr._looks_like_cloud_dir("boxes"))
        self.assertFalse(cr._looks_like_cloud_dir("dropboxer"))


class TestDeleteValidation(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.log_dir, cr.LOG_DIR = cr.LOG_DIR, self.tmp / ".cachereaper"

    def tearDown(self):
        cr.LOG_DIR = self.log_dir
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_rejects_path_outside_allowed_roots(self):
        target = self.tmp / "a" / "node_modules"
        target.mkdir(parents=True)
        c = cand(target, rule="node-modules", tier="medium")
        self.assertEqual(cr.validate_for_delete(c, [cr.HOME]), "outside allowed roots")

    def test_accepts_path_inside_allowed_roots(self):
        target = self.tmp / "a" / "node_modules"
        target.mkdir(parents=True)
        c = cand(target, rule="node-modules", tier="medium")
        self.assertEqual(cr.validate_for_delete(c, [self.tmp]), "")

    def test_rejects_when_name_changed_since_scan(self):
        target = self.tmp / "a" / "src"
        target.mkdir(parents=True)
        c = cand(target, rule="node-modules", tier="medium", expect_name="node_modules")
        self.assertEqual(cr.validate_for_delete(c, [self.tmp]), "name changed since scan")

    def test_rejects_symlink(self):
        real = self.tmp / "real"
        real.mkdir()
        link = self.tmp / "a" / "node_modules"
        link.parent.mkdir(parents=True)
        link.symlink_to(real)
        c = cand(link, rule="node-modules", tier="medium")
        self.assertEqual(cr.validate_for_delete(c, [self.tmp]), "symlink")
        cr.delete([c], dry_run=False, allowed=[self.tmp])
        self.assertTrue(real.exists(), "symlink target must survive")

    def test_rejects_vanished_path(self):
        c = cand(self.tmp / "a" / "node_modules", rule="node-modules", tier="medium")
        self.assertEqual(cr.validate_for_delete(c, [self.tmp]), "already gone")

    def test_rejects_reference_descendants_and_ancestor_deletion(self):
        reference = self.tmp / "archive"
        target = reference / "project" / "node_modules"
        target.mkdir(parents=True)
        child = cand(target, rule="node-modules", tier="medium")
        self.assertIn(
            "reference root is immutable",
            cr.validate_for_delete(child, [self.tmp], [reference]),
        )
        parent = cand(self.tmp, rule="node-modules", tier="medium", expect_name=self.tmp.name)
        self.assertIn(
            "reference root is immutable",
            cr.validate_for_delete(parent, [self.tmp], [reference]),
        )

    @unittest.skipIf(os.name == "nt", "creating symlinks may require Windows developer mode")
    def test_reference_matching_resolves_a_missing_leaf_through_symlink_parent(self):
        reference = self.tmp / "masters"
        reference.mkdir()
        alias = self.tmp / "ordinary"
        alias.symlink_to(reference, target_is_directory=True)
        self.assertEqual(
            cr.matching_reference_root(alias / "future.raw", [reference]),
            reference,
        )


class TestOnDiskSize(unittest.TestCase):
    """Sizes must reflect blocks occupied, never logical length."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_sparse_file_counts_as_the_space_it_occupies(self):
        # A sparse file behaves like an iCloud/Google Drive dataless placeholder:
        # huge st_size, ~zero st_blocks. Counting st_size inflated a real
        # ~/Library measurement from 29.9G to 704G.
        placeholder = self.tmp / "placeholder.bin"
        with placeholder.open("wb") as fh:
            fh.truncate(4 * 1024 ** 3)
        write(self.tmp / "real.bin", 1)

        size, _, files = cr.dir_stats(self.tmp)
        self.assertEqual(files, 2)
        # real.bin alone is 1 MiB; if the 4 GiB placeholder were counted this
        # would be over 4_000_000_000 rather than a little over 1 MiB.
        self.assertLess(size, 4 * 1024 ** 2, "sparse file counted at its logical size")

    def test_empty_file_is_zero_not_fallback(self):
        (self.tmp / "empty").touch()
        size, _, files = cr.dir_stats(self.tmp)
        self.assertEqual(files, 1)
        self.assertEqual(size, 0)

    def test_real_bytes_are_still_counted(self):
        write(self.tmp / "solid.bin", 4)
        size, _, _ = cr.dir_stats(self.tmp)
        self.assertGreaterEqual(size, 4 * 1024 ** 2)
        self.assertLess(size, 8 * 1024 ** 2)


class TestDedupe(unittest.TestCase):
    def test_drops_nested_candidates(self):
        kept = cr.dedupe_nested([cand("/a"), cand("/a/c"), cand("/a/c/d"), cand("/b/x")])
        self.assertEqual([str(k.path) for k in kept], ["/a", "/b/x"])

    def test_sibling_prefix_is_not_treated_as_child(self):
        # "/a-b" sorts between "/a" and "/a/c" as a plain string; it must survive
        kept = cr.dedupe_nested([cand("/a"), cand("/a-b"), cand("/a/c"), cand("/b/x")])
        self.assertEqual([str(k.path) for k in kept], ["/a", "/a-b", "/b/x"])


class TestSelection(unittest.TestCase):
    def setUp(self):
        self.groups = cr.group_by_rule([
            cand("/h/a", rule="low1", tier="low", size=10),
            cand("/h/b", rule="low1", tier="low", size=20),
            cand("/h/c", rule="med1", tier="medium", size=30),
            cand("/h/d", rule="high1", tier="high", size=40),
        ])

    def test_preselects_low_tier_only(self):
        self.assertEqual(cr._preselect(self.groups), {"/h/a", "/h/b"})

    def test_group_state_transitions(self):
        sel = cr._preselect(self.groups)
        low = next(g for g in self.groups if g["id"] == "low1")
        self.assertEqual(cr._group_state(low, sel), "all")
        cr._toggle_group(low, sel)
        self.assertEqual(cr._group_state(low, sel), "none")
        sel.add("/h/a")
        self.assertEqual(cr._group_state(low, sel), "some")

    def test_rows_expand_and_filter(self):
        rows = cr._build_rows(self.groups, {"low1"}, "")
        self.assertEqual([k for k, _, _ in rows], ["group", "item", "item", "group", "group"])
        rows = cr._build_rows(self.groups, set(), "med")
        self.assertEqual([g["id"] for _, g, _ in rows], ["med1"])


class TestArtifactDetection(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.proj = self.tmp / "demo"
        self.proj.mkdir()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def scan(self):
        return {c.rule_id: c for c in cr.discover_projects([self.tmp], 10, None)}

    def test_target_requires_cargo_or_pom(self):
        write(self.proj / "target" / "blob")
        self.assertNotIn("rust-target", self.scan())
        (self.proj / "Cargo.toml").touch()
        self.assertIn("rust-target", self.scan())

    def test_venv_requires_pyvenv_cfg(self):
        write(self.proj / ".venv" / "blob")
        self.assertNotIn("venv", self.scan())
        (self.proj / ".venv" / "pyvenv.cfg").touch()
        self.assertIn("venv", self.scan())

    def test_node_modules_claimed_and_not_descended(self):
        write(self.proj / "node_modules" / "pkg" / "node_modules" / "inner" / "blob")
        found = [c for c in cr.discover_projects([self.tmp], 10, None)
                 if c.rule_id == "node-modules"]
        self.assertEqual(len(found), 1, "must not descend into a claimed artifact")

    def test_source_dirs_are_never_claimed(self):
        write(self.proj / "src" / "main.rs")
        write(self.proj / "lib" / "thing.py")
        self.assertEqual(self.scan(), {})


@unittest.skipUnless(shutil.which("git"), "git not installed")
class TestGitignoreGating(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.proj = self.tmp / "demo"
        self.proj.mkdir()
        subprocess.run(["git", "init", "-q", str(self.proj)], check=True)
        (self.proj / ".gitignore").write_text("dist/\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_ignored_dist_is_claimed_but_tracked_build_is_not(self):
        write(self.proj / "dist" / "blob")
        write(self.proj / "build" / "blob")
        ids = {c.rule_id for c in cr.discover_projects([self.tmp], 10, None)}
        self.assertIn("dist-dir", ids)
        self.assertNotIn("build-dir", ids, "a non-ignored build/ may be source")

    def test_build_outside_any_repo_is_not_claimed(self):
        loose = self.tmp / "loose"
        write(loose / "dist" / "blob")
        ids = {c.rule_id for c in cr.discover_projects([loose], 10, None)}
        self.assertNotIn("dist-dir", ids)


class TestEndToEnd(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.old_log_dir = cr.LOG_DIR
        cr.LOG_DIR = self.tmp / ".cachereaper"
        self.proj = self.tmp / "demo"
        (self.proj / "src").mkdir(parents=True)
        (self.proj / "Cargo.toml").touch()
        (self.proj / "package.json").touch()
        (self.proj / "src" / "main.rs").touch()
        write(self.proj / "target" / "debug" / "blob", 4)
        write(self.proj / "node_modules" / "pkg" / "blob", 2)
        write(self.proj / ".venv" / "blob", 1)
        (self.proj / ".venv" / "pyvenv.cfg").touch()

    def tearDown(self):
        cr.LOG_DIR = self.old_log_dir
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_scan_measure_and_delete(self):
        cands = cr.dedupe_nested(cr.discover_projects([self.tmp], 10, None))
        cr.measure(cands, None)
        by_rule = {c.rule_id: c for c in cands}
        self.assertEqual(set(by_rule), {"rust-target", "node-modules", "venv"})
        self.assertGreater(by_rule["rust-target"].size, 3 * 1024 ** 2)
        self.assertEqual(by_rule["rust-target"].tier, "low")
        self.assertEqual(by_rule["venv"].tier, "medium")

        selected = [by_rule["rust-target"], by_rule["node-modules"]]
        freed, removed, errors = cr.delete(selected, dry_run=False, allowed=[self.tmp])

        self.assertEqual(removed, 2)
        self.assertEqual(errors, [])
        self.assertGreater(freed, 5 * 1024 ** 2)
        self.assertFalse((self.proj / "target").exists())
        self.assertFalse((self.proj / "node_modules").exists())
        self.assertTrue((self.proj / ".venv").exists(), "unselected item must survive")
        self.assertTrue((self.proj / "src" / "main.rs").exists(), "source must survive")
        self.assertTrue((self.proj / "Cargo.toml").exists())

    def test_dry_run_deletes_nothing(self):
        cands = cr.dedupe_nested(cr.discover_projects([self.tmp], 10, None))
        cr.measure(cands, None)
        freed, removed, _ = cr.delete(cands, dry_run=True, allowed=[self.tmp])
        self.assertEqual(removed, len(cands))
        self.assertGreater(freed, 0)
        self.assertTrue((self.proj / "target").exists())
        self.assertTrue((self.proj / "node_modules").exists())
        self.assertFalse(list(cr.LOG_DIR.glob("*.jsonl")), "dry runs must not create history")

    def test_delete_writes_a_log(self):
        import json
        cands = cr.dedupe_nested(cr.discover_projects([self.tmp], 10, None))
        cr.measure(cands, None)
        victim = cands[0]
        cr.delete([victim], dry_run=False, allowed=[self.tmp])

        logs = sorted(cr.LOG_DIR.glob("receipt-*.jsonl"))
        self.assertTrue(logs, "a deletion must leave an audit log")
        entries = [json.loads(line) for line in logs[-1].read_text().splitlines() if line]
        match = [e for e in entries if e.get("kind") == "item" and e["path"] == str(victim.path)]
        self.assertEqual(len(match), 1, "the deleted path must appear exactly once")
        self.assertEqual(match[0]["rule"], victim.rule_id)
        self.assertIn("regen", match[0])


class TestStaticRuleSanity(unittest.TestCase):
    def test_every_rule_has_tier_label_and_regen(self):
        for rule in cr.STATIC_RULES:
            self.assertIn(rule.tier, cr.TIER_ORDER, rule.id)
            self.assertTrue(rule.label, rule.id)
            self.assertTrue(rule.regen, rule.id)
        for name, rules in cr.ARTIFACT_RULES.items():
            for rule in rules:
                self.assertIn(rule.tier, cr.TIER_ORDER, name)
                self.assertTrue(rule.label, name)
                self.assertTrue(rule.regen, name)

    def test_ambiguous_names_are_gated(self):
        for name in ("build", "dist", "out", "obj"):
            for rule in cr.ARTIFACT_RULES[name]:
                self.assertTrue(rule.need_gitignored, f"{name}/ must be gitignore-gated")

    def test_no_rule_targets_a_protected_path(self):
        for rule in cr.STATIC_RULES:
            base = Path("/") if rule.glob.startswith("/") else cr.HOME
            probe = base / rule.glob.lstrip("/")
            self.assertEqual(cr.path_is_protected(probe), "", rule.id)


class TestNewStaticRules(unittest.TestCase):
    def rule(self, rule_id):
        return next(r for r in cr.STATIC_RULES if r.id == rule_id)

    def test_system_simulator_dyld_cache(self):
        rule = self.rule("simulator-dyld")
        self.assertEqual(rule.glob, "/Library/Developer/CoreSimulator/Caches/dyld")
        self.assertEqual((rule.tier, rule.system, rule.os), ("low", True, "macos"))

    def test_google_updater_crx_cache(self):
        rule = self.rule("google-updater-crx")
        self.assertEqual((rule.tier, rule.system, rule.os), ("low", False, "macos"))
        self.assertTrue(rule.glob.endswith("GoogleUpdater/crx_cache"))

    def test_claude_and_ndk_are_offered_but_never_preselected(self):
        claude, ndk = self.rule("claude-cache-noindex"), self.rule("android-ndk")
        self.assertEqual(claude.glob, "Library/Application Support/Claude/Cache.noindex")
        self.assertIn("quit Claude", claude.warn)
        self.assertEqual(ndk.glob, "Library/Android/sdk/ndk")
        self.assertTrue(ndk.children, "one item per version, so the one in use can stay")
        for rule in (claude, ndk):
            self.assertEqual((rule.tier, rule.system, rule.os), ("medium", False, "macos"))

    def test_static_globs_only_use_whole_component_wildcards(self):
        # The GUI's glob expander only understands `*` as an entire component;
        # `claude-*` would be looked up literally there and silently find nothing.
        for rule in cr.STATIC_RULES:
            for part in rule.glob.split("/"):
                if "*" in part or "?" in part or "[" in part:
                    self.assertEqual(part, "*", rule.id)

    def test_simulator_runtime_is_a_vendor_command_not_a_rule(self):
        commands = " ".join(cmd for _, cmd, _ in cr.TOOL_COMMANDS)
        self.assertIn("xcrun simctl runtime delete", commands)
        for rule in cr.STATIC_RULES:
            self.assertNotIn("AssetsV2", rule.glob, "SIP-protected; rm cannot remove it")

    def test_onedrive_cache_stays_behind_the_cloud_guard(self):
        cdn = cr.HOME / "Library/Application Support/OneDrive/settings/ListSync/cdn"
        self.assertIn("cloud-sync", cr.path_is_protected(cdn))
        self.assertIn("cloud-sync", cr.path_is_protected(cr.HOME / "Library/Logs/OneDrive/a.odlgz"))
        for rule in cr.STATIC_RULES:
            self.assertNotIn("OneDrive", rule.glob, rule.id)

    def test_onedrive_log_command_names_only_finished_logs(self):
        command = next(cmd for tool, cmd, _ in cr.TOOL_COMMANDS
                       if tool == "OneDrive" and "Logs" in cmd)
        self.assertEqual(re.findall(r"'([^']+)'", command), ["*.odlsent", "*.odlgz"])


class ProvenRuleCase(unittest.TestCase):
    """A temporary HOME and log dir, so nothing here sees the real machine."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.home = self.tmp / "home"
        self.home.mkdir()
        self.saved = {name: getattr(cr, name) for name in
                      ("HOME", "LOG_DIR", "CLAUDE_TMP_BASE", "APPLICATIONS", "ADOBE_SUPPORT")}
        cr.HOME = self.home
        cr.LOG_DIR = self.tmp / ".cachereaper"
        # every finder runs on each discover_proven call; none may see the real machine
        cr.CLAUDE_TMP_BASE = self.tmp / "private-tmp"
        cr.APPLICATIONS = self.tmp / "Applications"
        cr.ADOBE_SUPPORT = self.tmp / "Library" / "Application Support" / "Adobe"

    def tearDown(self):
        for name, value in self.saved.items():
            setattr(cr, name, value)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def found(self, rule_id, include_system=False):
        return {c.path for c in cr.discover_proven(include_system) if c.rule_id == rule_id}

    def validate(self, path, rule_id):
        rule = cr.PROVEN_BY_ID[rule_id]
        c = cr.Candidate(path=path, rule_id=rule.id, tier=rule.tier, label=rule.label,
                         regen=rule.regen, source="proven")
        return cr.validate_for_delete(c, [self.tmp]), c


class TestObsoleteEditorExtensions(ProvenRuleCase):
    def setUp(self):
        super().setUp()
        self.ext = self.home / ".vscode" / "extensions"
        for name in ("pub.a-1.0.0", "pub.a-1.1.0", "pub.b-2.0.0-darwin-arm64", "pub.c-0.9.0"):
            write(self.ext / name / "package.json", 0)
        (self.ext / ".obsolete").write_text(json.dumps({
            "pub.a-1.0.0": True,
            "pub.b-2.0.0-darwin-arm64": True,   # reinstalled since: extensions.json has it
            "pub.gone-0.1.0": True,             # already deleted by VS Code
            "../escape": True,
        }))
        self.write_installed("pub.a-1.1.0", "pub.b-2.0.0-darwin-arm64", "pub.c-0.9.0")

    def write_installed(self, *names):
        (self.ext / "extensions.json").write_text(json.dumps(
            [{"identifier": {"id": n.rsplit("-", 1)[0]}, "relativeLocation": n} for n in names]))

    def test_claims_only_entries_named_in_obsolete_and_not_installed(self):
        self.assertEqual(self.found("vscode-obsolete-ext"), {self.ext / "pub.a-1.0.0"})

    def test_older_looking_versions_are_not_inferred(self):
        # pub.c-0.9.0 is older than everything here and still is not claimed
        self.assertNotIn(self.ext / "pub.c-0.9.0", self.found("vscode-obsolete-ext"))

    def test_without_extensions_json_nothing_is_claimed(self):
        (self.ext / "extensions.json").unlink()
        self.assertEqual(self.found("vscode-obsolete-ext"), set())

    def test_malformed_obsolete_claims_nothing(self):
        (self.ext / ".obsolete").write_text("{not json")
        self.assertEqual(self.found("vscode-obsolete-ext"), set())

    def test_reinstall_after_scan_blocks_delete(self):
        target = self.ext / "pub.a-1.0.0"
        self.assertEqual(self.validate(target, "vscode-obsolete-ext")[0], "")
        self.write_installed("pub.a-1.0.0", "pub.a-1.1.0")
        why, c = self.validate(target, "vscode-obsolete-ext")
        self.assertIn("no longer proven", why)
        cr.delete([c], dry_run=False, allowed=[self.tmp])
        self.assertTrue(target.exists())

    def test_delete_keeps_the_current_version(self):
        cands = cr.discover_proven(False)
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual((removed, errors), (1, []))
        self.assertFalse((self.ext / "pub.a-1.0.0").exists())
        self.assertTrue((self.ext / "pub.a-1.1.0" / "package.json").exists())


@unittest.skipUnless(cr.PLATFORM == "macos", "the rule is only verified against macOS")
class TestClaudeSessionTemp(ProvenRuleCase):
    SESSION = "6b217802-85e8-4bac-9408-2790915c0050"

    def setUp(self):
        super().setUp()
        self.root = cr.CLAUDE_TMP_BASE / f"claude-{os.getuid()}"
        self.project = self.root / "-Users-someone-Programming-demo"
        self.stale = self.project / self.SESSION
        self.live = self.project / "26cdb326-4424-4cf3-ba0d-cd41bc0bc564"
        self.other = self.root / "bash-edit-diff" / "1234-5678-abcd"
        write(self.stale / "tasks" / "b1.output")
        write(self.stale / "scratchpad" / "notes.txt", 0)
        write(self.live / "tasks" / "b2.output")
        write(self.other / "blob")
        write(self.root / f"cache-break-state-{self.SESSION}.json", 0)
        for path in (self.stale, self.other, self.root / f"cache-break-state-{self.SESSION}.json"):
            self.age(path, days=cr.CLAUDE_TMP_STALE_DAYS + 1)

    @staticmethod
    def age(path, days):
        old = time.time() - days * 86400
        if path.is_file():
            os.utime(path, (old, old))
            return
        for dirpath, dirnames, filenames in os.walk(path, topdown=False):
            for name in filenames + dirnames:
                os.utime(os.path.join(dirpath, name), (old, old))
            os.utime(dirpath, (old, old))

    def test_claims_only_stale_session_folders(self):
        self.assertEqual(self.found("claude-code-tmp"), {self.stale})

    def test_a_recent_write_anywhere_inside_protects_the_session(self):
        (self.stale / "tasks" / "b1.output").write_text("still running")
        self.assertEqual(self.found("claude-code-tmp"), set())

    def test_a_symlinked_root_is_not_followed(self):
        # /tmp is shared: a claude-<uid> planted by someone else, pointing into
        # your files, must not turn them into candidates
        shutil.rmtree(self.root)
        self.root.symlink_to(self.home, target_is_directory=True)
        victim = self.home / "proj" / self.SESSION
        write(victim / "thesis.tex")
        self.age(victim, days=30)
        self.assertEqual(self.found("claude-code-tmp"), set())

    def test_temp_root_is_an_allowed_delete_root(self):
        args = cr.build_parser().parse_args(["clean", "--tier", "medium"])
        self.assertIn(self.root, cr.allowed_roots_for(args))
        c = next(c for c in cr.discover_proven(False) if c.rule_id == "claude-code-tmp")
        self.assertEqual(cr.validate_for_delete(c, cr.allowed_roots_for(args)), "")

    def test_session_woken_after_scan_is_skipped_at_delete(self):
        c = next(c for c in cr.discover_proven(False) if c.rule_id == "claude-code-tmp")
        (self.stale / "tasks" / "b3.output").write_text("resumed")
        _, removed, errors = cr.delete([c], dry_run=False, allowed=[self.tmp])
        self.assertEqual(removed, 0)
        self.assertIn("no longer proven", errors[0])
        self.assertTrue(self.stale.exists())


@unittest.skipUnless(shutil.which("git"), "git not installed")
class WorktreeCase(ProvenRuleCase):
    """A pushed repository with one linked worktree where Codex keeps them."""

    def git(self, cwd, *args):
        subprocess.run(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.com",
             "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null",
             "-c", "init.defaultBranch=main", "-C", str(cwd), *args],
            check=True, capture_output=True,
        )

    def setUp(self):
        super().setUp()
        self.origin = self.tmp / "origin.git"
        self.main = self.tmp / "repo"
        self.git(self.tmp, "init", "-q", "--bare", str(self.origin))
        self.git(self.tmp, "init", "-q", str(self.main))
        (self.main / "app.py").write_text("print('hi')\n")
        (self.main / ".gitignore").write_text("node_modules/\n")
        self.git(self.main, "add", ".")
        self.git(self.main, "commit", "-q", "-m", "init")
        self.git(self.main, "remote", "add", "origin", str(self.origin))
        self.git(self.main, "push", "-q", "origin", "HEAD:refs/heads/main")
        self.git(self.main, "fetch", "-q", "origin")
        self.wt = self.home / ".codex" / "worktrees" / "02fc" / "repo"
        self.git(self.main, "worktree", "add", "-q", "--detach", str(self.wt))
        write(self.wt / "node_modules" / "pkg" / "blob")


class TestCodexWorktrees(WorktreeCase):
    def test_clean_pushed_worktree_is_claimed(self):
        self.assertEqual(self.found("codex-worktree"), {self.wt})
        self.assertEqual(cr.PROVEN_BY_ID["codex-worktree"].tier, "high")

    def test_untracked_file_blocks_the_claim(self):
        (self.wt / "draft.md").write_text("not committed")
        self.assertEqual(self.found("codex-worktree"), set())

    def test_modified_tracked_file_blocks_the_claim(self):
        (self.wt / "app.py").write_text("print('changed')\n")
        self.assertEqual(self.found("codex-worktree"), set())

    def test_unpushed_commit_blocks_the_claim(self):
        (self.wt / "new.py").write_text("x = 1\n")
        self.git(self.wt, "add", "new.py")
        self.git(self.wt, "commit", "-q", "-m", "local only")
        self.assertEqual(self.found("codex-worktree"), set())

    def test_repo_without_a_remote_never_qualifies(self):
        self.git(self.main, "remote", "remove", "origin")
        self.assertEqual(self.found("codex-worktree"), set())

    def test_a_full_clone_is_not_a_worktree(self):
        clone = self.home / ".codex" / "worktrees" / "9308" / "clone"
        clone.parent.mkdir(parents=True)
        self.git(self.tmp, "clone", "-q", str(self.origin), str(clone))
        self.assertNotIn(clone, self.found("codex-worktree"))

    def test_removal_goes_through_git_worktree_remove(self):
        cands = [c for c in cr.discover_proven(False) if c.rule_id == "codex-worktree"]
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual((removed, errors), (1, []))
        self.assertFalse(self.wt.exists())
        listed = subprocess.run(["git", "-C", str(self.main), "worktree", "list", "--porcelain"],
                                capture_output=True, text=True, check=True).stdout
        self.assertNotIn("02fc", listed, "rm would leave the main repo listing a missing worktree")
        self.assertTrue((self.main / "app.py").exists())

    def test_edit_after_scan_is_refused_at_delete(self):
        cands = [c for c in cr.discover_proven(False) if c.rule_id == "codex-worktree"]
        (self.wt / "app.py").write_text("print('late edit')\n")
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual(removed, 0)
        self.assertIn("no longer proven", errors[0])
        self.assertEqual((self.wt / "app.py").read_text(), "print('late edit')\n")


class TestOpenFiles(unittest.TestCase):
    """A cleaner that compared lsof's paths with its own once matched nothing,
    because one list was relative and the other absolute, and deleted logs that
    were in use. Files are matched by device and inode, so no spelling matters."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.folder = self.tmp / "logs"
        self.log = self.folder / "deep" / "app.log"
        write(self.log, 0)
        self.saved = cr._lsof_output

    def tearDown(self):
        cr._lsof_output = self.saved
        shutil.rmtree(self.tmp, ignore_errors=True)

    def listing(self, *held, sentinel=True, name="n./app.log"):
        """lsof -F pfDin output in which another process holds `held`."""
        def entry(path):
            st = path.stat()
            return ["f3", f"D{st.st_dev:#x}", f"i{st.st_ino}", name]
        lines = [f"p{os.getpid()}"] + (entry(self.folder) if sentinel else ["f1", "n/dev/null"])
        lines.append(f"p{os.getpid() + 1}")
        for path in held:
            lines += entry(path)
        return "\n".join(lines) + "\n"

    @unittest.skipIf(os.name == "nt", "directories cannot be opened there")
    def test_a_held_file_is_found_whatever_lsof_calls_it(self):
        for name in ("n./app.log", "napp.log", "n/somewhere/else", "n"):
            cr._lsof_output = lambda name=name: self.listing(self.log, name=name)
            self.assertEqual(cr.why_in_use(self.folder), "a file in it is open", name)

    @unittest.skipIf(os.name == "nt", "directories cannot be opened there")
    def test_other_open_files_do_not_count(self):
        other = self.tmp / "other.log"
        write(other, 0)
        cr._lsof_output = lambda: self.listing(other)
        self.assertEqual(cr.why_in_use(self.folder), "")

    @unittest.skipIf(os.name == "nt", "directories cannot be opened there")
    def test_a_check_that_cannot_answer_counts_as_in_use(self):
        # lsof failed, said nothing, or did not list the folder this process is
        # holding open, which means its answer cannot be compared with ours
        for output in (None, "", self.listing(sentinel=False)):
            cr._lsof_output = lambda output=output: output
            self.assertEqual(cr.why_in_use(self.folder), "cannot check for open files", output)

    @unittest.skipUnless(cr.PLATFORM == "macos", "asks the real lsof")
    def test_real_lsof_sees_through_relative_and_symlinked_paths(self):
        self.assertEqual(cr.why_in_use(self.folder), "")
        alias = self.tmp / "alias"
        alias.symlink_to(self.folder, target_is_directory=True)
        holders = [("deep/app.log", self.folder), (str(alias / "deep" / "app.log"), "/"),
                   (str(self.log.resolve()), "/"), (str(self.log), "/")]
        for spelling, cwd in holders:
            with holding(spelling, cwd):
                self.assertEqual(cr.why_in_use(self.folder), "a file in it is open", spelling)
        self.assertEqual(cr.why_in_use(self.folder), "")


class holding:
    """Another process keeps `path`, opened by that very spelling, open."""

    def __init__(self, path, cwd):
        self.args = [sys.executable, "-c",
                     "import sys\nf = open(sys.argv[1], 'a')\nprint('open', flush=True)\n"
                     "sys.stdin.read()", str(path)]
        self.cwd = str(cwd)

    def __enter__(self):
        self.proc = subprocess.Popen(self.args, cwd=self.cwd, text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        if self.proc.stdout.readline() != "open\n":
            raise RuntimeError("the helper could not open the file")

    def __exit__(self, *exc):
        self.proc.communicate()


@unittest.skipUnless(cr.PLATFORM == "macos", "a macOS rule")
class TestCodexLogs(ProvenRuleCase):
    def setUp(self):
        super().setUp()
        self.root = self.home / "Library" / "Logs" / "com.openai.codex"
        self.old = self.root / "2026" / "01" / "05"
        self.today = self.root / "2026" / "01" / "20"
        self.log = self.old / "codex-desktop-1.log"
        write(self.log)
        write(self.today / "codex-desktop-2.log")
        self.age()

    def age(self):
        TestClaudeSessionTemp.age(self.old, days=cr.CODEX_LOG_IDLE_DAYS + 1)

    def test_claims_only_days_nothing_writes_to_any_more(self):
        self.assertEqual(self.found("codex-logs"), {self.old})
        self.assertEqual(cr.PROVEN_BY_ID["codex-logs"].tier, "low")

    def test_an_open_log_protects_its_day(self):
        with holding(self.log.name, self.old):
            self.assertEqual(self.found("codex-logs"), set())
        self.assertEqual(self.found("codex-logs"), {self.old})

    def test_a_log_opened_after_the_scan_is_not_deleted(self):
        cands = [c for c in cr.discover_proven(False) if c.rule_id == "codex-logs"]
        self.assertEqual(len(cands), 1)
        with holding(self.log.name, self.old):
            _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual(removed, 0)
        self.assertIn("no longer proven: a file in it is open", errors[0])
        self.assertTrue(self.log.exists())
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual((removed, errors), (1, []))
        self.assertFalse(self.old.exists())
        self.assertTrue(self.today.exists())

    def test_without_an_answer_from_lsof_nothing_is_claimed(self):
        saved, cr._lsof_output = cr._lsof_output, lambda: None
        try:
            self.assertEqual(self.found("codex-logs"), set())
        finally:
            cr._lsof_output = saved

    def test_a_scan_asks_lsof_once_however_many_days_there_are(self):
        for day in range(6, 16):
            write(self.root / "2026" / "01" / f"{day:02}" / "a.log", 0)
            TestClaudeSessionTemp.age(self.root / "2026" / "01" / f"{day:02}", days=30)
        asked, real = [], cr._lsof_output
        cr._lsof_output = lambda: asked.append(1) or real()
        try:
            with holding("a.log", self.root / "2026" / "01" / "09"):
                found = self.found("codex-logs")
        finally:
            cr._lsof_output = real
        self.assertEqual(len(asked), 1)
        self.assertEqual(len(found), 10)
        self.assertNotIn(self.root / "2026" / "01" / "09", found)

    def test_anything_but_logs_in_the_folder_blocks_the_claim(self):
        write(self.old / "session.jsonl", 0)
        self.age()
        self.assertEqual(self.found("codex-logs"), set())

    def test_only_dated_folders_with_logs_are_claimed(self):
        self.log.rename(self.root / "2026" / "loose.log")
        self.age()
        self.assertEqual(self.found("codex-logs"), set(), "an empty day frees nothing")
        write(self.root / "keep" / "01" / "05" / "a.log", 0)
        TestClaudeSessionTemp.age(self.root / "keep", days=30)
        self.assertEqual(self.found("codex-logs"), set())

    def test_a_symlinked_folder_is_not_followed(self):
        victim = self.tmp / "victim"
        shutil.move(str(self.root), str(victim))
        self.root.symlink_to(victim, target_is_directory=True)
        self.assertEqual(self.found("codex-logs"), set())


class TestAgentWorktreePackages(WorktreeCase):
    """node_modules in <repo>/.claude/worktrees/<name>, which the project walk
    does not otherwise enter."""

    RULE = "worktree-node-modules"

    def setUp(self):
        super().setUp()
        self.agent = self.main / ".claude" / "worktrees" / "feature"
        self.git(self.main, "worktree", "add", "-q", "--detach", str(self.agent))
        self.modules = self.agent / "node_modules"
        write(self.modules / "pkg" / "blob")
        (self.agent / "package.json").write_text("{}")
        (self.agent / "package-lock.json").write_text("{}")

    def claimed(self, excluded=()):
        return {c.path: c for c in cr.discover_projects([self.tmp], 6, None, excluded)
                if c.rule_id == self.RULE}

    def test_packages_of_an_agent_worktree_are_claimed(self):
        found = self.claimed()
        self.assertEqual(set(found), {self.modules})
        self.assertEqual(found[self.modules].tier, "medium")
        self.assertEqual(self.claimed([self.agent]), {})

    def test_a_worktree_named_like_a_cloud_folder_is_not_offered(self):
        cloud = self.agent.with_name("mega-menu")
        self.git(self.main, "worktree", "move", str(self.agent), str(cloud))
        self.assertTrue((cloud / "node_modules").exists())
        self.assertEqual(self.claimed(), {}, "the delete guard would refuse it")

    def test_nothing_else_under_dot_claude_is_claimed(self):
        write(self.main / ".claude" / "node_modules" / "x" / "blob")
        write(self.agent / "target" / "blob")
        (self.agent / "Cargo.toml").write_text("")
        inside = [c.path for c in cr.discover_projects([self.tmp], 6, None)
                  if ".claude" in c.path.parts]
        self.assertEqual(inside, [self.modules])

    def test_a_lockfile_and_package_json_are_both_needed(self):
        for name in ("package.json", "package-lock.json"):
            kept = (self.agent / name).read_text()
            (self.agent / name).unlink()
            self.assertEqual(self.claimed(), {}, name)
            (self.agent / name).write_text(kept)
        for name in cr.NODE_LOCKFILES:
            (self.agent / "package-lock.json").unlink(missing_ok=True)
            (self.agent / name).write_text("")
            self.assertEqual(set(self.claimed()), {self.modules}, name)
            (self.agent / name).unlink()

    def test_a_tracked_file_inside_blocks_the_claim(self):
        self.git(self.agent, "add", "-f", "node_modules/pkg/blob")
        self.assertEqual(self.claimed(), {})

    def test_a_folder_that_is_not_a_worktree_is_left_alone(self):
        (self.agent / ".git").unlink()
        self.assertEqual(self.claimed(), {})

    def test_a_link_to_the_main_checkouts_packages_is_left_alone(self):
        shared = self.main / "node_modules"
        self.modules.rename(shared)
        self.modules.symlink_to(shared, target_is_directory=True)
        self.assertEqual(self.claimed(), {})

    def test_a_file_committed_after_the_scan_blocks_the_delete(self):
        cands = list(self.claimed().values())
        self.git(self.agent, "add", "-f", "node_modules/pkg/blob")
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual(removed, 0)
        self.assertIn("git tracks files in it", errors[0])
        self.git(self.agent, "rm", "-q", "--cached", "node_modules/pkg/blob")
        _, removed, errors = cr.delete(cands, dry_run=False, allowed=[self.tmp])
        self.assertEqual((removed, errors), (1, []))
        self.assertTrue((self.agent / "package.json").exists())


class TestChatHistoryIsNeverACache(ProvenRuleCase):
    def test_no_rule_claims_a_conversation(self):
        kept = [".claude/projects/-Users-me-app/6b217802.jsonl",
                ".codex/sessions/2026/01/05/rollout.jsonl",
                ".gemini/antigravity/conversations/1.pb"]
        for name in kept:
            write(self.home / name)
            TestClaudeSessionTemp.age(self.home / name.split("/")[0], days=400)
        cands = (cr.discover_static(False) + cr.discover_proven(False)
                 + cr.discover_projects([self.home], 9, None))
        for name in kept:
            path = self.home / name
            self.assertFalse([c.path for c in cands if c.path == path or c.path in path.parents], name)


def b64sha(data):
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")


def put(path, data=b""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def install(target, name="pkg", version="1.0", installer=b"uv", files=None, command=None, pip=False):
    """What `pip install --target` leaves: the files, and a RECORD of their hashes."""
    info = f"{name}-{version}.dist-info"
    files = dict(files or {f"{name}/__init__.py": b"x = 1\n", f"{name}/lib, one.so": b"\0" * 64})
    files.update({f"{info}/METADATA": b"Name: x\n", f"{info}/INSTALLER": installer})
    rows = []
    for rel, data in files.items():
        put(target / rel, data)
        rows.append([rel, "sha256=" + b64sha(data), str(len(data))])
    if command:
        put(target / "bin" / command, b"#!python\n")
        rows.append([("../../bin/" if pip else "bin/") + command, "sha256=" + b64sha(b"#!python\n"), "9"])
    rows.append([f"{info}/RECORD", "", ""])
    with open(target / info / "RECORD", "w", newline="", encoding="utf-8") as f:
        csv.writer(f, lineterminator="\n").writerows(rows)
    return target / info


COMMIT = "0123456789abcdef0123456789abcdef01234567"


def download_model(hub, name="models--org--voice"):
    """What huggingface_hub leaves for one repo."""
    repo = hub / name
    big, small = b"weights" * 50, b'{"a": 1}'
    blobs = {hashlib.sha256(big).hexdigest(): ("model.pt", big),
             hashlib.sha1(b"blob %d\0" % len(small) + small).hexdigest(): ("sub/config.json", small)}
    for digest, (rel, data) in blobs.items():
        put(repo / "blobs" / digest, data)
        link = repo / "snapshots" / COMMIT / rel
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(os.path.relpath(repo / "blobs" / digest, link.parent))
    put(repo / "refs" / "main", COMMIT.encode())
    put(repo / ".no_exist" / COMMIT / "extra.json")
    put(repo / "trees" / f"{COMMIT}.json", b"[]")
    return repo


@unittest.skipIf(os.name == "nt", "macOS rules, and the fixtures need symlinks")
class DownloadCase(ProvenRuleCase):
    def setUp(self):
        super().setUp()
        self.saved_open = cr._files_open_elsewhere
        cr._files_open_elsewhere = lambda near: set()
        self.project = self.home / "code" / "voice"
        self.project.mkdir(parents=True)
        subprocess.run(["git", "init", "-q", str(self.project)], check=True)
        self.lib = self.project / "tmp" / "lib"
        self.hub = self.project / "tmp" / "hf" / "hub"

    def tearDown(self):
        cr._files_open_elsewhere = self.saved_open
        super().tearDown()

    def scan(self, rule_id):
        with unittest.mock.patch.object(cr, "PLATFORM", "macos"):
            return {c.path for c in cr.discover_projects([self.home], 9, None) if c.rule_id == rule_id}


class TestPackagesCopy(DownloadCase):
    RULE = "python-packages-copy"

    def why(self, path=None):
        path = path or self.lib
        return cr.packages_layout(path) or cr.packages_contents(path)

    def test_ordinary_installs_pass(self):
        install(self.lib, command="tool")                                   # uv
        install(self.lib, "other", installer=b"pip\n", command="old", pip=True)  # pip
        # setuptools carries packages of its own, with records that do not add up
        install(self.lib, "setuptools", files={
            "setuptools/__init__.py": b"", "setuptools/_vendor/wheel-1.dist-info/RECORD": b"bin/wheel,,\n"})
        put(self.lib / ".lock")
        put(self.lib / ".DS_Store", b"x")
        put(self.lib / "pkg" / "__pycache__" / "__init__.cpython-312.pyc", b"x")
        self.assertEqual(self.why(), "")
        self.assertEqual(self.scan(self.RULE), {self.lib})

    def test_cleared_and_outside_bytecode_does_not_count(self):
        info = install(self.lib)
        with open(info / "RECORD", "a", encoding="utf-8") as f:
            f.write("pkg/__pycache__/gone.cpython-312.pyc,,\n../../../Caches/x.cpython-39.pyc,,\n")
        self.assertEqual(self.why(), "")

    def test_each_of_these_refuses(self):
        def record(text):
            with open(self.info / "RECORD", "a", encoding="utf-8") as f:
                f.write(text)
        h = "sha256=" + b64sha(b"")
        cases = [
            (lambda: put(self.lib / "pkg" / "__init__.py", b"x = 2\n"), "a file does not match its checksum"),
            (lambda: put(self.lib / "notes.txt", b"mine"), "holds a file no package installed"),
            (lambda: put(self.lib / "pkg" / "__pycache__" / "mine.cpython-312.pyc"),
             "holds a file no package installed"),
            (lambda: (self.lib / "pkg" / "link").symlink_to(self.home), "holds a link"),
            (lambda: (self.lib / "pkg" / "__init__.py").unlink(), "a package file is missing"),
            (lambda: (self.info / "RECORD").unlink(), "a package has no install record"),
            (lambda: put(self.info / "RECORD", b""), "a package has no install record"),
            (lambda: (self.info / "INSTALLER").unlink(), "a package was not installed by pip or uv"),
            (lambda: put(self.info / "INSTALLER", b"conda"), "a package was not installed by pip or uv"),
            (lambda: put(self.info / "direct_url.json", b"{}"), "a package came from a folder or a link"),
            (lambda: record(f"../../secret.txt,{h},0\n"), "a package lists a file outside the folder"),
            (lambda: record(f"/etc/hosts,{h},0\n"), "a package lists a file outside the folder"),
            (lambda: record(f"../../bin/../../x,{h},0\n"), "a package lists a file outside the folder"),
            (lambda: (put(self.lib / "a.txt"), record("a.txt,,\n")), "a package file has no checksum"),
            (lambda: (put(self.lib / "a.txt"), record("a.txt,md5=abc,\n")), "a package file has no checksum"),
            (lambda: (put(self.lib / "a.txt", b"mine"), record("a.txt,sha256=,\n")),
             "a package file has no checksum"),
        ]
        for i, (spoil, reason) in enumerate(cases):
            with self.subTest(i=i, reason=reason):
                shutil.rmtree(self.lib, ignore_errors=True)
                self.info = install(self.lib)
                self.assertEqual(self.why(), "")
                spoil()
                self.assertEqual(self.why(), reason)

    def test_a_live_python_is_never_a_copy(self):
        for rel in ("py/lib/python3.14/site-packages", "x/dist-packages", "x/_vendor", "Tool.app/lib"):
            install(self.project / rel)
            self.assertEqual(self.why(self.project / rel), "part of a live Python installation", rel)
        for marker in ("pyvenv.cfg", "conda-meta/history"):
            env = self.project / marker.split("/")[0].strip(".cfg")
            put(env / marker)
            install(env / "libs")
            self.assertEqual(self.why(env / "libs"), "part of a live Python installation", marker)
        self.assertEqual(self.scan(self.RULE), set())

    def test_a_folder_holding_a_copy_and_real_work_is_not_claimed(self):
        install(self.lib)
        put(self.project / "tmp" / "best.pt", b"trained")
        self.assertEqual(self.scan(self.RULE), {self.lib})


class TestModelCopy(DownloadCase):
    RULE = "hf-model-copy"

    def why(self, path):
        return cr.hf_layout(path) or cr.hf_contents(path)

    def test_an_ordinary_download_passes(self):
        repo = download_model(self.hub)
        put(repo / ".DS_Store", b"x")
        self.assertEqual(self.why(repo), "")
        self.assertEqual(self.scan(self.RULE), {repo})

    def test_each_of_these_refuses(self):
        blob = lambda r: next(p for p in (r / "blobs").iterdir() if len(p.name) == 64)
        other = "a download does not have this file"
        cases = [
            (lambda r: put(blob(r), b"changed"), "a file does not match its checksum"),
            (lambda r: put(r / "blobs" / ("a" * 64 + ".incomplete")), "the download is not finished"),
            (lambda r: put(r / "blobs" / "notes.txt"), other),
            (lambda r: put(r / "blobs" / "deep" / ("a" * 64)), other),
            (lambda r: put(r / "refs" / "eval-notes.md", b"mine"), other),
            (lambda r: put(r / ".no_exist" / COMMIT / "notes.txt", b"mine"), other),
            (lambda r: put(r / "trees" / "notes.json", b"[]"), other),
            (lambda r: put(r / "trees" / f"{COMMIT}.json", b"mine"), other),
            (lambda r: put(r / "mine.txt"), other),
            (lambda r: put(r / "snapshots" / COMMIT / "tuned.pt", b"mine"), other),
            (lambda r: (r / "snapshots" / COMMIT / "out").symlink_to(self.home), other),
            (lambda r: shutil.rmtree(r / "snapshots"), "has no downloaded version"),
            (lambda r: self.share(blob(r)), "its files are shared with other models"),
        ]
        for i, (spoil, reason) in enumerate(cases):
            with self.subTest(i=i, reason=reason):
                shutil.rmtree(self.hub, ignore_errors=True)
                repo = download_model(self.hub)
                spoil(repo)
                self.assertEqual(self.why(repo), reason)
        self.assertEqual(self.why(self.project), "not a Hugging Face download")

    def share(self, blob):
        store = self.hub / "blobs" / "ab" / blob.name
        store.parent.mkdir(parents=True)
        blob.rename(store)
        blob.symlink_to(store)


class TestDownloadsInUse(DownloadCase):
    """The parts of the proof about the world around the folder."""

    def offered(self):
        return cr.prove_packages_copy(self.lib)

    def setUp(self):
        super().setUp()
        install(self.lib)

    def test_a_tracked_file_refuses(self):
        self.assertEqual(self.offered(), "")
        subprocess.run(["git", "-C", str(self.project), "add", "-f", "tmp/lib/pkg/__init__.py"], check=True)
        self.assertEqual(self.offered(), "git tracks files in it")

    def test_a_link_from_elsewhere_in_the_project_refuses(self):
        (self.lib.parent / "pkg").symlink_to("lib/pkg")
        self.assertEqual(self.offered(), "a link elsewhere in the project points into it")
        self.assertEqual(self.scan("python-packages-copy"), set())

    @unittest.skipUnless(cr.PLATFORM == "macos", "needs a disk that ignores case")
    def test_another_spelling_of_the_path_hides_nothing(self):
        for old, new in (("Vendor", "vendor"), ("\u00c9tude", "\u00e9tude")):
            install(self.project / old / "lib")
            subprocess.run(["git", "-C", str(self.project), "add", "-f", old], check=True)
            (self.project / old).rename(self.project / new)
            self.assertEqual(cr.prove_packages_copy(self.project / new / "lib"), "git tracks files in it")
        # reached through a link that is not in the project
        (self.home / "models").symlink_to(self.project / "vendor")
        self.assertEqual(cr.prove_packages_copy(self.home / "models" / "lib"), "git tracks files in it")
        install(self.lib)
        self.assertEqual(cr.prove_packages_copy(self.lib), "")
        (self.project / "uses").symlink_to("TMP/LIB/pkg")
        into = "a link elsewhere in the project points into it"
        self.assertEqual(cr.prove_packages_copy(self.lib), into)

        # the same disk under its other path
        (self.project / "uses").unlink()
        (self.project / "uses").symlink_to(f"/System/Volumes/Data{os.path.realpath(self.lib)}/pkg")
        self.assertEqual(cr.prove_packages_copy(self.lib), into)

        # reached through a project that links to it, from outside that project
        store, user = self.home / "store", self.home / "code" / "user"
        for repo in (store, user):
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
        install(store / "x" / "lib")
        (user / "vendor").symlink_to(store)
        self.assertEqual(cr.prove_packages_copy(user / "vendor" / "x" / "lib"), "")
        (user / "uses").symlink_to("vendor/x/lib/pkg")
        self.assertEqual(cr.prove_packages_copy(user / "vendor" / "x" / "lib"), into)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            cr.main(["explain", str(user / "vendor" / "x")])
        self.assertIn("uses links into it", out.getvalue())

    def test_a_link_search_that_hits_its_limit_refuses(self):
        with unittest.mock.patch.object(cr, "LINK_SEARCH_LIMIT", 3):
            self.assertEqual(self.offered(), "cannot check for links into it")

    def test_open_or_unknown_refuses(self):
        st = (self.lib / "pkg" / "__init__.py").stat()
        cr._files_open_elsewhere = lambda near: {(st.st_dev, st.st_ino)}
        self.assertEqual(self.offered(), "a file in it is open")
        cr._files_open_elsewhere = lambda near: None
        self.assertEqual(self.offered(), "cannot check for open files")

    def test_the_command_line_never_deletes_one(self):
        why, cand = self.validate(self.lib, "python-packages-copy")
        self.assertEqual(why, "clean it in the Mac app, which moves it to the Trash")
        freed, removed, _ = cr.delete([cand], False, [self.tmp])
        self.assertEqual((freed, removed), (0, 0))
        self.assertTrue((self.lib / "pkg" / "__init__.py").exists())


class TestChatHistoryGuard(ProvenRuleCase):
    def refuse(self, rel, rule="antigravity-backup"):
        path = self.home / rel
        return cr.validate_for_delete(cr.Candidate(path=path, rule_id=rule, tier="medium", label="",
                                                   regen="", source="static"), [self.home])

    def test_no_rule_can_delete_a_conversation(self):
        write(self.home / ".claude/projects/x/1.jsonl")
        write(self.home / ".codex/sessions/2026/1.jsonl")
        write(self.home / ".gemini/antigravity-backup/conversations/1.pb")
        write(self.home / ".gemini/plain/cache.bin")
        for inside in (".claude/projects", ".claude/projects/x", ".codex/sessions/2026",
                       ".gemini/antigravity-backup/conversations"):
            self.assertEqual(self.refuse(inside), "chat history", inside)
        for holder in (".claude", ".codex", ".gemini", ".gemini/antigravity-backup"):
            self.assertEqual(self.refuse(holder), "holds chat history", holder)
        self.assertEqual(self.refuse(".gemini/plain"), "")

    @unittest.skipUnless(cr.PLATFORM == "macos", "needs a disk that ignores case")
    def test_another_spelling_reaches_nothing(self):
        write(self.home / "dots/claude/projects/x/1.jsonl")
        write(self.home / ".codex/sessions/2026/1.jsonl")
        (self.home / ".claude").symlink_to("dots/claude")
        for inside in (".Claude/Projects/x", "dots/claude/projects/x", ".CODEX/sessions/2026"):
            self.assertEqual(self.refuse(inside), "chat history", inside)
            self.assertEqual(self.twin(inside), "chat history", inside)
        for holder in ("dots", "DOTS/claude", ".Codex"):
            self.assertEqual(self.refuse(holder), "holds chat history", holder)
            self.assertEqual(self.twin(holder), "holds chat history", holder)

    def twin(self, rel):
        """The same folder under its other path."""
        return cr.why_chat_history(Path(f"/System/Volumes/Data{os.path.realpath(self.home)}/{rel}"))

    @unittest.skipIf(os.name == "nt" or not hasattr(os, "geteuid") or os.geteuid() == 0, "needs file modes")
    def test_a_folder_that_cannot_be_read_stops_nothing_else(self):
        write(self.home / ".codex/sessions/2026/1.jsonl")
        write(self.home / ".gemini/plain/cache.bin")
        (self.home / ".codex").chmod(0)
        try:
            self.assertEqual(self.refuse(".gemini/plain"), "")
            self.assertEqual(self.refuse(".codex"), "holds chat history")
        finally:
            (self.home / ".codex").chmod(0o755)


    @unittest.skipUnless(cr.PLATFORM == "macos", "needs a disk that ignores case")
    def test_a_reference_folder_is_protected_under_any_spelling(self):
        write(self.home / "Archive/app/x")
        kept = self.home / "Archive"
        twin = Path(f"/System/Volumes/Data{os.path.realpath(kept)}")
        for path in (kept, self.home / "ARCHIVE", twin):
            self.assertEqual(cr.matching_reference_root(path / "app", [kept]), kept, path)
        self.assertEqual(cr.matching_reference_root(self.home, [kept]), kept)
        self.assertIsNone(cr.matching_reference_root(self.home / "Archive2", [kept]))


class TestExplain(DownloadCase):
    def explain(self, folder):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), unittest.mock.patch.object(cr, "PLATFORM", "macos"):
            self.assertEqual(cr.main(["explain", str(folder)]), 0)
        return out.getvalue()

    def test_parts_get_a_label_and_a_reason(self):
        install(self.lib)
        put(self.project / "tmp" / "run1" / "best.pt", b"w" * 9000)
        put(self.project / "tmp" / "env" / "pyvenv.cfg", b"x" * 9000)
        install(self.project / "tmp" / "env" / "lib" / "site-packages", files={"d/sample.csv": b"1" * 50000})
        put(self.project / "tmp" / "blob" / "data.xyz", b"x" * 9000)
        put(self.project / "README.md", b"uv pip install --target tmp/lib torch\n")
        text = self.explain(self.project / "tmp")
        for label, name in (("Can be downloaded again", "lib"), ("Probably made here", "run1"),
                            ("Can be rebuilt", "env"), ("Not sure, keep", "blob")):
            self.assertRegex(text, rf"{label}\s+\S*{name}\b")
        self.assertIn("Every file matches its checksum", text)
        self.assertIn("README.md", text)

    def test_a_search_that_was_cut_short_says_so(self):
        for i in range(cr.NOTE_FOLDER_LIMIT + 1):
            put(self.project / "wavs" / f"{i}.txt", b"hello")
        put(self.project / "tmp" / "blob" / "data.xyz", b"x" * 9000)
        self.assertIn(cr._UNFINISHED, self.explain(self.project / "tmp"))
        # scripts are read first, so a pile of text does not hide them
        put(self.project / "wavs" / "run.sh", b"cp tmp/blob/data.xyz .")
        self.assertIn("1 file in this project uses it: wavs/run.sh", self.explain(self.project / "tmp"))

    def test_only_a_web_address_is_a_source(self):
        text = "file:///Users/me/a.bin s3://x/y/b.bin http://e.org/c.bin https://e.org/d.bin?x=1/z https://e.org/x/e.bin/"
        self.assertEqual(cr._URL_FILE.findall(text), ["c.bin", "d.bin"])

    @unittest.skipUnless(cr.PLATFORM == "macos", "needs a disk that ignores case")
    def test_the_spelling_it_was_typed_in_does_not_matter(self):
        download_model(self.hub)
        put(self.project / "run.sh", b"HF_HOME=tmp/hf python")
        text = self.explain(self.project / "TMP" / "HF" / "HUB")
        self.assertIn("Can be downloaded again", text)
        self.assertIn("run.sh", text)
        with unittest.mock.patch.object(cr, "PLATFORM", "macos"):
            found = cr.discover_projects([self.project / "tmp" / "HF" / "HUB"], 9, None)
        self.assertEqual([c.rule_id for c in found], ["hf-model-copy"])

    def test_kept_by_git_comes_before_in_use(self):
        put(self.project / "tmp" / "blob" / "data.xyz", b"x" * 9000)
        subprocess.run(["git", "-C", str(self.project), "add", "-f", "tmp/blob"], check=True)
        (self.project / "current").symlink_to("tmp/blob")
        self.assertRegex(self.explain(self.project / "tmp"), r"Irreplaceable\s+blob")

    def test_a_changed_download_says_why_not(self):
        install(self.lib)
        put(self.lib / "pkg" / "__init__.py", b"mine")
        text = self.explain(self.project / "tmp")
        self.assertNotIn("Can be downloaded again", text)
        self.assertIn("a file does not match its checksum", text)

    def test_chat_history_is_irreplaceable(self):
        put(self.home / ".claude" / "projects" / "x" / "1.jsonl", b"x" * 9000)
        self.assertRegex(self.explain(self.home / ".claude"), r"Irreplaceable\s+\S*projects")


class TestSimulatorRuntimes(unittest.TestCase):
    LISTING = json.dumps({
        "AAAA": {"identifier": "AAAA", "version": "18.1", "sizeBytes": 7 * 1024 ** 3,
                 "platformIdentifier": "com.apple.platform.iphonesimulator", "deletable": True},
        "BBBB": {"identifier": "BBBB", "version": "11.0", "sizeBytes": 9 * 1024 ** 3,
                 "platformIdentifier": "com.apple.platform.watchsimulator", "deletable": True},
        "CCCC": {"identifier": "CCCC", "version": "17.0", "sizeBytes": 1, "deletable": False},
    })

    def test_lists_deletable_runtimes_largest_first(self):
        self.assertEqual(cr.parse_simulator_runtimes(self.LISTING), [
            ("BBBB", "watchsimulator 11.0", 9 * 1024 ** 3),
            ("AAAA", "iphonesimulator 18.1", 7 * 1024 ** 3)])

    def test_anything_unexpected_lists_nothing(self):
        for text in ("", "{}", "[]", "null", "not json", '{"A": 1}', '{"A": {"identifier": 5}}',
                     '{"A": {"identifier": "x; rm -rf ~", "deletable": true}}'):
            self.assertEqual(cr.parse_simulator_runtimes(text), [], text)


@unittest.skipUnless(cr.PLATFORM == "macos", "Adobe leftovers are a macOS rule")
class TestOrphanedAdobeFolders(ProvenRuleCase):
    def setUp(self):
        super().setUp()
        self.app("Adobe Illustrator 2025", "Adobe Illustrator.app", "29.0.1")
        self.app("Adobe Photoshop 2023", "Adobe Photoshop 2023.app", "24.0.0")
        for name in ("Adobe Illustrator 28", "Adobe Illustrator 29", "Adobe Photoshop 2023",
                     "Adobe Photoshop 2024", "Adobe InDesign 2020", "CEP", "SLStore",
                     "backup20240808T183841", "Adobe Desktop Common"):
            write(cr.ADOBE_SUPPORT / name / "blob", 0)

    def app(self, folder, bundle, version):
        import plistlib
        plist = cr.APPLICATIONS / folder / bundle / "Contents" / "Info.plist"
        plist.parent.mkdir(parents=True)
        with plist.open("wb") as fh:
            plistlib.dump({"CFBundleShortVersionString": version}, fh)

    def test_claims_versions_whose_app_is_gone_under_either_naming(self):
        self.assertEqual(self.found("adobe-orphaned", include_system=True), {
            cr.ADOBE_SUPPORT / "Adobe Illustrator 28",   # by major version: 29 is installed
            cr.ADOBE_SUPPORT / "Adobe Photoshop 2024",   # by year: 2023 is installed
        })

    def test_only_with_system_scope(self):
        self.assertEqual(self.found("adobe-orphaned", include_system=False), set())

    def test_naming_is_not_assumed_without_a_matching_sibling(self):
        # With no folder for the installed Illustrator 29, nothing proves that
        # Illustrator names its folders by major version.
        shutil.rmtree(cr.ADOBE_SUPPORT / "Adobe Illustrator 29")
        self.assertNotIn(cr.ADOBE_SUPPORT / "Adobe Illustrator 28",
                         self.found("adobe-orphaned", include_system=True))

    def test_product_not_installed_at_all_is_left_alone(self):
        self.assertNotIn(cr.ADOBE_SUPPORT / "Adobe InDesign 2020",
                         self.found("adobe-orphaned", include_system=True))

    def test_reinstalling_the_version_blocks_delete(self):
        target = cr.ADOBE_SUPPORT / "Adobe Illustrator 28"
        self.assertEqual(self.validate(target, "adobe-orphaned")[0], "")
        self.app("Adobe Illustrator 2024", "Adobe Illustrator.app", "28.7.1")
        self.assertIn("no longer proven", self.validate(target, "adobe-orphaned")[0])


class TestBragIntermediates(ProvenRuleCase):
    def setUp(self):
        super().setUp()
        self.out = self.home / "proj" / "brag-output-2026-09-26-221544"
        write(self.out / "brag-plan.md", 0)
        write(self.out / "share-copy.txt", 0)
        write(self.out / "launch.mp4")
        write(self.out / "work" / "frames" / "0001.png")
        write(self.out / "work" / "master_crf17.mp4")

    def scan(self):
        return {c.path: c for c in cr.discover_projects([self.home], 10, None)
                if c.rule_id == "brag-work"}

    def test_claims_work_and_never_the_finished_video(self):
        self.assertEqual(set(self.scan()), {self.out / "work"})
        _, removed, errors = cr.delete(list(self.scan().values()), dry_run=False,
                                       allowed=[self.tmp])
        self.assertEqual((removed, errors), (1, []))
        self.assertFalse((self.out / "work").exists())
        for kept in ("launch.mp4", "brag-plan.md", "share-copy.txt"):
            self.assertTrue((self.out / kept).exists(), kept)

    def test_unfinished_render_is_not_claimed(self):
        (self.out / "launch.mp4").unlink()
        self.assertEqual(self.scan(), {})

    def test_work_needs_a_brag_output_parent_and_plan(self):
        other = self.home / "proj" / "notes"
        write(other / "brag-plan.md", 0)
        write(other / "talk.mp4")
        write(other / "work" / "draft.txt")
        (self.out / "brag-plan.md").unlink()
        self.assertEqual(self.scan(), {})


class TestProvenRulesStayOutOfTheGui(unittest.TestCase):
    def test_proven_rules_are_listed_apart_from_globs_and_markers(self):
        doc = cr.rules_document()
        self.assertEqual(doc["schema"], 2, "the GUI asserts the schema number")
        proven = {r["id"] for r in doc["proven"]}
        self.assertEqual(proven, set(cr.PROVEN_BY_ID))
        # the GUI applies these lists with nothing but a glob or a marker
        self.assertFalse(proven & {r["id"] for r in doc["static"]})
        self.assertFalse(proven & {r["id"] for r in doc["artifacts"]})
        for rule in doc["proven"]:
            self.assertTrue(rule["proof"], rule["id"])

    def test_every_proven_rule_can_prove_and_be_found(self):
        for rule in cr.PROVEN_RULES:
            self.assertIn(rule.tier, cr.TIER_ORDER, rule.id)
            self.assertTrue(rule.label and rule.regen and rule.proof, rule.id)
            self.assertTrue(callable(rule.prove), rule.id)
            self.assertTrue(callable(rule.find) or rule.dir_name or rule.trash, rule.id)

    def test_generated_copy_is_current(self):
        committed = Path(__file__).resolve().parent.parent / "gui" / "rules.generated.json"
        self.assertEqual(json.loads(committed.read_text(encoding="utf-8")), cr.rules_document(),
                         "run: python3 cachereaper.py dump-rules > gui/rules.generated.json")


class TestSavedExclusions(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.old_log_dir = cr.LOG_DIR
        cr.LOG_DIR = self.tmp / ".cachereaper"
        cr.LOG_DIR.mkdir()
        self.root = self.tmp / "work"
        write(self.root / "keep" / "node_modules" / "blob")
        write(self.root / "skip" / "node_modules" / "blob")

    def tearDown(self):
        cr.LOG_DIR = self.old_log_dir
        shutil.rmtree(self.tmp, ignore_errors=True)

    def args(self, *extra):
        return cr.build_parser().parse_args([
            "scan", "--no-static", "--tier", "high", "--roots", str(self.root), *extra
        ])

    def test_global_and_session_path_exclusions_are_combined(self):
        (cr.LOG_DIR / "config.json").write_text(json.dumps({
            "global_excluded_paths": [str(self.root / "skip")],
        }))
        args = self.args("--exclude-path", str(self.root / "keep"))
        cr.apply_saved_scan_settings(args)
        self.assertEqual(cr.collect(args), [])

    def test_profile_resolves_root_and_rule_exclusions(self):
        (cr.LOG_DIR / "config.json").write_text(json.dumps({
            "global_excluded_rules": [],
            "profiles": [{"id": "p1", "name": "Work", "root": str(self.root),
                          "excluded_paths": [], "excluded_rules": ["node-modules"]}],
        }))
        args = cr.build_parser().parse_args(["scan", "--no-static", "--tier", "high", "--profile", "work"])
        cr.apply_saved_scan_settings(args)
        self.assertEqual(args.roots, [str(self.root)])
        self.assertEqual(cr.collect(args), [])

    def test_ignore_saved_exclusions_keeps_profile_root(self):
        (cr.LOG_DIR / "config.json").write_text(json.dumps({
            "reference_roots": [str(self.root / "keep")],
            "profiles": [{"id": "p1", "name": "Work", "root": str(self.root),
                          "excluded_paths": [str(self.root)], "excluded_rules": ["node-modules"]}],
        }))
        args = cr.build_parser().parse_args([
            "scan", "--no-static", "--tier", "high", "--profile", "p1", "--ignore-saved-exclusions"
        ])
        cr.apply_saved_scan_settings(args)
        self.assertEqual(len(cr.collect(args)), 2)
        self.assertEqual(args.reference_roots, [self.root / "keep"],
                         "ignore exclusions must never disable safety boundaries")

    def test_profile_and_roots_conflict(self):
        with self.assertRaises(SystemExit):
            cr.build_parser().parse_args(["scan", "--profile", "p1", "--roots", str(self.root)])

    def test_malformed_config_warns_and_falls_back(self):
        import contextlib
        import io
        (cr.LOG_DIR / "config.json").write_text("{broken")
        error = io.StringIO()
        args = self.args()
        with contextlib.redirect_stderr(error):
            cr.apply_saved_scan_settings(args)
        self.assertIn("ignoring malformed config", error.getvalue())
        self.assertEqual(len(cr.collect(args)), 2)

class TestUpdate(unittest.TestCase):
    """The update path, minus the network. Nothing here reaches GitHub: the two
    functions that do are the thin ends, and everything that decides whether a
    download is allowed to overwrite a working program is tested here."""

    def test_versions_compare_as_numbers_not_strings(self):
        self.assertGreater(cr.version_tuple("1.10.0"), cr.version_tuple("1.9.0"))
        self.assertGreater(cr.version_tuple("2.0.0"), cr.version_tuple("1.99.99"))
        self.assertEqual(cr.version_tuple("v1.4.0"), cr.version_tuple("1.4.0"))

    def test_a_prerelease_is_not_behind_the_release_it_precedes(self):
        # Otherwise an rc offers to "update" itself to the version it already is.
        self.assertEqual(cr.version_tuple("1.5.0-rc1"), cr.version_tuple("1.5.0"))

    def test_odd_versions_do_not_raise(self):
        self.assertEqual(cr.version_tuple("1.4"), (1, 4))
        self.assertEqual(cr.version_tuple("what"), (0,))

    def test_the_shipped_file_passes_its_own_download_check(self):
        source = Path(cr.__file__).read_text(encoding="utf-8")
        cr.check_downloaded(source, f"v{cr.VERSION}")

    def test_a_download_that_is_not_the_program_is_refused(self):
        real = Path(cr.__file__).read_text(encoding="utf-8")
        tag = f"v{cr.VERSION}"
        cases = {
            "an error page": "<html><body>404</body></html>",
            "a truncated file": real[:5000],
            "the wrong version": real.replace(f'VERSION = "{cr.VERSION}"', 'VERSION = "0.0.1"'),
            "mangled syntax": real.replace("def main(", "def main("[:-1] + "(("),
        }
        for why, payload in cases.items():
            with self.subTest(why):
                with self.assertRaises(Exception):
                    cr.check_downloaded(payload, tag)

    def test_replacing_keeps_the_mode_and_leaves_no_scratch_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "cachereaper"
            target.write_text("#!/usr/bin/env python3\nold\n", encoding="utf-8")
            target.chmod(0o755)

            cr.replace_self("#!/usr/bin/env python3\nnew\n", target)

            self.assertEqual(target.read_text(encoding="utf-8").strip().splitlines()[-1], "new")
            self.assertEqual(target.stat().st_mode & 0o777, 0o755)
            self.assertFalse((Path(tmp) / "cachereaper.new").exists())
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), ["cachereaper"])

    def test_update_is_the_only_command_that_can_reach_the_network(self):
        # A disk tool that phoned home on every scan would be a different tool.
        source = Path(cr.__file__).read_text(encoding="utf-8")
        before, _, after = source.partition("# updates")
        self.assertNotIn("urllib", before, "nothing before the update section may import urllib")
        self.assertNotIn("urllib", after.split("def build_parser")[1],
                         "nothing after the update section may import urllib")


if __name__ == "__main__":
    unittest.main(verbosity=2)
