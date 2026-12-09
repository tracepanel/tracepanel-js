// `tracepanel dev` and `tracepanel mcp`: the agent's binary, or one line on why there is none.
import { expect, test } from "vitest";
import { agentBinary } from "../src/agent-binary.js";

test("the binary @tracepanel/agent installed", () => {
  expect(agentBinary(() => ({ binaryPath: () => "/app/node_modules/tracepanel-agent" }))).toBe(
    "/app/node_modules/tracepanel-agent",
  );
});

test("a platform package left out: the agent's line, which names it and TRACEPANEL_AGENT_BIN", () => {
  const missing = () => ({
    binaryPath() {
      throw new Error(
        "tracepanel-agent: @tracepanel/agent-darwin-arm64 is not installed. It may have been left out (npm " +
          "--omit=optional), or there is no build for this platform: set TRACEPANEL_AGENT_BIN to an agent built for it.",
      );
    },
  });

  expect(() => agentBinary(missing)).toThrow(
    new Error(
      "tracepanel-agent: @tracepanel/agent-darwin-arm64 is not installed. It may have been left out (npm " +
        "--omit=optional), or there is no build for this platform: set TRACEPANEL_AGENT_BIN to an agent built for it.",
    ),
  );
});

test("no @tracepanel/agent at all: one line instead of the require stack", () => {
  const missing = () => {
    throw new Error("Cannot find module '@tracepanel/agent'\nRequire stack:\n- /app/node_modules/@tracepanel/js");
  };

  expect(() => agentBinary(missing)).toThrow(
    new Error(
      "tracepanel: @tracepanel/agent is not installed (it comes with @tracepanel/js): reinstall, or set " +
        "TRACEPANEL_AGENT_BIN to a tracepanel-agent binary.",
    ),
  );
});
