import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { latestTag, report, run, UPDATE } from "./version.mjs";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(PLUGIN_ROOT, "bin", "filierai");
const INSTALLED = JSON.parse(readFileSync(resolve(PLUGIN_ROOT, ".claude-plugin", "plugin.json"), "utf8")).version;

const tags = (...versions) => ({
  status: 0,
  stderr: "",
  stdout: versions.flatMap((v) => [`aaa\trefs/tags/filierai--v${v}`, `bbb\trefs/tags/filierai--v${v}^{}`]).join("\n"),
});

function capture(argv, overrides) {
  const out = [];
  const err = [];
  const status = run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, overrides);
  return { status, stdout: out.join(""), stderr: err.join("") };
}

describe("latestTag", () => {
  it("takes the highest version by number, not by text", () => {
    assert.equal(latestTag(tags("0.2.0", "0.10.0", "0.9.1").stdout), "0.10.0");
  });

  it("ignores peeled refs, other tags and prereleases", () => {
    const output = "a\trefs/tags/filierai--v0.3.0^{}\nb\trefs/tags/eng-skills--v9.0.0\nc\trefs/tags/filierai--v1.0.0-rc.1";
    assert.equal(latestTag(output), null);
  });
});

describe("report", () => {
  it("says the installed version is the latest", () => {
    assert.deepEqual(report("0.4.0", tags("0.3.0", "0.4.0")), {
      installed: "0.4.0", latest: "0.4.0", state: "latest", message: "FilierAI 0.4.0 is installed: it is the latest release.",
    });
  });

  it("names the newer release and the command that updates", () => {
    const result = report("0.3.0", tags("0.3.0", "0.4.0"));
    assert.equal(result.state, "outdated");
    assert.equal(result.message, `FilierAI 0.3.0 is installed; the latest release is 0.4.0. To update it: ${UPDATE}`);
  });

  it("says when the installed version is newer than any release", () => {
    assert.equal(report("0.5.0", tags("0.4.0")).message, "FilierAI 0.5.0 is installed, newer than the latest release, 0.4.0.");
  });

  it("says the check could not be made when the repository is unreachable", () => {
    const result = report("0.4.0", { status: 128, stdout: "", stderr: "fatal: unable to access" });
    assert.equal(result.state, "unchecked");
    assert.equal(result.message,
      "FilierAI 0.4.0 is installed. Whether it is the latest release could not be checked: the repository could not be reached.");
  });

  it("tells a timeout from a missing git", () => {
    const timeout = Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    assert.match(report("0.4.0", { status: null, stdout: "", stderr: "", error: timeout }).message, /did not answer in time/);
    const absent = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    assert.match(report("0.4.0", { status: null, stdout: "", stderr: "", error: absent }).message, /git could not run/);
  });

  it("says so when the repository lists no release", () => {
    assert.match(report("0.4.0", { status: 0, stdout: "", stderr: "" }).message, /lists no release\.$/);
  });
});

describe("run", () => {
  it("reads the manifest's version and asks git for the release tags", () => {
    const calls = [];
    const result = capture(["version"], { exec: (command, args) => (calls.push([command, ...args]), tags(INSTALLED)) });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, `FilierAI ${INSTALLED} is installed: it is the latest release.\n`);
    assert.deepEqual(calls, [["git", "ls-remote", "--tags", "https://github.com/MrBogomips/filierai", "refs/tags/filierai--v*"]]);
  });

  it("succeeds offline", () => {
    const result = capture(["version", "--json"], { exec: () => ({ status: 128, stdout: "", stderr: "offline" }) });
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).state, "unchecked");
  });

  it("refuses an unknown option", () => {
    const result = capture(["version", "--bogus"], { exec: () => tags() });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /unknown option "--bogus"/);
  });

  it("answers from the executable, which keeps --version as the bare version", () => {
    const help = spawnSync(BIN, ["version", "--help"], { encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.equal(help.stdout, "usage: filierai version [--json]\n");
    assert.equal(spawnSync(BIN, ["--version"], { encoding: "utf8" }).stdout, `${INSTALLED}\n`);
  });
});
