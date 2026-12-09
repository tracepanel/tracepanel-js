#!/usr/bin/env node
// `tracepanel run <command>`, `tracepanel dev`, `tracepanel mcp`: as the Python package's, for Node apps.

import { spawn } from "node:child_process";
import { agentBinary } from "./agent-binary.js";
import { loadConfig } from "./config.js";
import { mcpArgs } from "./mcp-command.js";

const HELP = `usage: tracepanel <command>
  run <command...>   run a Node command with Tracepanel on (node --import @tracepanel/js/register)
  dev [--port 8765]  run the agent in the foreground, with the console on http://127.0.0.1:8765/
  mcp [--values] [--apps] [--app-url URL] [--dir DIR]
                     an MCP server for AI coding agents, on stdin and stdout
  mcp install [--client NAMES] [--http] [...]
                     set that server up in this project for Claude Code, Cursor, VS Code or Codex
                     (--force, --no-instructions and the rest: tracepanel mcp install --help)
  mcp uninstall [--client NAMES] [--no-instructions]
                     take it out again`;

/** The agent's binary, or exit with one line on why there is none. */
function agent(): string {
  try {
    return agentBinary();
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  }
}

function exec(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const child = spawn(command, args, { stdio: "inherit", env });
  // Not there or not runnable (a TRACEPANEL_AGENT_BIN that names no binary): one line, no stack.
  child.on("error", (error) => {
    process.stderr.write(`tracepanel: ${command}: ${error.message}\n`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 1);
  });
}

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();

if (command === "run" && args.length > 0) {
  const register = new URL("./register.js", import.meta.url).href;
  const options = [process.env.NODE_OPTIONS, `--import ${register}`].filter(Boolean).join(" ");
  exec(args[0] as string, args.slice(1), { ...process.env, NODE_OPTIONS: options, TRACEPANEL_ENABLED: "1" });
} else if (command === "dev") {
  const port = args[args.indexOf("--port") + 1] && args.includes("--port") ? args[args.indexOf("--port") + 1] : "8765";
  exec(agent(), ["--dir", config.storeDir, "--serve", `127.0.0.1:${port}`]);
} else if (command === "mcp") {
  exec(agent(), mcpArgs(args, config.storeDir, process.env.npm_config_user_agent));
} else {
  process.stdout.write(`${HELP}\n`);
  process.exit(command ? 2 : 0);
}
