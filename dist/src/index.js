#!/usr/bin/env node
"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const mcp_js_1 = require("@modelcontextprotocol/sdk/server/mcp.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const zod_1 = require("zod");
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const helpers_js_1 = require("./helpers.js");
// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------
const server = new mcp_js_1.McpServer({
    name: "bru-mcp",
    version: "1.0.0",
});
// ---------------------------------------------------------------------------
// Tool: bru_find_collections
// ---------------------------------------------------------------------------
server.tool("bru_find_collections", "Find all Bruno API collections (bruno.json files) starting from a directory. " +
    "Use this only when working with multiple collections or when auto-detection fails — " +
    "single-collection setups are resolved automatically by the other tools.", {
    startPath: zod_1.z
        .string()
        .optional()
        .describe("Directory to start searching from. Defaults to current working directory."),
}, async ({ startPath }) => {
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
    const collections = (0, helpers_js_1.findBrunoCollections)(searchRoot);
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
        const envs = (0, helpers_js_1.listEnvironments)(dir);
        const requests = (0, helpers_js_1.listRequests)(dir);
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
});
// ---------------------------------------------------------------------------
// Tool: bru_list_requests
// ---------------------------------------------------------------------------
server.tool("bru_list_requests", "List all request files (.bru) in a Bruno collection, grouped by folder. " +
    "Also shows available environments. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.", {
    collectionPath: zod_1.z
        .string()
        .optional()
        .describe("Path to the Bruno collection directory (the folder containing bruno.json). " +
        "Reuse from a previous response to skip auto-detection. " +
        "Takes precedence over startPath."),
    startPath: zod_1.z
        .string()
        .optional()
        .describe("Directory to search for a Bruno collection. Checks well-known subdirectories " +
        "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
        "Ignored when collectionPath is provided."),
}, async ({ collectionPath, startPath }) => {
    const validation = (0, helpers_js_1.resolveAndValidateCollection)(collectionPath, startPath);
    if ("error" in validation) {
        return {
            content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
            isError: true,
        };
    }
    const resolved = validation.collectionPath;
    const requests = (0, helpers_js_1.listRequests)(resolved);
    const environments = (0, helpers_js_1.listEnvironments)(resolved);
    // Group by folder
    const groups = {};
    for (const req of requests) {
        const folder = path.dirname(req.relativePath);
        const key = folder === "." ? "(root)" : folder;
        if (!groups[key])
            groups[key] = [];
        groups[key].push(req.relativePath);
    }
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    collectionPath: resolved,
                    environments,
                    requestsByFolder: groups,
                    requests: requests.map((r) => r.relativePath),
                }, null, 2),
            },
        ],
    };
});
// ---------------------------------------------------------------------------
// Tool: bru_run
// ---------------------------------------------------------------------------
server.tool("bru_run", "Run a specific Bruno request file or folder of requests using the bru CLI. " +
    "Returns full results including HTTP status, response body, and test results. " +
    "Provide the path relative to the collection directory. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.", {
    collectionPath: zod_1.z
        .string()
        .optional()
        .describe("Path to the Bruno collection directory (containing bruno.json). " +
        "Reuse from a previous response to skip auto-detection. " +
        "Takes precedence over startPath."),
    startPath: zod_1.z
        .string()
        .optional()
        .describe("Directory to search for a Bruno collection. Checks well-known subdirectories " +
        "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
        "Ignored when collectionPath is provided."),
    target: zod_1.z
        .string()
        .describe("Relative path to a .bru request file or subfolder within the collection. " +
        "E.g. 'cards/find-cards.bru' or 'cards' to run all in folder."),
    env: zod_1.z
        .string()
        .optional()
        .describe("Environment name to use (e.g. 'dev', 'prod'). Must exist in environments/."),
    envVars: zod_1.z
        .record(zod_1.z.string(), zod_1.z.string())
        .optional()
        .describe("Key-value pairs to override environment variables, e.g. {\"baseUrl\": \"http://localhost:3000\"}."),
    recursive: zod_1.z
        .boolean()
        .optional()
        .describe("Run requests in subfolders recursively. Default: false."),
    insecure: zod_1.z
        .boolean()
        .optional()
        .describe("Allow insecure (self-signed) TLS connections. Default: false."),
    testsOnly: zod_1.z
        .boolean()
        .optional()
        .describe("Only run requests that have tests or assertions. Default: false."),
    bail: zod_1.z
        .boolean()
        .optional()
        .describe("Stop after the first failing request. Default: false."),
    tags: zod_1.z
        .array(zod_1.z.string())
        .optional()
        .describe("Only run requests with these tags."),
    excludeTags: zod_1.z
        .array(zod_1.z.string())
        .optional()
        .describe("Exclude requests with these tags."),
    verbose: zod_1.z
        .boolean()
        .optional()
        .describe("Enable verbose output for debugging. Default: false."),
}, async ({ collectionPath, startPath, target, env, envVars, recursive, insecure, testsOnly, bail, tags, excludeTags, verbose }) => {
    const validation = (0, helpers_js_1.resolveAndValidateCollection)(collectionPath, startPath);
    if ("error" in validation) {
        return {
            content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
            isError: true,
        };
    }
    const resolved = validation.collectionPath;
    if (!(0, helpers_js_1.isWithinDirectory)(resolved, target)) {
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
    const options = {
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
    const result = (0, helpers_js_1.runBru)(target, options, resolved);
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    collectionPath: resolved,
                    command: `bru ${(0, helpers_js_1.buildBruArgs)(target, options).join(" ")}`,
                    success: result.success,
                    output: result.output,
                    ...(result.parsed ? { results: result.parsed } : {}),
                    ...(result.error ? { error: result.error } : {}),
                }, null, 2),
            },
        ],
        isError: !result.success,
    };
});
// ---------------------------------------------------------------------------
// Tool: bru_run_collection
// ---------------------------------------------------------------------------
server.tool("bru_run_collection", "Run all requests in a Bruno collection recursively. Optionally filter by tags or environment. " +
    "Returns a summary of all results including pass/fail counts and individual request outcomes. " +
    "Provide collectionPath directly (reuse from a previous response to skip detection), " +
    "or provide startPath to auto-detect the collection.", {
    collectionPath: zod_1.z
        .string()
        .optional()
        .describe("Path to the Bruno collection directory (containing bruno.json). " +
        "Reuse from a previous response to skip auto-detection. " +
        "Takes precedence over startPath."),
    startPath: zod_1.z
        .string()
        .optional()
        .describe("Directory to search for a Bruno collection. Checks well-known subdirectories " +
        "(bruno, .bruno, api-tests, api, tests) first, then falls back to a recursive search. " +
        "Ignored when collectionPath is provided."),
    env: zod_1.z
        .string()
        .optional()
        .describe("Environment name to use (e.g. 'dev', 'prod')."),
    envVars: zod_1.z
        .record(zod_1.z.string(), zod_1.z.string())
        .optional()
        .describe("Key-value pairs to override environment variables."),
    tags: zod_1.z
        .array(zod_1.z.string())
        .optional()
        .describe("Only run requests with these tags."),
    excludeTags: zod_1.z
        .array(zod_1.z.string())
        .optional()
        .describe("Exclude requests with these tags."),
    insecure: zod_1.z
        .boolean()
        .optional()
        .describe("Allow insecure TLS connections. Default: false."),
    testsOnly: zod_1.z
        .boolean()
        .optional()
        .describe("Only run requests that have tests or assertions. Default: false."),
    bail: zod_1.z
        .boolean()
        .optional()
        .describe("Stop after first failure. Default: false."),
    verbose: zod_1.z
        .boolean()
        .optional()
        .describe("Enable verbose output. Default: false."),
}, async ({ collectionPath, startPath, env, envVars, tags, excludeTags, insecure, testsOnly, bail, verbose }) => {
    const validation = (0, helpers_js_1.resolveAndValidateCollection)(collectionPath, startPath);
    if ("error" in validation) {
        return {
            content: [{ type: "text", text: JSON.stringify({ error: validation.error, startPath: startPath ?? process.cwd() }) }],
            isError: true,
        };
    }
    const resolved = validation.collectionPath;
    const options = {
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
    const result = (0, helpers_js_1.runBru)(".", options, resolved);
    // Extract summary from parsed JSON if available
    let summary;
    if (result.parsed && typeof result.parsed === "object" && !Array.isArray(result.parsed)) {
        const parsed = result.parsed;
        if ("summary" in parsed) {
            summary = parsed.summary;
        }
    }
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    collectionPath: resolved,
                    command: `bru ${(0, helpers_js_1.buildBruArgs)(".", options).join(" ")}`,
                    success: result.success,
                    ...(summary ? { summary } : {}),
                    output: result.output,
                    ...(result.parsed ? { results: result.parsed } : {}),
                    ...(result.error ? { error: result.error } : {}),
                }, null, 2),
            },
        ],
        isError: !result.success,
    };
});
// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------
async function main() {
    // Warn early if the bru CLI is not available
    const bruCheck = (0, child_process_1.spawnSync)("bru", ["--version"], {
        encoding: "utf8",
        timeout: 5000,
        shell: process.platform === "win32",
    });
    if (bruCheck.error) {
        process.stderr.write("Warning: 'bru' CLI not found in PATH. Install Bruno CLI: https://www.usebruno.com/\n");
    }
    const transport = new stdio_js_1.StdioServerTransport();
    await server.connect(transport);
    // Write to stderr so the MCP protocol on stdout is not disturbed
    process.stderr.write("bru-mcp server started\n");
}
main().catch((err) => {
    process.stderr.write(`Fatal error: ${err}\n`);
    process.exit(1);
});
//# sourceMappingURL=index.js.map