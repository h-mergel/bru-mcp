/**
 * Recursively walks startDir and returns all found bruno.json paths.
 * Skips node_modules, dist, and build directories.
 */
export declare function findBrunoCollections(startDir: string): string[];
/** Lists all .bru request files in a collection (excluding environment files). */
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
export declare function extractJson(output: string): unknown | undefined;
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