// `tracepanel mcp`: the agent's arguments, and the command `mcp install` sets up for each package manager.
import { expect, test } from "vitest";
import { mcpArgs, mcpCommand } from "../src/mcp-command.js";

test("the MCP server runs on the project's store, or on the --dir given", () => {
  expect(mcpArgs([], "/app/.tracepanel", undefined)).toEqual(["mcp", "--dir", "/app/.tracepanel"]);
  expect(mcpArgs(["--values", "--dir", ".tp"], "/app/.tracepanel", undefined)).toEqual([
    "mcp",
    "--values",
    "--dir",
    ".tp",
  ]);
  expect(mcpArgs(["--apps", "--app-url", "http://127.0.0.1:3000"], "/app/.tracepanel", undefined)).toEqual([
    "mcp",
    "--dir",
    "/app/.tracepanel",
    "--apps",
    "--app-url",
    "http://127.0.0.1:3000",
  ]);
});

test("mcp install sets up the command of the package manager that ran it", () => {
  expect({
    npm: mcpCommand("npm/11.20.0 node/v26.11.1 darwin arm64 workspaces/false"),
    pnpm: mcpCommand("pnpm/10.20.0 npm/? node/v24.11.0 darwin arm64"),
    yarn1: mcpCommand("yarn/1.22.22 npm/? node/v24.11.0 darwin arm64"),
    yarn4: mcpCommand("yarn/4.10.3 npm/? node/v24.11.0 darwin arm64"),
    bun: mcpCommand("bun/1.3.4 npm/? node/v24.3.0 darwin arm64"),
    none: mcpCommand(undefined),
  }).toEqual({
    npm: "npx @tracepanel/js mcp",
    pnpm: "pnpm exec tracepanel mcp",
    yarn1: "yarn --silent tracepanel mcp",
    yarn4: "yarn tracepanel mcp",
    bun: "bun run tracepanel mcp",
    none: undefined,
  });

  expect(mcpArgs(["install", "--client", "cursor", "--values", "--apps"], "/app/.tracepanel", "pnpm/10.20.0")).toEqual([
    "mcp",
    "install",
    "--client",
    "cursor",
    "--values",
    "--apps",
    "--command",
    "pnpm exec tracepanel mcp",
    "--invoked-as",
    "pnpm exec tracepanel mcp install",
  ]);
  // Its own --command; no package manager (the agent finds the project's); uninstall as given.
  expect(mcpArgs(["install", "--command", "tracepanel-agent mcp"], "/s", "npm/11.0.0")).toEqual([
    "mcp",
    "install",
    "--command",
    "tracepanel-agent mcp",
    "--invoked-as",
    "npx @tracepanel/js mcp install",
  ]);
  expect(mcpArgs(["install"], "/s", undefined)).toEqual(["mcp", "install"]);
  // --http: the console's URL in the configs, no command.
  expect(mcpArgs(["install", "--http"], "/s", "npm/11.0.0")).toEqual([
    "mcp",
    "install",
    "--http",
    "--invoked-as",
    "npx @tracepanel/js mcp install",
  ]);
  // Its own --invoked-as, as given.
  expect(mcpArgs(["install", "--invoked-as", "tp"], "/s", "bun/1.3.4")).toEqual([
    "mcp",
    "install",
    "--invoked-as",
    "tp",
    "--command",
    "bun run tracepanel mcp",
  ]);
  expect(mcpArgs(["uninstall", "--client", "all"], "/s", "npm/11.0.0")).toEqual([
    "mcp",
    "uninstall",
    "--client",
    "all",
  ]);
});
