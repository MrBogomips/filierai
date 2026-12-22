import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { readTaxonomy } from "./taxonomy.mjs";
import { COMPATIBLE_TAXONOMIES, diagnose, formatReport, satisfies } from "./doctor.mjs";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function temp() {
  const dir = mkdtempSync(join(tmpdir(), "filierai-doctor-"));
  temps.push(dir);
  return dir;
}

const ok = (stdout = "") => ({ status: 0, stdout, stderr: "" });
const fail = (stderr = "", status = 1) => ({ status, stdout: "", stderr });
const missing = () => ({ status: null, stdout: "", stderr: "", error: new Error("spawn ENOENT") });

const declaration = (name, values = {}) => ({
  name, installed: true, version: "0.10.0", status: "ok", warning: null,
  contract: "0.5", principles: "0.5", taxonomy: "0.7", ...values,
});
const absent = (name) => ({ name, installed: false, version: null, status: "not-installed", contract: null });
const SUITE = [declaration("eng-skills"), declaration("ui-skills"), declaration("sec-skills"), declaration("ops-skills")];

/** A context whose commands answer from a table: `git`, `gh` and the filierai subcommands. */
function context(answers = {}, values = {}) {
  const table = {
    "git --version": ok("git version 2.50.0\n"),
    "git rev-parse --show-toplevel": ok("/project\n"),
    "gh --version": ok("gh version 2.80.0\n"),
    "gh auth status": ok(),
    "project --help": ok("usage"),
    "project plugins --json": ok(JSON.stringify({ plugins: SUITE, warnings: [], listed: true })),
    "project check --json": ok(JSON.stringify({ passed: true, findings: [] })),
    "shell command -v filierai": ok("/usr/local/bin/filierai\n"),
    ...answers,
  };
  const exec = (command, args) => {
    const key = command === process.execPath
      ? args.slice(1).filter((a) => !a.startsWith("/")).join(" ").replace(" --root", "")
      : command === "env" ? `shell ${args.at(-1)}` : `${command} ${args.join(" ")}`;
    const answer = table[key];
    if (!answer) throw new Error(`unexpected command: ${key}`);
    return typeof answer === "function" ? answer() : answer;
  };
  const root = temp();
  mkdirSync(join(root, "filierai"));
  return { exec, pluginRoot: PLUGIN_ROOT, root, home: temp(), nodeVersion: "24.22.2", shell: "/bin/zsh", user: "someone", ...values };
}

const outcomes = (result) => Object.fromEntries(result.checks.map((check) => [check.id, check.outcome]));
const byId = (result, id) => result.checks.find((check) => check.id === id);

describe("the doctor", () => {
  it("passes when everything is in place", () => {
    const result = diagnose(context());
    assert.equal(result.passed, true);
    assert.deepEqual(Object.values(outcomes(result)).filter((o) => o !== "ok"), []);
    assert.equal(result.checks.every((check) => !check.remedy), true);
  });

  it("finds filierai on the command path of the person's own shell, started with a clean environment", () => {
    const calls = [];
    const ctx = context();
    const exec = ctx.exec;
    const result = diagnose({ ...ctx, exec: (command, args, options) => (calls.push([command, args]), exec(command, args, options)) });
    assert.equal(byId(result, "path").outcome, "ok");
    const [, args] = calls.find(([command]) => command === "env");
    assert.deepEqual([args[0], args.at(-3), args.at(-2)], ["-i", "/bin/zsh", "-ilc"]);
    assert.ok(!args.some((arg) => arg.startsWith("PATH=")), "the shell builds its own PATH");
  });

  it("proposes how to put filierai on the person's command path when it is missing", () => {
    const result = diagnose(context({ "shell command -v filierai": ok("Welcome back\n") }));
    const path = byId(result, "path");
    assert.equal(path.outcome, "warning");
    assert.match(path.detail, /not on the command path of \/bin\/zsh/);
    assert.ok(path.remedy.includes(`ln -sf "${join(PLUGIN_ROOT, "bin", "filierai")}" ~/.local/bin/filierai`));
    assert.equal(result.passed, true);
  });

  it("does not check the command path when the person's shell is not known or does not answer", () => {
    assert.match(byId(diagnose(context({}, { shell: undefined })), "path").detail, /SHELL is not set/);
    assert.match(byId(diagnose(context({ "shell command -v filierai": missing() })), "path").detail, /did not answer/);
  });

  it("refuses a Node older than 24", () => {
    const result = diagnose(context({}, { nodeVersion: "22.11.0" }));
    assert.equal(byId(result, "node").outcome, "error");
    assert.equal(result.passed, false);
  });

  it("finds a missing dependency, and does not run what needs the tool", () => {
    const result = diagnose(context({ "project --help": fail("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'yaml'", 70) }));
    const tool = byId(result, "tool");
    assert.equal(tool.outcome, "error");
    assert.match(tool.detail, /dependency is not installed/);
    assert.equal(tool.remedy, `cd "${PLUGIN_ROOT}" && npm ci --ignore-scripts`);
    assert.deepEqual([byId(result, "plugins").outcome, byId(result, "contract").outcome, byId(result, "folder").outcome],
      ["not-run", "not-run", "not-run"]);
    assert.equal(result.summary["not-run"], 3);
  });

  it("tells git missing from a folder outside a repository", () => {
    assert.equal(byId(diagnose(context({ "git --version": missing() })), "git").remedy, "install git");
    const outside = byId(diagnose(context({ "git rev-parse --show-toplevel": fail("not a git repository", 128) })), "git");
    assert.equal(outside.outcome, "error");
    assert.match(outside.remedy, /^git init /);
  });

  it("warns when gh is missing or signed out, and never repeats its output", () => {
    assert.equal(byId(diagnose(context({ "gh --version": missing() })), "gh").outcome, "warning");
    const signedOut = byId(diagnose(context({ "gh auth status": fail("You are not logged in as someone@example.com") })), "gh");
    assert.deepEqual([signedOut.outcome, signedOut.remedy], ["warning", "gh auth login"]);
    assert.doesNotMatch(JSON.stringify(signedOut), /example\.com/);
  });

  it("makes eng-skills an error and the other plugins a warning when they are absent", () => {
    const plugins = [absent("eng-skills"), absent("ui-skills"), declaration("sec-skills"), declaration("ops-skills")];
    const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: true })) }));
    assert.equal(byId(result, "plugin:eng-skills").outcome, "error");
    assert.equal(byId(result, "plugin:eng-skills").remedy, "claude plugin install eng-skills@mrbogomips");
    assert.equal(byId(result, "plugin:ui-skills").outcome, "warning");
  });

  describe("a plugin the project enables from a marketplace of its own", () => {
    const enables = (name, state, values = {}) => ({
      id: `${name}@ref`, marketplace: "ref", pin: { version: "0.10.0", ref: "v0.10.0", sha: null }, safe: true,
      state, installed: [], ...values,
    });
    const diagnosePlugins = (plugins, listed = true) =>
      diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed })) }));

    it("warns when it is enabled but not installed, with the project-scope install", () => {
      const plugins = [declaration("eng-skills"), absent("ui-skills"),
        { ...absent("sec-skills"), project: enables("sec-skills", "not-installed") }, declaration("ops-skills")];
      const sec = byId(diagnosePlugins(plugins), "plugin:sec-skills");
      assert.equal(sec.outcome, "warning");
      assert.equal(sec.detail, "the project enables sec-skills@ref (pinned at 0.10.0), which is not installed: its topics keep only their guiding question");
      assert.equal(sec.remedy, "claude plugin install sec-skills@ref --scope project");
    });

    it("warns, naming both sources, when it is installed from another marketplace", () => {
      const eng = declaration("eng-skills", { version: "0.11.0", source: "mrbogomips",
        project: enables("eng-skills", "other-source", { installed: [{ marketplace: "mrbogomips", version: "0.11.0" }] }) });
      const finding = byId(diagnosePlugins([eng, ...SUITE.slice(1)]), "plugin:eng-skills");
      assert.equal(finding.outcome, "warning");
      assert.match(finding.detail, /eng-skills@ref .* not installed; eng-skills is installed from mrbogomips 0\.11\.0 instead/);
      assert.equal(finding.remedy, "claude plugin install eng-skills@ref --scope project");
    });

    it("warns, naming both versions, when the install differs from the pin", () => {
      const eng = declaration("eng-skills", { version: "0.9.0", source: "ref",
        project: enables("eng-skills", "other-version", { installed: [{ marketplace: "ref", version: "0.9.0" }] }) });
      const finding = byId(diagnosePlugins([eng, ...SUITE.slice(1)]), "plugin:eng-skills");
      assert.equal(finding.outcome, "warning");
      assert.match(finding.detail, /installed from ref at 0\.9\.0, the project pins 0\.10\.0/);
      assert.equal(finding.remedy, "claude plugin marketplace update ref && claude plugin update eng-skills@ref --scope project");
    });

    it("keeps eng-skills an error when nothing of it is installed, and offers no command with an unsafe name", () => {
      const eng = { ...absent("eng-skills"), project: enables("eng-skills", "not-installed", { safe: false }) };
      const finding = byId(diagnosePlugins([eng, ...SUITE.slice(1)]), "plugin:eng-skills");
      assert.equal(finding.outcome, "error");
      assert.match(finding.detail, /FilierAI depends on it/);
      assert.equal(finding.remedy, undefined);
    });

    it("is ok when the project's install is there, and not run when the installs could not be listed", () => {
      const eng = declaration("eng-skills", { source: "ref", project: enables("eng-skills", "installed") });
      assert.equal(byId(diagnosePlugins([eng, ...SUITE.slice(1)]), "plugin:eng-skills").outcome, "ok");
      const unlisted = { ...absent("eng-skills"), project: enables("eng-skills", "not-installed") };
      assert.equal(byId(diagnosePlugins([unlisted, ...SUITE.slice(1)], false), "plugin:eng-skills").outcome, "not-run");
    });

    it("uses the marketplace of the install in its remedies", () => {
      const ui = declaration("ui-skills", { status: "disabled", source: "ref" });
      assert.equal(byId(diagnosePlugins([SUITE[0], ui, ...SUITE.slice(2)]), "plugin:ui-skills").remedy, "claude plugin enable ui-skills@ref");
    });

    it("updates a plugin on an earlier contract in the project's scope, and says its pin holds it back", () => {
      const ui = declaration("ui-skills", { source: "ref", contract: "0.3", taxonomy: "0.5", warning: "ui-skills declares contract 0.3, earlier than 0.4",
        project: enables("ui-skills", "installed") });
      const result = diagnosePlugins([SUITE[0], ui, ...SUITE.slice(2)]);
      const finding = byId(result, "plugin:ui-skills");
      assert.equal(finding.outcome, "warning");
      assert.match(finding.detail, /contract 0\.3, earlier than 0\.4; the project's marketplace pins it at 0\.10\.0: an update needs a new pin first/);
      assert.equal(finding.remedy, "claude plugin marketplace update ref && claude plugin update ui-skills@ref --scope project");
      assert.equal(byId(result, "contract").remedy, "claude plugin update ui-skills@ref --scope project && claude plugin update filierai@mrbogomips");
    });

    it("does not run the comparison when the project's settings cannot be read", () => {
      const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins: SUITE, listed: true, sourceProblems: [".claude/settings.json cannot be read"] })) }));
      assert.equal(byId(result, "plugin-sources").outcome, "not-run");
      assert.equal(result.passed, false);
    });

    it("proposes enabling the project's install when it is disabled", () => {
      const ui = { ...absent("ui-skills"), project: enables("ui-skills", "disabled") };
      const finding = byId(diagnosePlugins([SUITE[0], ui, ...SUITE.slice(2)]), "plugin:ui-skills");
      assert.equal(finding.outcome, "warning");
      assert.equal(finding.remedy, "claude plugin enable ui-skills@ref --scope project");
    });
  });

  it("reports plugins as not run when the installed plugins could not be listed", () => {
    const plugins = [absent("eng-skills"), absent("ui-skills"), absent("sec-skills"), absent("ops-skills")];
    const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: false })) }));
    assert.deepEqual(["plugin:eng-skills", "plugin:ops-skills", "contract"].map((id) => byId(result, id).outcome),
      ["not-run", "not-run", "not-run"]);
    assert.equal(result.passed, false);
    assert.match(formatReport(result), /not passed .* 5 not run/);
  });

  it("names disabled plugins, plugins without a declaration and unknown contracts", () => {
    const plugins = [
      declaration("eng-skills", { status: "no-declaration", contract: null }),
      declaration("ui-skills", { status: "disabled" }),
      declaration("sec-skills", { status: "unknown-contract", contract: "0.9", warning: "sec-skills declares contract 0.9" }),
      declaration("ops-skills"),
    ];
    const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: true })) }));
    assert.deepEqual(["plugin:eng-skills", "plugin:ui-skills", "plugin:sec-skills"].map((id) => byId(result, id).outcome),
      ["warning", "warning", "error"]);
    assert.equal(byId(result, "plugin:ui-skills").remedy, "claude plugin enable ui-skills@mrbogomips");
  });

  it("reads a plugin on contract 0.3 next to one on 0.4, and warns about the older one", () => {
    const older = "ui-skills declares contract 0.3, earlier than 0.4: its nodes are read through the taxonomy's replacements";
    const plugins = [
      declaration("eng-skills"),
      declaration("ui-skills", { version: "0.2.0", source: "ref", contract: "0.3", principles: "0.3", taxonomy: "0.5", warning: older }),
      absent("sec-skills"), absent("ops-skills"),
    ];
    const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: true })) }));
    assert.equal(byId(result, "plugin:eng-skills").outcome, "ok");
    const ui = byId(result, "plugin:ui-skills");
    assert.equal(ui.outcome, "warning");
    assert.match(ui.detail, /contract 0\.3, earlier than 0\.4/);
    assert.equal(ui.remedy, "claude plugin update ui-skills@ref");
    const contract = byId(result, "contract");
    assert.equal(contract.outcome, "warning");
    assert.match(contract.detail, /ui-skills declares taxonomy 0\.5, FilierAI has 0\.7/);
    assert.doesNotMatch(contract.detail, /eng-skills declares/);
    assert.equal(contract.remedy, "claude plugin update ui-skills@ref && claude plugin update filierai@mrbogomips");
    assert.equal(result.passed, true);
  });

  it("accepts plugins on contracts 0.4 and 0.5 together, with no warning about either", () => {
    const former = { contract: "0.4", taxonomy: "0.6" };
    const suites = [
      [declaration("eng-skills", { version: "0.12.0", ...former }), ...SUITE.slice(1)],
      [declaration("eng-skills", { version: "0.14.0" }), ...SUITE.slice(1).map((plugin) => ({ ...plugin, ...former }))],
    ];
    for (const plugins of suites) {
      const result = diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: true })) }));
      const ids = [...plugins.map((plugin) => `plugin:${plugin.name}`), "contract"];
      assert.deepEqual(ids.map((id) => byId(result, id).outcome), ids.map(() => "ok"));
      assert.equal(result.passed, true);
    }
  });

  it("lists its own taxonomy copy as the latest compatible one", () => {
    assert.equal(COMPATIBLE_TAXONOMIES.at(-1), readTaxonomy().version);
  });

  it("warns when a plugin declares another taxonomy, or eng-skills is outside the range", () => {
    const plugins = [declaration("eng-skills", { version: "1.2.0" }), declaration("ui-skills", { taxonomy: "0.4" }), absent("sec-skills"), absent("ops-skills")];
    const contract = byId(diagnose(context({ "project plugins --json": ok(JSON.stringify({ plugins, listed: true })) })), "contract");
    assert.equal(contract.outcome, "warning");
    assert.match(contract.detail, /ui-skills declares taxonomy 0\.4/);
    assert.match(contract.detail, /eng-skills 1\.2\.0 is outside the range/);
    assert.match(contract.remedy, /claude plugin update eng-skills@mrbogomips/);
  });

  it("finds hooks turned off by a settings file", () => {
    const ctx = context();
    mkdirSync(join(ctx.root, ".claude"));
    writeFileSync(join(ctx.root, ".claude", "settings.local.json"), JSON.stringify({ disableAllHooks: true }));
    const hooks = byId(diagnose(ctx), "hooks");
    assert.equal(hooks.outcome, "error");
    assert.match(hooks.remedy, /disableAllHooks/);
  });

  it("proposes the setup when the project has no filierai/ folder", () => {
    const ctx = context();
    rmSync(join(ctx.root, "filierai"), { recursive: true });
    assert.deepEqual(byId(diagnose(ctx), "folder"), {
      id: "folder", outcome: "warning", detail: "the project has no filierai/ folder yet", remedy: "/filierai:setup",
    });
  });

  it("takes errors and signals from filierai project check", () => {
    const findings = (levels) => ok(JSON.stringify({ findings: levels.map((level) => ({ level })) }));
    assert.equal(byId(diagnose(context({ "project check --json": findings(["error", "signal"]) })), "folder").outcome, "error");
    assert.equal(byId(diagnose(context({ "project check --json": findings(["signal"]) })), "folder").outcome, "warning");
    assert.equal(byId(diagnose(context({ "project check --json": fail("boom", 70) })), "folder").outcome, "not-run");
    const refused = byId(diagnose(context({ "project check --json": { status: 1, stdout: '{"error":"cannot read roles.md"}', stderr: "" } })), "folder");
    assert.deepEqual([refused.outcome, /cannot read roles\.md/.test(refused.detail)], ["not-run", true]);
  });
});

describe("a version range", () => {
  it("reads plain comparators", () => {
    assert.equal(satisfies("0.10.0", ">=0.9.0 <1.0.0"), true);
    assert.equal(satisfies("1.0.0", ">=0.9.0 <1.0.0"), false);
    assert.equal(satisfies("0.8.9", ">=0.9.0 <1.0.0 || >=2.0.0"), false);
    assert.equal(satisfies("2.1.0", ">=0.9.0 <1.0.0 || >=2.0.0"), true);
  });

  it("says when it cannot read a range", () => {
    assert.equal(satisfies("0.10.0", "^0.9.0"), null);
  });
});

describe("filierai doctor, run for real", () => {
  it("imports only Node's own modules, so it answers when the dependency is missing", () => {
    const source = readFileSync(join(PLUGIN_ROOT, "project", "doctor.mjs"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
    assert.ok(imports.length > 0);
    assert.deepEqual(imports.filter((name) => !name.startsWith("node:")), []);
  });

  it("finds the missing dependency in a copy of the plugin without node_modules", () => {
    const copy = temp();
    for (const part of ["bin", "project", "line", "taxonomy", "hooks", ".claude-plugin", "PRINCIPLES.md"]) {
      cpSync(join(PLUGIN_ROOT, part), join(copy, part), { recursive: true });
    }
    const root = temp();
    spawnSync("git", ["init", "-q", root]);
    mkdirSync(join(root, "filierai"));
    const result = spawnSync(process.execPath, [join(copy, "bin", "filierai"), "doctor", "--json", "--root", root], { encoding: "utf8" });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    const tool = report.checks.find((check) => check.id === "tool");
    assert.deepEqual([tool.outcome, tool.remedy], ["error", `cd "${realpathSync(copy)}" && npm ci --ignore-scripts`]);
    assert.deepEqual(["plugins", "contract", "folder"].map((id) => report.checks.find((check) => check.id === id).outcome),
      ["not-run", "not-run", "not-run"]);
  });

  it("reports what it could not run when claude and gh are not on the command path", () => {
    const bin = temp();
    const git = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    symlinkSync(git, join(bin, "git"));
    const root = temp();
    spawnSync(git, ["init", "-q", root]);
    const result = spawnSync(process.execPath, [join(PLUGIN_ROOT, "bin", "filierai"), "doctor", "--json", "--root", root], {
      encoding: "utf8",
      env: { PATH: bin, HOME: temp() },
    });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    const outcome = (id) => report.checks.find((check) => check.id === id).outcome;
    assert.deepEqual([outcome("tool"), outcome("git"), outcome("gh"), outcome("plugin:eng-skills"), outcome("contract")],
      ["ok", "ok", "warning", "not-run", "not-run"]);
    assert.equal(report.passed, false);
  });
});
