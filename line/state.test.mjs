import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { INTEGRATION_KEY, STATE_WORKTREE, initLine, isDirty, openLine, writeState } from "./state.mjs";
import { INTEGRATION, STATE, gitIn, lineFiles, makeProject, writeFiles } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && error.expected === true && pattern.test(error.message);
const note = (name, content = "x\n") => (work) => {
  writeFileSync(join(work, name), content);
  return { message: `write ${name}`, value: name };
};
const log = (cwd, ref = STATE) => gitIn(cwd, "log", "--format=%s", ref).split("\n");

function initialised(t, options) {
  const project = makeProject(t, options);
  initLine(project.checkout, INTEGRATION);
  return { ...project, line: openLine(project.checkout) };
}

describe("init", () => {
  it("creates a state branch with no parent that holds only the folder of the tasks", (t) => {
    const { checkout } = makeProject(t);
    const result = initLine(checkout, INTEGRATION);

    assert.equal(result.created, true);
    assert.equal(result.stateBranch, STATE);
    assert.deepEqual(result.notes, []);
    assert.equal(gitIn(checkout, "rev-list", "--count", STATE), "1");
    assert.equal(gitIn(checkout, "ls-tree", "-r", "--name-only", STATE), "filierai/work/.gitkeep");
  });

  it("checks the state branch out in a worktree that the project never sees", (t) => {
    const { checkout } = makeProject(t);
    const { worktree } = initLine(checkout, INTEGRATION);

    assert.equal(worktree, join(checkout, STATE_WORKTREE));
    assert.equal(gitIn(worktree, "symbolic-ref", "--short", "HEAD"), STATE);
    assert.equal(gitIn(checkout, "status", "--porcelain"), "");
    assert.equal(gitIn(checkout, "config", "--get", INTEGRATION_KEY), INTEGRATION);
  });

  it("pushes the new state branch to the remote", (t) => {
    const { checkout, remote } = makeProject(t);
    initLine(checkout, INTEGRATION);
    assert.equal(gitIn(remote, "rev-parse", STATE), gitIn(checkout, "rev-parse", STATE));
  });

  it("changes nothing when it runs again", (t) => {
    const { checkout } = makeProject(t);
    initLine(checkout, INTEGRATION);
    const before = gitIn(checkout, "rev-parse", STATE);
    const exclude = readFileSync(join(checkout, ".git/info/exclude"), "utf8");

    const again = initLine(checkout, INTEGRATION);
    assert.equal(again.created, false);
    assert.equal(gitIn(checkout, "rev-parse", STATE), before);
    assert.equal(readFileSync(join(checkout, ".git/info/exclude"), "utf8"), exclude);
  });

  it("takes the state branch of the remote where the project already has one", (t) => {
    const { checkout, clone } = makeProject(t);
    initLine(checkout, INTEGRATION);
    const other = clone("other");

    const result = initLine(other, INTEGRATION);
    assert.equal(result.created, false);
    assert.equal(gitIn(other, "rev-parse", STATE), gitIn(checkout, "rev-parse", STATE));
  });

  it("works in a project with no remote", (t) => {
    const { checkout } = makeProject(t, { remote: false });
    const result = initLine(checkout, INTEGRATION);
    assert.equal(result.created, true);
    assert.deepEqual(result.notes, []);
  });

  const refusal = (title, pattern, arrange) =>
    it(`refuses ${title}, and creates nothing`, (t) => {
      const { checkout, branch = INTEGRATION } = arrange(t);
      assert.throws(() => initLine(checkout, branch), (error) => error.expected === true && pattern.test(error.message));
      assert.equal(spawnSync("git", ["rev-parse", "--verify", "--quiet", STATE], { cwd: checkout }).status, 1);
      assert.equal(existsSync(join(checkout, STATE_WORKTREE)), false);
    });

  refusal("a branch the checkout does not have", /no branch release/, (t) => ({ ...makeProject(t), branch: "release" }));
  refusal("a call without a branch", /name the integration branch/, (t) => ({ ...makeProject(t), branch: "" }));
  refusal("a branch without a configuration", /has no filierai\/line\.md/, (t) => makeProject(t, { files: { "README.md": "x\n" } }));
  refusal("a branch without a role map", /has no filierai\/roles\.md/, (t) =>
    makeProject(t, { files: { "filierai/line.md": lineFiles()["filierai/line.md"] } }),
  );
  refusal("a configuration that names another integration branch", /names main as the integration branch/, (t) => {
    const files = lineFiles();
    return makeProject(t, { files: { ...files, "filierai/line.md": files["filierai/line.md"].replace("branch: dev", "branch: main") } });
  });
  refusal("a configuration that asks for tasks in parallel", /max_parallel: 2/, (t) => {
    const files = lineFiles();
    return makeProject(t, { files: { ...files, "filierai/line.md": files["filierai/line.md"].replace("max_parallel: 1", "max_parallel: 2") } });
  });
  refusal("a configuration with a form error", /thresholds/, (t) => {
    const files = lineFiles();
    return makeProject(t, { files: { ...files, "filierai/line.md": files["filierai/line.md"].replace(/^thresholds:.*$/m, "thresholds: []") } });
  });

  it("refuses to start a second state when the remote cannot be reached", (t) => {
    const { checkout, clone, remote } = makeProject(t);
    initLine(checkout, INTEGRATION);
    const other = clone("other");
    gitIn(other, "update-ref", "-d", `refs/remotes/origin/${STATE}`);
    renameSync(remote, `${remote}.away`);

    assert.throws(() => initLine(other, INTEGRATION), refuses(/could not be reached.*run init again/));
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "--quiet", STATE], { cwd: other }).status, 1);
  });

  it("puts the state worktree back when its folder was deleted", (t) => {
    const { checkout } = makeProject(t);
    initLine(checkout, INTEGRATION);
    rmSync(join(checkout, ".filierai"), { recursive: true });

    assert.equal(initLine(checkout, INTEGRATION).created, false);
    assert.equal(openLine(checkout).stateBranch, STATE);
  });

  it("refuses a folder that is not in a repository", (t) => {
    const { root } = makeProject(t);
    assert.throws(() => initLine(root, INTEGRATION), refuses(/not inside a git repository/));
  });
});

describe("opening the line", () => {
  it("refuses a checkout that init has not set up", (t) => {
    const { checkout } = makeProject(t);
    assert.throws(() => openLine(checkout), refuses(/run filierai line init/));
  });

  it("refuses when the state worktree is gone", (t) => {
    const { checkout } = initialised(t);
    gitIn(checkout, "worktree", "remove", "--force", STATE_WORKTREE);
    assert.throws(() => openLine(checkout), refuses(/state worktree .* is missing/));
  });

  it("refuses when the state worktree is on another branch", (t) => {
    const { checkout, line } = initialised(t);
    gitIn(line.worktree, "switch", "--quiet", "-c", "elsewhere");
    assert.throws(() => openLine(checkout), refuses(/not on the branch filierai-line/));
  });

  it("finds the main checkout from a subfolder and from another worktree", (t) => {
    const { checkout, root, line } = initialised(t);
    mkdirSync(join(checkout, "src"));
    gitIn(checkout, "worktree", "add", "--quiet", "-b", "task/t-0001-x", join(root, "task"));

    assert.equal(openLine(join(checkout, "src")).worktree, line.worktree);
    assert.equal(openLine(join(root, "task")).worktree, line.worktree);
  });

  it("reads the configuration and the role map from the integration branch, whatever is checked out", (t) => {
    const { checkout } = initialised(t);
    gitIn(checkout, "switch", "--quiet", "-c", "task/t-0001-x");
    gitIn(checkout, "rm", "--quiet", "-r", "filierai");
    gitIn(checkout, "commit", "--quiet", "-m", "remove the folder on a task's branch");

    const line = openLine(checkout);
    assert.equal(line.integration, INTEGRATION);
    assert.deepEqual(line.config.thresholds, ["low", "medium", "high", "structural"]);
    assert.equal(line.roles.roles[0].id, "orders-owner");
  });
});

describe("a change of state", () => {
  it("is one commit with the message of the change, pushed to the remote", (t) => {
    const { line, remote } = initialised(t);
    const result = writeState(line, note("a.txt"));

    assert.deepEqual(log(line.worktree), ["write a.txt", "start the line's state"]);
    assert.equal(result.commit, gitIn(line.worktree, "rev-parse", "--short", "HEAD"));
    assert.equal(result.value, "a.txt");
    assert.deepEqual(result.notes, []);
    assert.equal(gitIn(remote, "rev-parse", STATE), gitIn(line.worktree, "rev-parse", "HEAD"));
  });

  it("commits nothing when the change writes nothing", (t) => {
    const { line } = initialised(t);
    assert.equal(writeState(line, () => null).commit, null);
    assert.equal(writeState(line, () => ({ message: "nothing" })).commit, null);
    assert.equal(log(line.worktree).length, 1);
  });

  it("leaves nothing behind when the change fails", (t) => {
    const { line } = initialised(t);
    const failing = (work) => {
      writeFileSync(join(work, "half.txt"), "x\n");
      throw new Error("refused halfway");
    };
    assert.throws(() => writeState(line, failing), /refused halfway/);
    assert.equal(isDirty(line.worktree), false);
    assert.equal(log(line.worktree).length, 1);
    // The lock is released: the next change goes through.
    assert.notEqual(writeState(line, note("a.txt")).commit, null);
  });

  it("commits only the folder of the tasks", (t) => {
    const { line } = initialised(t);
    writeState(line, (work) => {
      writeFileSync(join(line.worktree, "stray.txt"), "x\n");
      return note("a.txt")(work);
    });
    assert.equal(gitIn(line.worktree, "ls-tree", "-r", "--name-only", "HEAD"), "filierai/work/.gitkeep\nfilierai/work/a.txt");
    assert.equal(isDirty(line.worktree), false);
  });

  it("discards what an interrupted write left, and says so", (t) => {
    const { line } = initialised(t);
    writeFileSync(join(line.work, "interrupted.txt"), "x\n");

    const result = writeState(line, note("a.txt"));
    assert.match(result.notes.join("\n"), /interrupted before its commit/);
    assert.equal(existsSync(join(line.work, "interrupted.txt")), false);
    assert.deepEqual(log(line.worktree), ["write a.txt", "start the line's state"]);
  });

  it("runs none of the project's git hooks", (t) => {
    const { line, checkout, remote } = initialised(t);
    for (const hook of ["prepare-commit-msg", "pre-commit", "post-commit", "pre-push"]) {
      writeFileSync(join(checkout, ".git/hooks", hook), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    const result = writeState(line, note("a.txt"));
    assert.deepEqual(result.notes, []);
    assert.equal(gitIn(remote, "rev-parse", STATE), gitIn(line.worktree, "rev-parse", "HEAD"));
  });

  it("works in a project with no remote", (t) => {
    const { line } = initialised(t, { remote: false });
    assert.equal(line.remote, null);
    assert.deepEqual(writeState(line, note("a.txt")).notes, []);
  });

  it("refuses when the state worktree is on another branch", (t) => {
    const { line } = initialised(t);
    gitIn(line.worktree, "switch", "--quiet", "-c", "elsewhere");
    assert.throws(() => writeState(line, note("a.txt")), refuses(/not on the branch filierai-line/));
  });
});

describe("two checkouts of one line", () => {
  function pair(t) {
    const first = initialised(t);
    const other = first.clone("other");
    initLine(other, INTEGRATION);
    return { first: first.line, second: openLine(other), remote: first.remote, root: first.root };
  }
  const offline = ({ remote }, work) => {
    renameSync(remote, `${remote}.away`);
    try {
      return work();
    } finally {
      renameSync(`${remote}.away`, remote);
    }
  };

  it("fast-forwards to what the other has pushed before writing", (t) => {
    const { first, second } = pair(t);
    writeState(first, note("a.txt"));
    writeState(second, note("b.txt"));

    assert.deepEqual(log(second.worktree), ["write b.txt", "write a.txt", "start the line's state"]);
    assert.equal(gitIn(second.worktree, "rev-list", "--merges", "--count", "HEAD"), "0");
  });

  it("keeps the commit when the push fails, and pushes it with the next change", (t) => {
    const lines = pair(t);
    const { first, remote } = lines;

    const unpushed = offline(lines, () => writeState(first, note("a.txt")));
    assert.notEqual(unpushed.commit, null);
    assert.match(unpushed.notes.join("\n"), /could not be pushed to origin/);
    assert.match(unpushed.notes.join("\n"), /could not be reached/);
    assert.deepEqual(log(remote), ["start the line's state"]);

    assert.deepEqual(writeState(first, note("b.txt")).notes, []);
    assert.deepEqual(log(remote), ["write b.txt", "write a.txt", "start the line's state"]);
  });

  it("stops when the two have diverged, without merging or forcing", (t) => {
    const lines = pair(t);
    const { first, second, remote } = lines;
    offline(lines, () => writeState(first, note("a.txt")));
    writeState(second, note("b.txt"));
    const [mine, theirs] = [gitIn(first.worktree, "rev-parse", "HEAD"), gitIn(remote, "rev-parse", STATE)];

    assert.throws(() => writeState(first, note("c.txt")), refuses(/have diverged/));
    assert.equal(gitIn(first.worktree, "rev-parse", "HEAD"), mine);
    assert.equal(gitIn(remote, "rev-parse", STATE), theirs);
    assert.equal(existsSync(join(first.work, "c.txt")), false);
  });
});

describe("the lock", () => {
  const lockFile = (line) => join(line.commonDir, "filierai-line.lock");

  it("is gone after a change", (t) => {
    const { line } = initialised(t);
    writeState(line, note("a.txt"));
    assert.equal(existsSync(lockFile(line)), false);
  });

  it("refuses a second writer while the first is running", (t) => {
    const { line } = initialised(t);
    writeFileSync(lockFile(line), JSON.stringify({ pid: process.pid, at: "2026-12-07T09:00:00.000Z" }));
    assert.throws(() => writeState(line, note("a.txt")), refuses(/another command is writing/));
    assert.equal(existsSync(lockFile(line)), true);
  });

  it("takes over the lock of a command that is gone", (t) => {
    const { line } = initialised(t);
    const gone = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" });
    writeFileSync(lockFile(line), JSON.stringify({ pid: Number(gone.stdout), at: "2026-12-07T09:00:00.000Z" }));
    assert.notEqual(writeState(line, note("a.txt")).commit, null);
    assert.equal(existsSync(lockFile(line)), false);
  });

  it("refuses a lock it cannot read, and leaves it", (t) => {
    const { line } = initialised(t);
    writeFileSync(lockFile(line), "");
    assert.throws(() => writeState(line, note("a.txt")), refuses(/cannot be read/));
  });
});

describe("git's own environment", () => {
  it("does not send the tool to the repository of the process that called it", (t) => {
    const { line, checkout } = initialised(t);
    const stranger = makeProject(t, { remote: false });
    process.env.GIT_DIR = join(stranger.checkout, ".git");
    t.after(() => delete process.env.GIT_DIR);

    writeState(line, note("a.txt"));
    delete process.env.GIT_DIR;
    assert.deepEqual(log(checkout), ["write a.txt", "start the line's state"]);
    writeFiles(stranger.checkout, {});
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "--quiet", STATE], { cwd: stranger.checkout }).status, 1);
  });
});
