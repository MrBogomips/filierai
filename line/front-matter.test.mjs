import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FormatError, readFrontMatter } from "./front-matter.mjs";

describe("readFrontMatter", () => {
  it("returns the header as data and the body as text", () => {
    const text = "---\nmax_parallel: 1\nthresholds: [low, high]\n---\n\n# Notes\n\nBody.\n";
    assert.deepEqual(readFrontMatter(text), {
      header: { max_parallel: 1, thresholds: ["low", "high"] },
      body: "\n# Notes\n\nBody.\n",
    });
  });

  it("accepts a file that is only a header", () => {
    assert.deepEqual(readFrontMatter("---\ntask: t-0042\n---\n"), { header: { task: "t-0042" }, body: "" });
    assert.deepEqual(readFrontMatter("---\ntask: t-0042\n---"), { header: { task: "t-0042" }, body: "" });
  });

  it("accepts Windows line endings", () => {
    assert.deepEqual(readFrontMatter("---\r\ntask: t-0042\r\n---\r\nBody\r\n"), {
      header: { task: "t-0042" },
      body: "Body\r\n",
    });
  });

  it("keeps a timestamp as the string that was written", () => {
    const { header } = readFrontMatter("---\nat: 2026-12-07T10:12:00Z\n---\n");
    assert.equal(header.at, "2026-12-07T10:12:00Z");
  });

  it("rejects a file without a header", () => {
    assert.throws(() => readFrontMatter("# Title\n"), { name: "FormatError", message: /does not start with a YAML header/ });
    assert.throws(() => readFrontMatter(""), FormatError);
  });

  it("rejects a header that is never closed", () => {
    assert.throws(() => readFrontMatter("---\ntask: t-0042\n"), { message: /header is not closed/ });
  });

  it("rejects invalid YAML and says where, once, counting from the top of the file", () => {
    assert.throws(() => readFrontMatter("---\nok: 1\ntask: a: b\nlast: 2\n---\n"), (error) => {
      assert.equal(error.name, "FormatError");
      assert.match(error.message, /^line 3: /);
      assert.equal(error.message.match(/line \d+/g).length, 1);
      return true;
    });
  });

  it("rejects a repeated key", () => {
    assert.throws(() => readFrontMatter("---\ntask: a\ntask: b\n---\n"), {
      message: "line 3: Map keys must be unique",
    });
  });

  it("rejects what the parser only warns about, such as an unknown tag", () => {
    assert.throws(() => readFrontMatter("---\nsize: !!foo 1\n---\n"), { name: "FormatError", message: /^line 2: / });
  });

  it("ignores a byte order mark before the header", () => {
    assert.deepEqual(readFrontMatter("\uFEFF---\ntask: t-0042\n---\n").header, { task: "t-0042" });
  });

  it("rejects a header that is not a mapping", () => {
    assert.throws(() => readFrontMatter("---\n- a\n- b\n---\n"), { message: /must be a mapping/ });
    assert.throws(() => readFrontMatter("---\n---\n"), { message: /must be a mapping/ });
  });

  it("names the file in the message when one is given", () => {
    assert.throws(() => readFrontMatter("nope", "filierai/line.md"), { message: /^filierai\/line\.md: / });
  });
});
