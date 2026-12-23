// Every cleanup rule must have a section and a readable title.
import fs from "node:fs";
import {
  appNameFromPath, findingName, groupByRule, groupOf, GROUP_IDS, RULE_INFO, ruleTitle, summarizeGroups, tierInfo,
} from "../dist/core/groups.js";
import { human, signed, sizeParts, tildify } from "../dist/core/format.js";

let checks = 0;
let failures = 0;
const ok = (value, label) => { checks += 1; if (!value) { failures += 1; console.error(`  FAIL  ${label}`); } };

const rules = JSON.parse(fs.readFileSync(new URL("../rules.generated.json", import.meta.url), "utf8"));
const all = [...rules.static, ...rules.artifacts, ...rules.proven];
const ids = new Set(all.map((rule) => rule.id));
ok(ids.size > 100, "the generated rules were read");
for (const id of ids) {
  ok(Object.hasOwn(RULE_INFO, id), `rule ${id} has an entry in core/groups.js`);
  ok(GROUP_IDS.includes(groupOf(id)), `rule ${id} has a known section`);
  ok(ruleTitle(id).length > 2 && ruleTitle(id) !== id, `rule ${id} has a readable title`);
}
for (const id of Object.keys(RULE_INFO)) ok(ids.has(id), `${id} is still a real rule`);
for (const id of GROUP_IDS) ok([...ids].some((rule) => groupOf(rule) === id), `section ${id} is used`);

ok(groupOf("made-up-rule") === "system", "unknown rules fall back to System");
ok(groupOf("constructor") === "system" && groupOf(undefined) === "system", "odd ids cannot reach the prototype");
ok(ruleTitle("made-up-rule") === "Made up rule", "unknown rules get words from the id");
ok(ruleTitle("made-up-rule", "tool scratch files") === "Tool scratch files", "unknown rules prefer the backend label");
ok(ruleTitle(undefined) === "Other", "a missing id still has a title");

ok(appNameFromPath("/Users/you/Library/Application Support/Slack/Cache") === "Slack", "app from Application Support");
ok(appNameFromPath("/Users/you/Library/Caches/com.spotify.client") === "Spotify", "app from a bundle id");
ok(appNameFromPath("/Users/you/Library/Application Support/Google/Chrome/Default/Cache") === "Google Chrome", "app under a vendor folder");
ok(appNameFromPath("C:\\Users\\you\\AppData\\Local\\Discord\\Cache") === "Discord", "app on Windows");
ok(findingName({ rule_id: "node-modules", path: "/Users/you/Projects/harbor/node_modules" }) === "harbor", "project artifacts are named after the project");
ok(findingName({ rule_id: "npm-cache", path: "/Users/you/.npm/_cacache" }) === "npm cache", "tool caches use the rule title");

ok(tierInfo("medium", ["cannot be undone"]).label === "Can't undo" && tierInfo("medium", ["cannot be undone", "npm install"]).label === "Reinstall" && tierInfo("medium", ["npm install"]).label === "Reinstall", "only what never comes back is called Can't undo");
ok(/gone for good/.test(tierInfo("medium", ["cannot be undone", "npm install"]).hint), "a mixed group explains itself");

const findings = [
  { node_id: 1, rule_id: "npm-cache", tier: "low", reclaimable_size: 10, path: "/a" },
  { node_id: 2, rule_id: "node-modules", tier: "medium", reclaimable_size: 20, path: "/b" },
  { node_id: 3, rule_id: "node-modules", tier: "medium", reclaimable_size: 30, path: "/c" },
  { node_id: 4, rule_id: "app-cache", tier: "low", reclaimable_size: 5, path: "/d", can_clean: false },
];
const groups = summarizeGroups(findings);
ok(groups.developer.bytes === 60 && groups.safe === 10 && groups.total === 60, "totals add up");
ok(groups.apps.bytes === 0 && groups.apps.reviewOnlyBytes === 5 && groups.apps.count === 1, "review-only findings are listed but not counted as cleanable");
const byRule = groupByRule(findings);
ok(byRule[0].ruleId === "node-modules" && byRule[0].bytes === 50 && byRule[0].findings[0].node_id === 3, "rules and findings sort by size");

ok(human(0) === "0 bytes" && human(1) === "1 byte" && human(4.2 * 2 ** 30) === "4.2 GB" && human(2 ** 20 - 1) === "1 MB", "sizes read well");
ok(sizeParts(312 * 2 ** 30).value === "312" && signed(-(2 ** 30)) === "−1.0 GB", "large and signed sizes");
ok(tildify("/Users/you/x", "/Users/you") === "~/x" && tildify("/Users/younger", "/Users/you") === "/Users/younger", "home shortens only on a boundary");

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
