/**
 * Well-known subdirectory names where Bruno collections are commonly placed.
 * Used by resolveCollection to find a collection without a full recursive walk.
 */
export declare const CONVENTION_DIRS: readonly ["bruno", ".bruno", "api-tests", "api", "tests"];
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
export declare function resolveCollection(startDir: string): string | undefined;
/**
 * Recursively walks startDir and returns all found bruno.json paths.
 * Skips node_modules, dist, and build directories.
 */
export declare function findBrunoCollections(startDir: string): string[];
/**
 * Resolves and validates a Bruno collection directory from either an explicit
 * collectionPath or an auto-detected path starting from startPath.
 *
 * Returns `{ collectionPath: string }` on success, or `{ error: string }` when:
 * - No collection could be resolved (missing, ambiguous, or invalid path)
 * - The resolved directory does not exist
 * - The resolved directory does not contain a bruno.json
 */
export declare function resolveAndValidateCollection(collectionPath: string | undefined, startPath: string | undefined): {
    collectionPath: string;
} | {
    error: string;
};
export declare function listRequests(collectionDir: string): {
    path: string;
    relativePath: string;
}[];
/** Returns all available environment names for a collection. */
export declare function listEnvironments(collectionDir: string): string[];
/**
 * Ensures that a resolved child path stays within the parent directory.
 * Used to prevent path traversal attacks.
 */
export declare function isWithinDirectory(parent: string, child: string): boolean;
/**
 * Extracts the last valid JSON object or array from a string.
 * Searches backwards to avoid being confused by preceding log output.
 */
export declare function extractJson(output: string): unknown;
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
export declare function buildBruArgs(target: string, options: RunOptions): string[];
/** Executes bru and returns the parsed result. */
export declare function runBru(target: string, options: RunOptions, cwd: string): {
    success: boolean;
    output: string;
    parsed?: unknown;
    error?: string;
};
//# sourceMappingURL=helpers.d.ts.map