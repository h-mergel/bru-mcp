import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Recursively walks startDir and returns all found bruno.json paths.
 * Skips node_modules, dist, and build directories.
 */
export function findBrunoCollections(startDir: string): string[] {
  const results: string[] = [];

  function walk(dir: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isFile() && entry.name === "bruno.json") {
        results.push(path.join(dir, entry.name));
      }
      if (
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        entry.name !== "dist" &&
        entry.name !== "build"
      ) {
        walk(path.join(dir, entry.name));
      }
    }
  }

  walk(startDir);
  return results;
}

/** Lists all .bru request files in a collection (excluding environment files). */
export function listRequests(collectionDir: string): { path: string; relativePath: string }[] {
  const results: { path: string; relativePath: string }[] = [];

  function walk(dir: string) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".bru")) {
        const fullPath = path.join(dir, entry.name);
        const rel = path.relative(collectionDir, fullPath);
        results.push({ path: fullPath, relativePath: rel });
      }
      // Skip the environments folder entirely — its .bru files are not requests
      if (entry.isDirectory() && entry.name !== "environments") {
        walk(path.join(dir, entry.name));
      }
    }
  }

  walk(collectionDir);
  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

/** Returns all available environment names for a collection. */
export function listEnvironments(collectionDir: string): string[] {
  const envDir = path.join(collectionDir, "environments");
  try {
    return fs
      .readdirSync(envDir)
      .filter((f) => f.endsWith(".bru"))
      .map((f) => f.replace(/\.bru$/, ""));
  } catch {
    return [];
  }
}

/**
 * Ensures that a resolved child path stays within the parent directory.
 * Used to prevent path traversal attacks.
 */
export function isWithinDirectory(parent: string, child: string): boolean {
  const resolvedParent = path.resolve(parent);
  const resolvedChild = path.resolve(parent, child);
  return (
    resolvedChild.startsWith(resolvedParent + path.sep) ||
    resolvedChild === resolvedParent
  );
}

/**
 * Extracts the last valid JSON object or array from a string.
 * Searches backwards to avoid being confused by preceding log output.
 */
export function extractJson(output: string): unknown | undefined {
  // Try parsing the entire trimmed output first (ideal case: pure JSON)
  try {
    return JSON.parse(output.trim());
  } catch {}

  // Search backwards for the last closing bracket and find its matching opener
  for (let i = output.length - 1; i >= 0; i--) {
    const ch = output[i];
    if (ch !== "}" && ch !== "]") continue;

    const opener = ch === "}" ? "{" : "[";
    let depth = 0;
    for (let j = i; j >= 0; j--) {
      if (output[j] === ch) depth++;
      if (output[j] === opener) depth--;
      if (depth === 0) {
        try {
          return JSON.parse(output.substring(j, i + 1));
        } catch {
          break; // not valid JSON at this position, keep searching
        }
      }
    }
  }

  return undefined;
}

/** Options accepted by buildBruArgs and runBru. */
export interface RunOptions {
  env?: string;
  envVars?: Record<string, string>;
  insecure?: boolean;
  recursive?: boolean;
  testsOnly?: boolean;
  bail?: boolean;
  tags?: string[];
  excludeTags?: string[];
  verbose?: boolean;
}

/** Constructs the bru CLI arguments from the given options. */
export function buildBruArgs(target: string, options: RunOptions): string[] {
  const args = ["run", target];

  if (options.env) {
    args.push("--env", options.env);
  }
  if (options.envVars) {
    for (const [key, value] of Object.entries(options.envVars)) {
      args.push("--env-var", `${key}=${value}`);
    }
  }
  if (options.insecure) {
    args.push("--insecure");
  }
  if (options.recursive) {
    args.push("-r");
  }
  if (options.testsOnly) {
    args.push("--tests-only");
  }
  if (options.bail) {
    args.push("--bail");
  }
  if (options.tags && options.tags.length > 0) {
    args.push("--tags", options.tags.join(","));
  }
  if (options.excludeTags && options.excludeTags.length > 0) {
    args.push("--exclude-tags", options.excludeTags.join(","));
  }
  if (options.verbose) {
    args.push("--verbose");
  }

  // Always request JSON output so results can be parsed
  args.push("--format", "json");

  return args;
}

/** Executes bru and returns the parsed result. */
export function runBru(
  target: string,
  options: RunOptions,
  cwd: string
): { success: boolean; output: string; parsed?: unknown; error?: string } {
  const bruBin = "bru";
  const args = buildBruArgs(target, options);

  const result = spawnSync(bruBin, args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 10 * 1024 * 1024, // 10 MB
    // shell is required on Windows for .cmd wrappers (npm global binaries)
    shell: process.platform === "win32",
  });

  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const combinedOutput = stdout + (stderr ? `\n--- stderr ---\n${stderr}` : "");

  if (result.error) {
    return {
      success: false,
      output: combinedOutput,
      error: result.error.message,
    };
  }

  const parsed = extractJson(stdout);

  return {
    success: result.status === 0,
    output: combinedOutput,
    parsed,
  };
}
