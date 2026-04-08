#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

/** Durchsucht startDir rekursiv und gibt alle gefundenen bruno.json-Pfade zurück. */
function findBrunoCollections(startDir: string): string[] {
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
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules" &&
        entry.name !== "dist" &&
        entry.name !== "build"
      ) {
        walk(path.join(dir, entry.name));
      }
    }
  }

    // Versteckte Verzeichnisse werden ebenfalls durchsucht (z.B. .bruno)
  function walkWithHidden(dir: string) {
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
      if (entry.isDirectory() && entry.name !== "node_modules" && entry.name !== "dist") {
        walkWithHidden(path.join(dir, entry.name));
      }
    }
  }

  walkWithHidden(startDir);
  return results;
}

/** Listet alle .bru-Request-Dateien einer Collection auf (ohne Environment-Dateien). */
function listRequests(collectionDir: string): { path: string; relativePath: string }[] {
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
        // Environment-Dateien (im Ordner environments/) überspringen
        if (!rel.startsWith("environments" + path.sep) && !rel.startsWith("environments/")) {
          results.push({ path: fullPath, relativePath: rel });
        }
      }
      if (entry.isDirectory() && entry.name !== "environments") {
        walk(path.join(dir, entry.name));
      }
    }
  }

  walk(collectionDir);
  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

/** Gibt alle verfügbaren Environments einer Collection zurück. */
function listEnvironments(collectionDir: string): string[] {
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

/** Baut die bru-Kommandozeilenargumente aus den übergebenen Optionen zusammen. */
interface RunOptions {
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

function buildBruArgs(target: string, options: RunOptions): string[] {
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

  // JSON-Ausgabe erzwingen, damit die Ergebnisse geparst werden können
  args.push("--format", "json");

  return args;
}

/** Führt bru aus und gibt das geparste Ergebnis zurück. */
function runBru(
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
    shell: true, // Erforderlich auf Windows für .cmd-Wrapper (npm global binaries)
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

  // JSON-Ausgabe parsen, falls vorhanden
  let parsed: unknown = undefined;
  const jsonMatch = stdout.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (jsonMatch) {
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      // kein gültiges JSON — ignorieren
    }
  }

  return {
    success: result.status === 0,
    output: combinedOutput,
    parsed,
  };
}

// ---------------------------------------------------------------------------
// MCP-Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "bru-mcp",
  version: "1.0.0",
});

// ---------------------------------------------------------------------------
// Tool: bru_find_collections
// ---------------------------------------------------------------------------
server.tool(
  "bru_find_collections",
  "Find all Bruno API collections (bruno.json files) starting from a directory. " +
    "Use this first to discover available collections before running requests.",
  {
    startPath: z
      .string()
      .optional()
      .describe(
        "Directory to start searching from. Defaults to current working directory."
      ),
  },
  async ({ startPath }) => {
    const searchRoot = startPath ?? process.cwd();

    if (!fs.existsSync(searchRoot)) {
      return {
        content: [
          {
            type: "text",
            text: `Directory not found: ${searchRoot}`,
          },
        ],
        isError: true,
      };
    }

    const collections = findBrunoCollections(searchRoot);

    if (collections.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No Bruno collections (bruno.json) found under: ${searchRoot}`,
          },
        ],
      };
    }

    const details = collections.map((brunoJson) => {
      const dir = path.dirname(brunoJson);
      const envs = listEnvironments(dir);
      const requests = listRequests(dir);
      return {
        collectionPath: dir,
        brunoJson,
        environments: envs,
        requestCount: requests.length,
      };
    });

    return {
      content: [
        {
          type: "text",
          text:
            `Found ${collections.length} Bruno collection(s) under ${searchRoot}:\n\n` +
            details
              .map(
                (d) =>
                  `Collection: ${d.collectionPath}\n` +
                  `  bruno.json: ${d.brunoJson}\n` +
                  `  Environments: ${d.environments.length > 0 ? d.environments.join(", ") : "(none)"}\n` +
                  `  Requests: ${d.requestCount}`
              )
              .join("\n\n"),
        },
        {
          type: "text",
          text: JSON.stringify(details, null, 2),
        },
      ],
    };
  }
);

// ---------------------------------------------------------------------------
// Tool: bru_list_requests
// ---------------------------------------------------------------------------
server.tool(
  "bru_list_requests",
  "List all request files (.bru) in a Bruno collection, grouped by folder. " +
    "Also shows available environments.",
  {
    collectionPath: z
      .string()
      .describe(
        "Path to the Bruno collection directory (the folder containing bruno.json)."
      ),
  },
  async ({ collectionPath }) => {
    if (!fs.existsSync(collectionPath)) {
      return {
        content: [{ type: "text", text: `Collection directory not found: ${collectionPath}` }],
        isError: true,
      };
    }

    const brunoJsonPath = path.join(collectionPath, "bruno.json");
    if (!fs.existsSync(brunoJsonPath)) {
      return {
        content: [
          {
            type: "text",
            text: `No bruno.json found in ${collectionPath}. Is this a valid Bruno collection?`,
          },
        ],
        isError: true,
      };
    }

    const requests = listRequests(collectionPath);
    const environments = listEnvironments(collectionPath);

    // Nach Ordner gruppieren
    const groups: Record<string, string[]> = {};
    for (const req of requests) {
      const folder = path.dirname(req.relativePath);
      const key = folder === "." ? "(root)" : folder;
      if (!groups[key]) groups[key] = [];
      groups[key].push(req.relativePath);
    }

    let text = `Bruno Collection: ${collectionPath}\n`;
    text += `Environments: ${environments.length > 0 ? environments.join(", ") : "(none)"}\n`;
    text += `Total requests: ${requests.length}\n\n`;

    for (const [folder, reqs] of Object.entries(groups)) {
      text += `[${folder}]\n`;
      for (const r of reqs) {
        text += `  ${r}\n`;
      }
      text += "\n";
    }

    return {
      content: [
        { type: "text", text },
        {
          type: "text",
          text: JSON.stringify(
            {
              collectionPath,
              environments,
              requests: requests.map((r) => ({
                relativePath: r.relativePath,
                fullPath: r.path,
              })),
            },
            null,
            2
          ),
        },
      ],
    };
  }
);

// ---------------------------------------------------------------------------
// Tool: bru_run
// ---------------------------------------------------------------------------
server.tool(
  "bru_run",
  "Run a specific Bruno request file or folder of requests using the bru CLI. " +
    "Returns full results including HTTP status, response body, and test results. " +
    "Provide the path relative to the collection directory.",
  {
    collectionPath: z
      .string()
      .describe("Path to the Bruno collection directory (containing bruno.json)."),
    target: z
      .string()
      .describe(
        "Relative path to a .bru request file or subfolder within the collection. " +
          "E.g. 'cards/find-cards.bru' or 'cards' to run all in folder."
      ),
    env: z
      .string()
      .optional()
      .describe("Environment name to use (e.g. 'dev', 'prod'). Must exist in environments/."),
    envVars: z
      .record(z.string(), z.string())
      .optional()
      .describe("Key-value pairs to override environment variables, e.g. {\"baseUrl\": \"http://localhost:3000\"}."),
    recursive: z
      .boolean()
      .optional()
      .describe("Run requests in subfolders recursively. Default: false."),
    insecure: z
      .boolean()
      .optional()
      .describe("Allow insecure (self-signed) TLS connections. Default: false."),
    testsOnly: z
      .boolean()
      .optional()
      .describe("Only run requests that have tests or assertions. Default: false."),
    bail: z
      .boolean()
      .optional()
      .describe("Stop after the first failing request. Default: false."),
    verbose: z
      .boolean()
      .optional()
      .describe("Enable verbose output for debugging. Default: false."),
  },
  async ({ collectionPath, target, env, envVars, recursive, insecure, testsOnly, bail, verbose }) => {
    if (!fs.existsSync(collectionPath)) {
      return {
        content: [{ type: "text", text: `Collection directory not found: ${collectionPath}` }],
        isError: true,
      };
    }

    const targetFull = path.join(collectionPath, target);
    if (!fs.existsSync(targetFull)) {
      return {
        content: [
          {
            type: "text",
            text: `Target not found: ${targetFull}\n\nUse bru_list_requests to see available requests.`,
          },
        ],
        isError: true,
      };
    }

    const options: RunOptions = {
      env,
      envVars: envVars as Record<string, string> | undefined,
      recursive: recursive ?? false,
      insecure: insecure ?? false,
      testsOnly: testsOnly ?? false,
      bail: bail ?? false,
      verbose: verbose ?? false,
    };

    const result = runBru(target, options, collectionPath);

    const statusLine = result.success
      ? "bru run completed successfully."
      : "bru run finished with failures.";

    return {
      content: [
        { type: "text", text: `${statusLine}\n\nCommand: bru ${buildBruArgs(target, options).join(" ")}\nCWD: ${collectionPath}\n\n--- Output ---\n${result.output}` },
        ...(result.parsed
          ? [{ type: "text" as const, text: "--- Parsed JSON Results ---\n" + JSON.stringify(result.parsed, null, 2) }]
          : []),
        ...(result.error
          ? [{ type: "text" as const, text: `--- Error ---\n${result.error}` }]
          : []),
      ],
      isError: !result.success,
    };
  }
);

// ---------------------------------------------------------------------------
// Tool: bru_run_collection
// ---------------------------------------------------------------------------
server.tool(
  "bru_run_collection",
  "Run all requests in a Bruno collection recursively. Optionally filter by tags or environment. " +
    "Returns a summary of all results including pass/fail counts and individual request outcomes.",
  {
    collectionPath: z
      .string()
      .describe("Path to the Bruno collection directory (containing bruno.json)."),
    env: z
      .string()
      .optional()
      .describe("Environment name to use (e.g. 'dev', 'prod')."),
    envVars: z
      .record(z.string(), z.string())
      .optional()
      .describe("Key-value pairs to override environment variables."),
    tags: z
      .array(z.string())
      .optional()
      .describe("Only run requests with these tags."),
    excludeTags: z
      .array(z.string())
      .optional()
      .describe("Exclude requests with these tags."),
    insecure: z
      .boolean()
      .optional()
      .describe("Allow insecure TLS connections. Default: false."),
    testsOnly: z
      .boolean()
      .optional()
      .describe("Only run requests that have tests or assertions. Default: false."),
    bail: z
      .boolean()
      .optional()
      .describe("Stop after first failure. Default: false."),
    verbose: z
      .boolean()
      .optional()
      .describe("Enable verbose output. Default: false."),
  },
  async ({ collectionPath, env, envVars, tags, excludeTags, insecure, testsOnly, bail, verbose }) => {
    if (!fs.existsSync(collectionPath)) {
      return {
        content: [{ type: "text", text: `Collection directory not found: ${collectionPath}` }],
        isError: true,
      };
    }

    const brunoJsonPath = path.join(collectionPath, "bruno.json");
    if (!fs.existsSync(brunoJsonPath)) {
      return {
        content: [
          {
            type: "text",
            text: `No bruno.json found in ${collectionPath}. Is this a valid Bruno collection?`,
          },
        ],
        isError: true,
      };
    }

    const options: RunOptions = {
      env,
      envVars: envVars as Record<string, string> | undefined,
      recursive: true,
      insecure: insecure ?? false,
      testsOnly: testsOnly ?? false,
      bail: bail ?? false,
      tags,
      excludeTags,
      verbose: verbose ?? false,
    };

    // Gesamte Collection ausführen ("." = Collection-Root als Ziel)
    const result = runBru(".", options, collectionPath);

    const statusLine = result.success
      ? "Collection run completed — all requests passed."
      : "Collection run completed — some requests failed.";

    // Zusammenfassung aus dem geparsten JSON extrahieren, falls vorhanden
    let summaryText = "";
    if (result.parsed && typeof result.parsed === "object") {
      const parsed = result.parsed as Record<string, unknown>;
      if ("summary" in parsed) {
        const summary = parsed.summary as Record<string, unknown>;
        summaryText =
          `\n--- Summary ---\n` +
          `Total:   ${summary.totalRequests ?? "?"}\n` +
          `Passed:  ${summary.passedRequests ?? "?"}\n` +
          `Failed:  ${summary.failedRequests ?? "?"}\n` +
          `Skipped: ${summary.skippedRequests ?? "?"}`;
      }
    }

    return {
      content: [
        {
          type: "text",
          text:
            `${statusLine}${summaryText}\n\n` +
            `Command: bru ${buildBruArgs(".", options).join(" ")}\n` +
            `CWD: ${collectionPath}\n\n` +
            `--- Output ---\n${result.output}`,
        },
        ...(result.parsed
          ? [
              {
                type: "text" as const,
                text: "--- Full JSON Results ---\n" + JSON.stringify(result.parsed, null, 2),
              },
            ]
          : []),
        ...(result.error
          ? [{ type: "text" as const, text: `--- Error ---\n${result.error}` }]
          : []),
      ],
      isError: !result.success,
    };
  }
);

// ---------------------------------------------------------------------------
// Server starten
// ---------------------------------------------------------------------------
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Ausgabe auf stderr, damit das MCP-Protokoll auf stdout nicht gestört wird
  process.stderr.write("bru-mcp server started\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});
