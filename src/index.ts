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
  resolveAndValidateCollection,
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
    "Use this only when working with multiple collections or when auto-detection fails — " +
    "single-collection setups are resolved automatically by the other tools.",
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
        environments: envs,
        requestCount: requests.length,
      };
    });

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ collections: details }, null, 2),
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
    "Also shows available environments. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.",
  {
    collectionPath: z
      .string()
      .optional()
      .describe(
        "Path to the Bruno collection directory (the folder containing bruno.json). " +
          "Reuse from a previous response to skip auto-detection. " +
          "Takes precedence over startPath."
      ),
    startPath: z
      .string()
      .optional()
      .describe(
        "Directory to search for a Bruno collection. Checks well-known subdirectories " +
          "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
          "Ignored when collectionPath is provided."
      ),
  },
  async ({ collectionPath, startPath }) => {
    const validation = resolveAndValidateCollection(collectionPath, startPath);
    if ("error" in validation) {
      return {
        content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
        isError: true,
      };
    }
    const resolved = validation.collectionPath;

    const requests = listRequests(resolved);
    const environments = listEnvironments(resolved);

    // Group by folder
    const groups: Record<string, string[]> = {};
    for (const req of requests) {
      const folder = path.dirname(req.relativePath);
      const key = folder === "." ? "(root)" : folder;
      if (!groups[key]) groups[key] = [];
      groups[key].push(req.relativePath);
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              collectionPath: resolved,
              environments,
              requestsByFolder: groups,
              requests: requests.map((r) => r.relativePath),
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
    "Provide the path relative to the collection directory. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.",
  {
    collectionPath: z
      .string()
      .optional()
      .describe(
        "Path to the Bruno collection directory (containing bruno.json). " +
          "Reuse from a previous response to skip auto-detection. " +
          "Takes precedence over startPath."
      ),
    startPath: z
      .string()
      .optional()
      .describe(
        "Directory to search for a Bruno collection. Checks well-known subdirectories " +
          "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
          "Ignored when collectionPath is provided."
      ),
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
  async ({ collectionPath, startPath, target, env, envVars, recursive, insecure, testsOnly, bail, tags, excludeTags, verbose }) => {
    const validation = resolveAndValidateCollection(collectionPath, startPath);
    if ("error" in validation) {
      return {
        content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
        isError: true,
      };
    }
    const resolved = validation.collectionPath;

    if (!isWithinDirectory(resolved, target)) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ error: "Invalid target path: must be within the collection directory." }),
          },
        ],
        isError: true,
      };
    }

    const targetFull = path.join(resolved, target);
    if (!fs.existsSync(targetFull)) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: `Target not found: ${targetFull}`,
              hint: "Use bru_list_requests to see available requests.",
              collectionPath: resolved,
            }),
          },
        ],
        isError: true,
      };
    }

    const options: RunOptions = {
      env,
      envVars,
      recursive,
      insecure,
      testsOnly,
      bail,
      tags,
      excludeTags,
      verbose,
    };

    const result = runBru(target, options, resolved);

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              collectionPath: resolved,
              command: `bru ${buildBruArgs(target, options).join(" ")}`,
              success: result.success,
              output: result.output,
              ...(result.parsed ? { results: result.parsed } : {}),
              ...(result.error ? { error: result.error } : {}),
            },
            null,
            2
          ),
        },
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
    "Returns a summary of all results including pass/fail counts and individual request outcomes. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.",
  {
    collectionPath: z
      .string()
      .optional()
      .describe(
        "Path to the Bruno collection directory (containing bruno.json). " +
          "Reuse from a previous response to skip auto-detection. " +
          "Takes precedence over startPath."
      ),
    startPath: z
      .string()
      .optional()
      .describe(
        "Directory to search for a Bruno collection. Checks well-known subdirectories " +
          "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
          "Ignored when collectionPath is provided."
      ),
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
  async ({ collectionPath, startPath, env, envVars, tags, excludeTags, insecure, testsOnly, bail, verbose }) => {
    const validation = resolveAndValidateCollection(collectionPath, startPath);
    if ("error" in validation) {
      return {
        content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
        isError: true,
      };
    }
    const resolved = validation.collectionPath;

    const options: RunOptions = {
      env,
      envVars,
      recursive: true,
      insecure,
      testsOnly,
      bail,
      tags,
      excludeTags,
      verbose,
    };

    const result = runBru(".", options, resolved);

    // Extract summary from parsed JSON if available
    let summary: Record<string, unknown> | undefined;
    if (result.parsed && typeof result.parsed === "object" && !Array.isArray(result.parsed)) {
      const parsed = result.parsed as Record<string, unknown>;
      if ("summary" in parsed) {
        summary = parsed.summary as Record<string, unknown>;
      }
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              collectionPath: resolved,
              command: `bru ${buildBruArgs(".", options).join(" ")}`,
              success: result.success,
              ...(summary ? { summary } : {}),
              output: result.output,
              ...(result.parsed ? { results: result.parsed } : {}),
              ...(result.error ? { error: result.error } : {}),
            },
            null,
            2
          ),
        },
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
