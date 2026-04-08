# bru-mcp

An [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that exposes the [Bruno](https://www.usebruno.com/) CLI (`bru`) as tools for AI agents. It allows agents like Claude, GitHub Copilot, and others to discover, inspect, and execute Bruno API collections directly through the MCP protocol.

## Requirements

- [Node.js](https://nodejs.org/) 18 or later
- [Bruno CLI](https://docs.usebruno.com/bru-cli/overview) installed and available on your `PATH`

Install the Bruno CLI globally if you haven't already:

```bash
npm install -g @usebruno/cli
```

## Installation

Clone the repository and build:

```bash
git clone <repository-url>
cd bru-mcp
npm install
npm run build
```

## MCP Configuration

Add `bru-mcp` as an MCP server in your client's configuration. The server communicates over **stdio**.

### Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or the equivalent path on your platform:

```json
{
  "mcpServers": {
    "bru-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/bru-mcp/dist/src/index.js"]
    }
  }
}
```

### OpenCode

Edit your OpenCode MCP configuration:

```json
{
  "mcpServers": {
    "bru-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/bru-mcp/dist/src/index.js"]
    }
  }
}
```

### Via npx (no local clone needed)

Since the compiled output is included in the repository, you can use `npx` to run it directly from GitHub without cloning or building manually:

```json
{
  "mcpServers": {
    "bru-mcp": {
      "command": "npx",
      "args": ["github:h-mergel/bru-mcp"]
    }
  }
}
```

### Other MCP clients

Point any MCP-compatible client at `node /absolute/path/to/bru-mcp/dist/src/index.js` using the stdio transport.

## Tools

The server exposes four tools that form a natural workflow:

### `bru_find_collections`

Recursively scans a directory for Bruno collections (identified by `bruno.json` files). Use this first to discover what collections are available.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `startPath` | string | No | Directory to search from. Defaults to the current working directory. |

**Returns:** A list of collection paths, their available environments, and the number of requests in each.

---

### `bru_list_requests`

Lists all `.bru` request files in a collection, grouped by folder. Also shows available environments.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `collectionPath` | string | Yes | Path to the Bruno collection directory (the folder containing `bruno.json`). |

**Returns:** A grouped list of requests and available environments, plus a structured JSON representation.

---

### `bru_run`

Runs a specific request file or folder within a collection using the `bru` CLI.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `collectionPath` | string | Yes | Path to the Bruno collection directory. |
| `target` | string | Yes | Relative path to a `.bru` file or subfolder (e.g. `cards/find-cards.bru` or `cards`). |
| `env` | string | No | Environment name to use (e.g. `dev`, `prod`). Must exist in `environments/`. |
| `envVars` | object | No | Key-value pairs to override environment variables (e.g. `{"baseUrl": "http://localhost:3000"}`). |
| `recursive` | boolean | No | Run requests in subfolders recursively. Default: `false`. |
| `insecure` | boolean | No | Allow insecure (self-signed) TLS connections. Default: `false`. |
| `testsOnly` | boolean | No | Only run requests that have tests or assertions. Default: `false`. |
| `bail` | boolean | No | Stop after the first failing request. Default: `false`. |
| `tags` | string[] | No | Only run requests with these tags. |
| `excludeTags` | string[] | No | Exclude requests with these tags. |
| `verbose` | boolean | No | Enable verbose output. Default: `false`. |

**Returns:** The full CLI output, the constructed command, and parsed JSON results if available.

---

### `bru_run_collection`

Runs all requests in a collection recursively. Supports tag filtering and all the same options as `bru_run` (except `target` and `recursive`, which are implicit).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `collectionPath` | string | Yes | Path to the Bruno collection directory. |
| `env` | string | No | Environment name to use. |
| `envVars` | object | No | Key-value pairs to override environment variables. |
| `tags` | string[] | No | Only run requests with these tags. |
| `excludeTags` | string[] | No | Exclude requests with these tags. |
| `insecure` | boolean | No | Allow insecure TLS connections. Default: `false`. |
| `testsOnly` | boolean | No | Only run requests that have tests. Default: `false`. |
| `bail` | boolean | No | Stop after first failure. Default: `false`. |
| `verbose` | boolean | No | Enable verbose output. Default: `false`. |

**Returns:** A summary with total/passed/failed/skipped counts, the full CLI output, and parsed JSON results.

## Development

```bash
# Build
npm run build

# Watch mode (recompiles on changes)
npm run dev

# Run tests (builds first, then runs unit tests)
npm test
```

### Project structure

```
bru-mcp/
├── src/
│   ├── helpers.ts       # Pure helper functions (collection discovery, arg building, JSON extraction)
│   └── index.ts         # MCP server setup and tool definitions
├── test/
│   ├── helpers.test.ts  # Unit tests for all helper functions (45 tests)
│   └── fixtures/        # Static Bruno collection used by tests
│       └── sample-collection/
│           ├── bruno.json
│           ├── environments/
│           │   ├── dev.bru
│           │   └── prod.bru
│           ├── root-request.bru
│           ├── cards/
│           │   ├── find-cards.bru
│           │   └── create-card.bru
│           └── nested/
│               └── deep/
│                   └── nested-request.bru
├── dist/                # Compiled output (generated by tsc, included in repo for npx usage)
├── package.json
└── tsconfig.json
```

### Running tests

Tests are written using the built-in `node:test` runner and run against the compiled output in `dist/`:

```bash
npm test
```

The test command compiles the project first (`tsc`) and then runs the test files from `dist/test/`. No additional test framework is required.

## Security notes

- **Path traversal:** The `target` parameter in `bru_run` is validated to ensure it cannot escape the collection directory (e.g. `../../etc/passwd` is rejected).
- **Shell injection:** The `bru` process is spawned without a shell on Linux/macOS (`shell: true` is only enabled on Windows where `.cmd` wrappers require it), so shell metacharacters in arguments are not interpreted.

## License

MIT
