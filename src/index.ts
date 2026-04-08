#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

import {
  findBrunoCollections,
  listRequests,
  listEnvironments,
  isWithinDirectory,
  buildBruArgs,
  runBru,
  type RunOptions,
} from "./helpers.js";

// ---------------------------------------------------------------------------
// MCP server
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

    // Group by folder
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
    tags: z
      .array(z.string())
      .optional()
      .describe("Only run requests with these tags."),
    excludeTags: z
      .array(z.string())
      .optional()
      .describe("Exclude requests with these tags."),
    verbose: z
      .boolean()
      .optional()
      .describe("Enable verbose output for debugging. Default: false."),
  },
  async ({ collectionPath, target, env, envVars, recursive, insecure, testsOnly, bail, tags, excludeTags, verbose }) => {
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

    if (!isWithinDirectory(collectionPath, target)) {
      return {
        content: [
          {
            type: "text",
            text: `Invalid target path: must be within the collection directory.`,
          },
        ],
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
      recursive,
      insecure,
      testsOnly,
      bail,
      tags,
      excludeTags,
      verbose,
    };

    const result = runBru(target, options, collectionPath);

    const statusLine = result.success
      ? "bru run completed successfully."
      : "bru run finished with failures.";

    return {
      content: [
        {
          type: "text",
          text: `${statusLine}\n\nCommand: bru ${buildBruArgs(target, options).join(" ")}\nCWD: ${collectionPath}\n\n--- Output ---\n${result.output}`,
        },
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
      insecure,
      testsOnly,
      bail,
      tags,
      excludeTags,
      verbose,
    };

    // Run the entire collection ("." = collection root as target)
    const result = runBru(".", options, collectionPath);

    const statusLine = result.success
      ? "Collection run completed — all requests passed."
      : "Collection run completed — some requests failed.";

    // Extract summary from parsed JSON if available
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
// Start server
// ---------------------------------------------------------------------------
async function main() {
  // Warn early if the bru CLI is not available
  const bruCheck = spawnSync("bru", ["--version"], {
    encoding: "utf8",
    timeout: 5000,
    shell: process.platform === "win32",
  });
  if (bruCheck.error) {
    process.stderr.write(
      "Warning: 'bru' CLI not found in PATH. Install Bruno CLI: https://www.usebruno.com/\n"
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Write to stderr so the MCP protocol on stdout is not disturbed
  process.stderr.write("bru-mcp server started\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err}\n`);
  process.exit(1);
});
