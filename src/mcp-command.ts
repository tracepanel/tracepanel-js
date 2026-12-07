// What `tracepanel mcp ...` hands the agent: the MCP server on this project's store, or `mcp install` and
// `mcp uninstall`, which set it up in the project's coding agents with this package's own command.

/**
 * How a coding agent runs `tracepanel mcp`: by the package manager that ran this command (its
 * npm_config_user_agent). Undefined when none did: the agent then finds it from the project.
 */
export function mcpCommand(userAgent: string | undefined): string | undefined {
  const [name, version] = (userAgent?.split(" ")[0] ?? "").split("/");
  switch (name) {
    case "npm":
      return "npx @tracepanel/js mcp";
    case "pnpm":
      return "pnpm exec tracepanel mcp";
    case "bun":
      return "bun run tracepanel mcp";
    case "yarn":
      // Yarn 1 says what it runs on stdout, where the MCP messages go, unless --silent.
      return version?.startsWith("1.") ? "yarn --silent tracepanel mcp" : "yarn tracepanel mcp";
    default:
      return undefined;
  }
}

/** The agent's arguments for `tracepanel mcp` with `args` after it. */
export function mcpArgs(args: string[], storeDir: string, userAgent: string | undefined): string[] {
  const [sub] = args;
  if (sub === "install" || sub === "uninstall") {
    const own = sub === "install" ? mcpCommand(userAgent) : undefined;
    // --http: the console's URL in the configs, no command.
    const command = !args.includes("--command") && !args.includes("--http") ? own : undefined;
    // What the agent's hints say to run again: this command, not tracepanel-agent, which PATH lacks.
    const invokedAs = own && !args.includes("--invoked-as") ? `${own} install` : undefined;
    return [
      "mcp",
      ...args,
      ...(command ? ["--command", command] : []),
      ...(invokedAs ? ["--invoked-as", invokedAs] : []),
    ];
  }
  // The rest as given (--values, --apps, --app-url, ...), on the project's store unless --dir names another.
  return ["mcp", ...(args.includes("--dir") ? [] : ["--dir", storeDir]), ...args];
}
