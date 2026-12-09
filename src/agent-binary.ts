// The agent's binary for `tracepanel dev` and `tracepanel mcp`: found, or one line on why not.

import { createRequire } from "node:module";

/** The agent's binary: TRACEPANEL_AGENT_BIN, or the one npm installed. Throws an Error whose message is one line. */
export function agentBinary(load: () => unknown = () => createRequire(import.meta.url)("@tracepanel/agent")): string {
  let agent: { binaryPath(): string };
  try {
    agent = load() as { binaryPath(): string };
  } catch {
    throw new Error(
      "tracepanel: @tracepanel/agent is not installed (it comes with @tracepanel/js): reinstall, or set " +
        "TRACEPANEL_AGENT_BIN to a tracepanel-agent binary.",
    );
  }
  try {
    return agent.binaryPath();
  } catch (error) {
    // The agent's own: which platform package is missing (npm --omit=optional, or no build for this platform), and
    // that TRACEPANEL_AGENT_BIN can point at a binary.
    throw new Error((error instanceof Error ? error.message : String(error)).split("\n")[0]);
  }
}
