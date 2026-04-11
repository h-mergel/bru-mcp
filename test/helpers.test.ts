import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";

import {
  extractJson,
  isWithinDirectory,
  buildBruArgs,
  findBrunoCollections,
  listRequests,
  listEnvironments,
  resolveCollection,
  resolveAndValidateCollection,
  CONVENTION_DIRS,
} from "../src/helpers.js";

const FIXTURES = path.join(process.cwd(), "test", "fixtures");
const SAMPLE_COLLECTION = path.join(FIXTURES, "sample-collection");
const NO_COLLECTION = path.join(FIXTURES, "no-collection");
const EMPTY_DIR = path.join(FIXTURES, "empty-dir");
const CONVENTION_TEST = path.join(FIXTURES, "convention-test");
const MULTI_COLLECTION = path.join(FIXTURES, "multi-collection");
const FALLBACK_TEST = path.join(FIXTURES, "fallback-test");

// ---------------------------------------------------------------------------
// extractJson
// ---------------------------------------------------------------------------
describe("extractJson", () => {
  it("parses a pure JSON object string", () => {
    const result = extractJson('{"foo":"bar"}');
    assert.deepEqual(result, { foo: "bar" });
  });

  it("parses a pure JSON array string", () => {
    const result = extractJson('[1,2,3]');
    assert.deepEqual(result, [1, 2, 3]);
  });

  it("extracts JSON object preceded by plain-text log output", () => {
    const output = "Running requests...\nWarning: something\n{\"status\":\"ok\"}";
    const result = extractJson(output);
    assert.deepEqual(result, { status: "ok" });
  });

  it("extracts the last JSON object when multiple JSON blobs are present", () => {
    const output = '{"first":1}\nsome log\n{"second":2}';
    const result = extractJson(output);
    assert.deepEqual(result, { second: 2 });
  });

  it("extracts a nested JSON object", () => {
    const output = 'prefix {"outer":{"inner":42}} suffix text';
    const result = extractJson(output);
    assert.deepEqual(result, { outer: { inner: 42 } });
  });

  it("extracts a JSON array preceded by text", () => {
    const output = "log line\n[{\"id\":1},{\"id\":2}]";
    const result = extractJson(output);
    assert.deepEqual(result, [{ id: 1 }, { id: 2 }]);
  });

  it("returns undefined when no JSON is present", () => {
    const result = extractJson("No JSON here at all.");
    assert.equal(result, undefined);
  });

  it("returns undefined for an empty string", () => {
    const result = extractJson("");
    assert.equal(result, undefined);
  });

  it("returns undefined for a string with only braces but invalid JSON", () => {
    const result = extractJson("{not valid json}");
    assert.equal(result, undefined);
  });

  it("handles JSON with whitespace and newlines inside", () => {
    const output = '{\n  "key": "value",\n  "num": 123\n}';
    const result = extractJson(output);
    assert.deepEqual(result, { key: "value", num: 123 });
  });
});

// ---------------------------------------------------------------------------
// isWithinDirectory
// ---------------------------------------------------------------------------
describe("isWithinDirectory", () => {
  it("returns true for a direct child file", () => {
    assert.equal(isWithinDirectory("/parent", "child.txt"), true);
  });

  it("returns true for a nested child path", () => {
    assert.equal(isWithinDirectory("/parent", "a/b/c.bru"), true);
  });

  it("returns true for the directory itself ('.')", () => {
    assert.equal(isWithinDirectory("/parent", "."), true);
  });

  it("returns false for a simple path traversal (../)", () => {
    assert.equal(isWithinDirectory("/parent", "../other"), false);
  });

  it("returns false for a deep path traversal", () => {
    assert.equal(isWithinDirectory("/parent/child", "../../etc/passwd"), false);
  });

  it("returns false for an absolute path outside the parent", () => {
    // path.resolve(parent, child) when child is absolute returns child directly
    assert.equal(isWithinDirectory("/parent", "/etc/passwd"), false);
  });

  it("returns true for a path that resolves to a sibling subfolder with a matching prefix (no false positive)", () => {
    // /parent/foo should not match /parentfoo
    assert.equal(isWithinDirectory("/parent", "foo"), true);
    // Ensure the parent+sep boundary is respected: /parentfoo is NOT within /parent
    const resolved = path.resolve("/parent", "../parentfoo");
    assert.equal(resolved.startsWith("/parent" + path.sep), false);
  });
});

// ---------------------------------------------------------------------------
// buildBruArgs
// ---------------------------------------------------------------------------
describe("buildBruArgs", () => {
  it("returns minimal args for empty options", () => {
    const args = buildBruArgs("my-request.bru", {});
    assert.deepEqual(args, ["run", "my-request.bru", "--format", "json"]);
  });

  it("includes --env when env is set", () => {
    const args = buildBruArgs("req.bru", { env: "dev" });
    assert.ok(args.includes("--env"));
    assert.ok(args.includes("dev"));
  });

  it("includes --env-var for each envVars entry", () => {
    const args = buildBruArgs("req.bru", { envVars: { baseUrl: "http://localhost", token: "abc" } });
    const envVarArgs = args.filter((_, i) => args[i - 1] === "--env-var");
    assert.ok(envVarArgs.includes("baseUrl=http://localhost"));
    assert.ok(envVarArgs.includes("token=abc"));
  });

  it("includes --insecure when insecure is true", () => {
    const args = buildBruArgs("req.bru", { insecure: true });
    assert.ok(args.includes("--insecure"));
  });

  it("does not include --insecure when insecure is false", () => {
    const args = buildBruArgs("req.bru", { insecure: false });
    assert.ok(!args.includes("--insecure"));
  });

  it("includes -r when recursive is true", () => {
    const args = buildBruArgs(".", { recursive: true });
    assert.ok(args.includes("-r"));
  });

  it("includes --tests-only when testsOnly is true", () => {
    const args = buildBruArgs("req.bru", { testsOnly: true });
    assert.ok(args.includes("--tests-only"));
  });

  it("includes --bail when bail is true", () => {
    const args = buildBruArgs("req.bru", { bail: true });
    assert.ok(args.includes("--bail"));
  });

  it("includes --tags with comma-separated values", () => {
    const args = buildBruArgs("req.bru", { tags: ["smoke", "regression"] });
    const idx = args.indexOf("--tags");
    assert.ok(idx !== -1);
    assert.equal(args[idx + 1], "smoke,regression");
  });

  it("includes --exclude-tags with comma-separated values", () => {
    const args = buildBruArgs("req.bru", { excludeTags: ["slow"] });
    const idx = args.indexOf("--exclude-tags");
    assert.ok(idx !== -1);
    assert.equal(args[idx + 1], "slow");
  });

  it("includes --verbose when verbose is true", () => {
    const args = buildBruArgs("req.bru", { verbose: true });
    assert.ok(args.includes("--verbose"));
  });

  it("does not include --tags when tags array is empty", () => {
    const args = buildBruArgs("req.bru", { tags: [] });
    assert.ok(!args.includes("--tags"));
  });

  it("always ends with --format json", () => {
    const args = buildBruArgs("req.bru", { env: "prod", insecure: true });
    assert.equal(args[args.length - 2], "--format");
    assert.equal(args[args.length - 1], "json");
  });

  it("produces correct args for all options combined", () => {
    const args = buildBruArgs("cards/find.bru", {
      env: "dev",
      envVars: { token: "xyz" },
      insecure: true,
      recursive: true,
      testsOnly: true,
      bail: true,
      tags: ["smoke"],
      excludeTags: ["slow"],
      verbose: true,
    });
    assert.equal(args[0], "run");
    assert.equal(args[1], "cards/find.bru");
    assert.ok(args.includes("--env"));
    assert.ok(args.includes("--env-var"));
    assert.ok(args.includes("--insecure"));
    assert.ok(args.includes("-r"));
    assert.ok(args.includes("--tests-only"));
    assert.ok(args.includes("--bail"));
    assert.ok(args.includes("--tags"));
    assert.ok(args.includes("--exclude-tags"));
    assert.ok(args.includes("--verbose"));
    assert.equal(args[args.length - 1], "json");
  });
});

// ---------------------------------------------------------------------------
// findBrunoCollections
// ---------------------------------------------------------------------------
describe("findBrunoCollections", () => {
  it("finds the bruno.json in the sample-collection fixture", () => {
    const results = findBrunoCollections(SAMPLE_COLLECTION);
    assert.equal(results.length, 1);
    assert.ok(results[0].endsWith("bruno.json"));
    assert.ok(results[0].includes("sample-collection"));
  });

  it("returns an empty array for a directory with no bruno.json", () => {
    const results = findBrunoCollections(EMPTY_DIR);
    assert.equal(results.length, 0);
  });

  it("does not descend into node_modules", () => {
    const results = findBrunoCollections(NO_COLLECTION);
    const paths = results.map((r) => r.replace(/\\/g, "/"));
    assert.ok(!paths.some((p) => p.includes("node_modules")));
  });

  it("does not descend into dist", () => {
    const results = findBrunoCollections(NO_COLLECTION);
    const paths = results.map((r) => r.replace(/\\/g, "/"));
    assert.ok(!paths.some((p) => p.includes("/dist/")));
  });

  it("does not descend into build", () => {
    const results = findBrunoCollections(NO_COLLECTION);
    const paths = results.map((r) => r.replace(/\\/g, "/"));
    assert.ok(!paths.some((p) => p.includes("/build/")));
  });

  it("finds collections in subdirectories", () => {
    // FIXTURES root contains sample-collection (which has bruno.json)
    const results = findBrunoCollections(FIXTURES);
    assert.ok(results.length >= 1);
    assert.ok(results.some((r) => r.includes("sample-collection")));
  });
});

// ---------------------------------------------------------------------------
// listRequests
// ---------------------------------------------------------------------------
describe("listRequests", () => {
  it("finds all .bru request files in the sample-collection", () => {
    const requests = listRequests(SAMPLE_COLLECTION);
    // root-request.bru, cards/find-cards.bru, cards/create-card.bru, nested/deep/nested-request.bru
    assert.equal(requests.length, 4);
  });

  it("does not include files from the environments/ folder", () => {
    const requests = listRequests(SAMPLE_COLLECTION);
    const relPaths = requests.map((r) => r.relativePath.replace(/\\/g, "/"));
    assert.ok(!relPaths.some((p) => p.startsWith("environments/")));
  });

  it("returns results sorted by relativePath", () => {
    const requests = listRequests(SAMPLE_COLLECTION);
    const relPaths = requests.map((r) => r.relativePath);
    const sorted = [...relPaths].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(relPaths, sorted);
  });

  it("returns both path and relativePath for each entry", () => {
    const requests = listRequests(SAMPLE_COLLECTION);
    for (const req of requests) {
      assert.ok(typeof req.path === "string" && req.path.length > 0);
      assert.ok(typeof req.relativePath === "string" && req.relativePath.length > 0);
      assert.ok(path.isAbsolute(req.path));
      assert.ok(!path.isAbsolute(req.relativePath));
    }
  });

  it("returns an empty array for a directory with no .bru files", () => {
    const requests = listRequests(EMPTY_DIR);
    assert.equal(requests.length, 0);
  });
});

// ---------------------------------------------------------------------------
// listEnvironments
// ---------------------------------------------------------------------------
describe("listEnvironments", () => {
  it("returns environment names without .bru extension", () => {
    const envs = listEnvironments(SAMPLE_COLLECTION);
    assert.ok(envs.includes("dev"));
    assert.ok(envs.includes("prod"));
  });

  it("returns exactly the expected number of environments", () => {
    const envs = listEnvironments(SAMPLE_COLLECTION);
    assert.equal(envs.length, 2);
  });

  it("returns an empty array when no environments/ folder exists", () => {
    const envs = listEnvironments(EMPTY_DIR);
    assert.deepEqual(envs, []);
  });
});

// ---------------------------------------------------------------------------
// resolveCollection
// ---------------------------------------------------------------------------
describe("resolveCollection", () => {
  it("resolves when startDir itself is a collection", () => {
    const result = resolveCollection(SAMPLE_COLLECTION);
    assert.equal(result, SAMPLE_COLLECTION);
  });

  it("resolves via convention directory 'bruno/'", () => {
    const result = resolveCollection(CONVENTION_TEST);
    assert.equal(result, path.join(CONVENTION_TEST, "bruno"));
  });

  it("resolves via recursive fallback when no convention path matches", () => {
    // fallback-test has no bruno.json at root and no convention dir,
    // but has exactly one collection under custom-api/
    const result = resolveCollection(FALLBACK_TEST);
    assert.equal(result, path.join(FALLBACK_TEST, "custom-api"));
  });

  it("returns undefined for an empty directory", () => {
    const result = resolveCollection(EMPTY_DIR);
    assert.equal(result, undefined);
  });

  it("returns undefined when multiple collections are found (ambiguous)", () => {
    // multi-collection has both service-a/ and service-b/ with bruno.json
    const result = resolveCollection(MULTI_COLLECTION);
    assert.equal(result, undefined);
  });

  it("CONVENTION_DIRS contains expected well-known names", () => {
    assert.ok(CONVENTION_DIRS.includes("bruno"));
    assert.ok(CONVENTION_DIRS.includes(".bruno"));
    assert.ok(CONVENTION_DIRS.includes("api-tests"));
    assert.ok(CONVENTION_DIRS.includes("api"));
    assert.ok(CONVENTION_DIRS.includes("tests"));
  });

  it("returns undefined for a non-existent startDir", () => {
    const result = resolveCollection("/nonexistent/path/xyz-does-not-exist");
    assert.equal(result, undefined);
  });
});

// ---------------------------------------------------------------------------
// resolveAndValidateCollection
// ---------------------------------------------------------------------------
describe("resolveAndValidateCollection", () => {
  it("returns collectionPath when explicit collectionPath is valid", () => {
    const result = resolveAndValidateCollection(SAMPLE_COLLECTION, undefined);
    assert.deepEqual(result, { collectionPath: SAMPLE_COLLECTION });
  });

  it("auto-resolves from startPath when collectionPath is omitted", () => {
    const result = resolveAndValidateCollection(undefined, CONVENTION_TEST);
    assert.deepEqual(result, { collectionPath: path.join(CONVENTION_TEST, "bruno") });
  });

  it("returns error when explicit collectionPath does not exist", () => {
    const result = resolveAndValidateCollection("/nonexistent/collection", undefined);
    assert.ok("error" in result);
    assert.ok((result as { error: string }).error.includes("not found"));
  });

  it("returns error when explicit collectionPath has no bruno.json", () => {
    const result = resolveAndValidateCollection(EMPTY_DIR, undefined);
    assert.ok("error" in result);
    assert.ok((result as { error: string }).error.includes("bruno.json"));
  });

  it("returns error when no collection is found via startPath", () => {
    const result = resolveAndValidateCollection(undefined, EMPTY_DIR);
    assert.ok("error" in result);
    assert.ok((result as { error: string }).error.includes("No unique Bruno collection found"));
  });

  it("returns error when multiple collections found (ambiguous startPath)", () => {
    const result = resolveAndValidateCollection(undefined, MULTI_COLLECTION);
    assert.ok("error" in result);
    assert.ok((result as { error: string }).error.includes("No unique Bruno collection found"));
  });

  it("falls back to cwd auto-detection when both arguments are undefined", () => {
    // This test just verifies the call doesn't throw; the result depends on cwd contents.
    const result = resolveAndValidateCollection(undefined, undefined);
    assert.ok("collectionPath" in result || "error" in result);
  });
});
