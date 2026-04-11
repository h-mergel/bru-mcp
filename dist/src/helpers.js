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
exports.CONVENTION_DIRS = void 0;
exports.resolveCollection = resolveCollection;
exports.findBrunoCollections = findBrunoCollections;
exports.resolveAndValidateCollection = resolveAndValidateCollection;
exports.listRequests = listRequests;
exports.listEnvironments = listEnvironments;
exports.isWithinDirectory = isWithinDirectory;
exports.extractJson = extractJson;
exports.buildBruArgs = buildBruArgs;
exports.runBru = runBru;
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------
/**
 * Well-known subdirectory names where Bruno collections are commonly placed.
 * Used by resolveCollection to find a collection without a full recursive walk.
 */
exports.CONVENTION_DIRS = ["bruno", ".bruno", "api-tests", "api", "tests"];
/**
 * Resolves a single Bruno collection directory from a starting path.
 *
 * Resolution order:
 * 1. startDir itself contains bruno.json
 * 2. One of CONVENTION_DIRS directly under startDir contains bruno.json
 * 3. Recursive search (findBrunoCollections) — only if exactly one result
 *
 * Returns the collection directory path, or undefined if zero or multiple
 * collections are found (ambiguous).
 */
function resolveCollection(startDir) {
    // Guard: return early if startDir does not exist
    if (!fs.existsSync(startDir)) {
        return undefined;
    }
    // 1. startDir is already a collection
    if (fs.existsSync(path.join(startDir, "bruno.json"))) {
        return startDir;
    }
    // 2. Check well-known convention subdirectories
    for (const name of exports.CONVENTION_DIRS) {
        const candidate = path.join(startDir, name);
        if (fs.existsSync(path.join(candidate, "bruno.json"))) {
            return candidate;
        }
    }
    // 3. Fallback: recursive search — only unambiguous if exactly one result
    const found = findBrunoCollections(startDir);
    if (found.length === 1) {
        return path.dirname(found[0]);
    }
    return undefined;
}
/**
 * Recursively walks startDir and returns all found bruno.json paths.
 * Skips node_modules, dist, and build directories.
 */
function findBrunoCollections(startDir) {
    const results = [];
    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (entry.isFile() && entry.name === "bruno.json") {
                results.push(path.join(dir, entry.name));
            }
            if (entry.isDirectory() &&
                entry.name !== "node_modules" &&
                entry.name !== "dist" &&
                entry.name !== "build") {
                walk(path.join(dir, entry.name));
            }
        }
    }
    walk(startDir);
    return results;
}
/**
 * Resolves and validates a Bruno collection directory from either an explicit
 * collectionPath or an auto-detected path starting from startPath.
 *
 * Returns `{ collectionPath: string }` on success, or `{ error: string }` when:
 * - No collection could be resolved (missing, ambiguous, or invalid path)
 * - The resolved directory does not exist
 * - The resolved directory does not contain a bruno.json
 */
function resolveAndValidateCollection(collectionPath, startPath) {
    let resolved = collectionPath;
    if (!resolved) {
        const base = startPath ?? process.cwd();
        resolved = resolveCollection(base);
        if (!resolved) {
            return {
                error: "No unique Bruno collection found. " +
                    "Provide collectionPath directly or use bru_find_collections to see all available collections.",
            };
        }
    }
    if (!fs.existsSync(resolved)) {
        return { error: `Collection directory not found: ${resolved}` };
    }
    if (!fs.existsSync(path.join(resolved, "bruno.json"))) {
        return {
            error: `No bruno.json found in ${resolved}. Is this a valid Bruno collection?`,
        };
    }
    return { collectionPath: resolved };
}
function listRequests(collectionDir) {
    const results = [];
    function walk(dir) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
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
function listEnvironments(collectionDir) {
    const envDir = path.join(collectionDir, "environments");
    try {
        return fs
            .readdirSync(envDir)
            .filter((f) => f.endsWith(".bru"))
            .map((f) => f.replace(/\.bru$/, ""));
    }
    catch {
        return [];
    }
}
/**
 * Ensures that a resolved child path stays within the parent directory.
 * Used to prevent path traversal attacks.
 */
function isWithinDirectory(parent, child) {
    const resolvedParent = path.resolve(parent);
    const resolvedChild = path.resolve(parent, child);
    return (resolvedChild.startsWith(resolvedParent + path.sep) ||
        resolvedChild === resolvedParent);
}
/**
 * Extracts the last valid JSON object or array from a string.
 * Searches backwards to avoid being confused by preceding log output.
 */
function extractJson(output) {
    // Try parsing the entire trimmed output first (ideal case: pure JSON)
    try {
        return JSON.parse(output.trim());
    }
    catch { }
    // Search backwards for the last closing bracket and find its matching opener
    for (let i = output.length - 1; i >= 0; i--) {
        const ch = output[i];
        if (ch !== "}" && ch !== "]")
            continue;
        const opener = ch === "}" ? "{" : "[";
        let depth = 0;
        for (let j = i; j >= 0; j--) {
            if (output[j] === ch)
                depth++;
            if (output[j] === opener)
                depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(output.substring(j, i + 1));
                }
                catch {
                    break; // not valid JSON at this position, keep searching
                }
            }
        }
    }
    return undefined;
}
/** Constructs the bru CLI arguments from the given options. */
function buildBruArgs(target, options) {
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
function runBru(target, options, cwd) {
    const bruBin = "bru";
    const args = buildBruArgs(target, options);
    const result = (0, child_process_1.spawnSync)(bruBin, args, {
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
//# sourceMappingURL=helpers.js.map