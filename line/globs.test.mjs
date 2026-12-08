import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isLiteral, isProjectPath, matchesGlob } from "./globs.mjs";

const cases = (title, expected, list) =>
  it(title, () => {
    for (const [path, glob] of list) assert.equal(matchesGlob(path, glob), expected, `${path} against ${glob}`);
  });

describe("a glob", () => {
  cases("matches names, folders and choices", true, [
    ["src/Orders/Order.cs", "src/**"],
    ["src/Orders/Order.cs", "src/Orders/*.cs"],
    ["src/Orders/Order.cs", "**/*.cs"],
    ["Order.cs", "**/*.cs"],
    ["src/a/b/Migrations/001.sql", "src/**/Migrations/**"],
    ["src/Migrations/001.sql", "src/**/Migrations/**"],
    ["web/package.json", "**/package{,-lock}.json"],
    ["web/package-lock.json", "**/package{,-lock}.json"],
    ["src/a.ts", "{src,tests}/**/*.{ts,tsx}"],
    ["src/Order1.cs", "src/Order[0-9].cs"],
    ["src/OrderA.cs", "src/Order[!0-9].cs"],
    ["a/b", "a/?"],
  ]);

  cases("keeps a wildcard within a name, and a name whole", false, [
    ["src/Orders/Order.cs", "src/*.cs"],
    ["src/Orders/Order.cs", "Orders/**"],
    ["src/Orders/Order.csx", "**/*.cs"],
    ["srcs/a.cs", "src/**"],
    ["src", "src/**"],
    ["a/bc", "a/?"],
    ["src/Order1.cs", "src/Order[!0-9].cs"],
  ]);

  cases("matches names that start with a dot", true, [
    [".github/package.json", "**/package.json"],
    ["web/.storybook/package.json", "web/**"],
    ["src/.x/Migrations/1.sql", "**/Migrations/**"],
    [".env", "*"],
  ]);

  cases("counts case, on every system", false, [
    ["src/Foo.CSPROJ", "**/*.csproj"],
    ["SRC/a.cs", "src/**"],
  ]);

  cases("always matches the path it is written as", true, [
    ["app/[slug]/page.tsx", "app/[slug]/page.tsx"],
    ["a{b", "a{b"],
    ["a(b).c+d", "a(b).c+d"],
  ]);

  it("treats what looks like a pattern of another kind as plain characters", () => {
    assert.equal(matchesGlob("a.c", "a.c"), true);
    assert.equal(matchesGlob("abc", "a.c"), false);
    assert.equal(matchesGlob("a+", "a+"), true);
    assert.equal(matchesGlob("aa", "a+"), false);
    assert.equal(matchesGlob("x[", "x["), true);
  });
});

describe("a path of the project", () => {
  it("is written from the root, without dots that move around", () => {
    for (const path of ["src/a.cs", "src/**", ".github/x", "a b/c", "app/[slug]/page.tsx"]) assert.equal(isProjectPath(path), true, path);
    for (const path of ["./src/a.cs", "/src/a.cs", "src/../a", "src/", "src//a", "", " ", "src\\a", 42]) assert.equal(isProjectPath(path), false, String(path));
  });

  it("is literal when it has no wildcard", () => {
    assert.equal(isLiteral("src/Orders/Order.cs"), true);
    assert.equal(isLiteral("src/**"), false);
    assert.equal(isLiteral("app/[slug]/page.tsx"), false);
  });
});
