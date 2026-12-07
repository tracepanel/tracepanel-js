// @tracepanel/js/vite: the widget and the browser recording in the page, and the backend's console on Vite's origin,
// for this machine only, with the backend's agent started when none runs yet.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { tracepanel } from "../src/vite.js";

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

const FAKE = fileURLToPath(new URL("./fake-agent.mjs", import.meta.url));
let root: string;
let servers: Server[] = [];

/** The plugin's middleware under /__tracepanel__/, as Vite mounts it (the prefix taken off the URL). */
function middleware(options: Parameters<typeof tracepanel>[0]): Handler {
  let handler: Handler | undefined;
  tracepanel(options).configureServer({
    config: { root },
    middlewares: { use: (_path, use) => (handler = use) },
  });
  if (!handler) throw new Error("the plugin mounted nothing");
  return handler;
}

/** An HTTP server on this machine around a handler; its address. */
async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Vite's server with the plugin: /__tracepanel__/<path> reaches the middleware as /<path>. */
async function vite(options: Parameters<typeof tracepanel>[0]): Promise<string> {
  const handler = middleware(options);
  return serve((req, res) => {
    req.url = (req.url ?? "/").replace(/^\/__tracepanel__/, "");
    handler(req, res, () => undefined);
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tracepanel-vite-test-"));
  mkdirSync(join(root, "backend"));
  mkdirSync(join(root, "front"));
  root = join(root, "front");
  process.env.TRACEPANEL_AGENT_BIN = FAKE;
  delete process.env.TRACEPANEL_CONSOLE;
  delete process.env.TRACEPANEL_DIR;
});

afterEach(() => {
  for (const server of servers) server.close();
  servers = [];
  rmSync(join(root, ".."), { recursive: true, force: true });
});

test("a client on another machine gets no console", () => {
  const handler = middleware({ dir: "../backend" });
  const answer: { status?: number; body?: string } = {};
  const res = {
    writeHead: (status: number) => (answer.status = status),
    end: (body: string) => (answer.body = body),
  } as unknown as ServerResponse;

  handler({ url: "/api/traces", socket: { remoteAddress: "10.0.0.5" } } as IncomingMessage, res, () => undefined);

  expect(answer).toEqual({ status: 403, body: "The Tracepanel console answers on this machine only." });
});

test("the page's first load starts the backend's agent when none runs, and gets its console", async () => {
  const base = await vite({ dir: "../backend" });

  const response = await fetch(`${base}/__tracepanel__/widget.min.js`);

  expect([response.status, await response.text()]).toEqual([200, "console /widget.min.js"]);
});

test("a store given by its absolute path is where the console is found", async () => {
  process.env.TRACEPANEL_DIR = join(root, "..", "backend", "store");
  const base = await vite({ dir: "../backend" });

  const response = await fetch(`${base}/__tracepanel__/widget.min.js`);

  expect([response.status, await response.text()]).toEqual([200, "console /widget.min.js"]);
});

test("a console given is used as it is, nothing started", async () => {
  const backend = await serve((req, res) => res.end(`backend ${req.url}`));
  const base = await vite({ console: `${backend}/__tracepanel__/` });

  expect(await (await fetch(`${base}/__tracepanel__/api/counts`)).text()).toBe("backend /__tracepanel__/api/counts");
});

/** A console that answers with the Authorization and Cookie headers it got. */
function echoingConsole(): Promise<string> {
  return serve((req, res) =>
    res.end(JSON.stringify({ authorization: req.headers.authorization ?? null, cookie: req.headers.cookie ?? null })),
  );
}

test("the backend's store's token goes to its console, in place of the page's own Authorization", async () => {
  const console = await echoingConsole();
  const store = join(root, "..", "backend", ".tracepanel");
  mkdirSync(store);
  writeFileSync(join(store, "console.addr"), `${console}/\n`);
  writeFileSync(join(store, "agent.token"), "s3cret\n");
  const base = await vite({ dir: "../backend" });

  const answer = await fetch(`${base}/__tracepanel__/api/traces`, {
    headers: { authorization: "Bearer the-app-s", cookie: "tracepanel_profile=1" },
  });

  expect(await answer.json()).toEqual({ authorization: "Bearer s3cret", cookie: "tracepanel_profile=1" });
});

test("TRACEPANEL_AGENT_TOKEN goes to a console given", async () => {
  process.env.TRACEPANEL_AGENT_TOKEN = " from-env ";
  try {
    const base = await vite({ console: `${await echoingConsole()}/` });

    const answer = await fetch(`${base}/__tracepanel__/api/traces`);

    expect(await answer.json()).toEqual({ authorization: "Bearer from-env", cookie: null });
  } finally {
    delete process.env.TRACEPANEL_AGENT_TOKEN;
  }
});

test("without a token no Authorization goes to the console, not even the page's", async () => {
  const base = await vite({ console: `${await echoingConsole()}/` });

  const answer = await fetch(`${base}/__tracepanel__/api/traces`, { headers: { authorization: "Bearer the-app-s" } });

  expect(await answer.json()).toEqual({ authorization: null, cookie: null });
});

test("a console given that doesn't answer: the page says to start the backend, and reloads until it answers", async () => {
  const base = await vite({ console: "http://127.0.0.1:9/__tracepanel__/" });

  const response = await fetch(`${base}/__tracepanel__/`, { headers: { accept: "text/html" } });
  const page = await response.text();

  expect([response.status, response.headers.get("retry-after")]).toEqual([503, "2"]);
  expect(page).toContain('<meta http-equiv="refresh" content="2">');
  expect(page).toContain(
    "<p>No console answers at http://127.0.0.1:9/__tracepanel__/: start the backend in development, or correct the plugin&#39;s console option (TRACEPANEL_CONSOLE).</p>",
  );
});

test("the page gets the widget, and the recording that leaves Vite's own client out", () => {
  const tags = tracepanel({ browser: { service: "shop-web" } }).transformIndexHtml();

  expect(tags.map((tag) => tag.attrs)).toEqual([
    { type: "module" },
    {
      src: "/__tracepanel__/widget.min.js",
      "data-tracepanel-api": "/__tracepanel__/",
      "data-tracepanel-runtime": "Browser",
      defer: true,
    },
  ]);
  expect(JSON.parse(tags[0]?.children?.match(/record\((.*)\);$/)?.[1] ?? "null")).toEqual({
    api: "/__tracepanel__/",
    ignoreSources: ["/@vite/", "/@react-refresh"],
    service: "shop-web",
  });
});

test("browser: false leaves the recording out", () => {
  expect(
    tracepanel({ browser: false })
      .transformIndexHtml()
      .map((tag) => tag.attrs.src),
  ).toEqual(["/__tracepanel__/widget.min.js"]);
});

/** The plugin on a project whose package.json lists `deps`, those in `installed` in its node_modules at a version. */
function onProject(deps: Record<string, string>, installed: Record<string, string> = {}) {
  writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: deps, devDependencies: {} }));
  for (const [pkg, version] of Object.entries(installed)) {
    mkdirSync(join(root, "node_modules", pkg), { recursive: true });
    writeFileSync(join(root, "node_modules", pkg, "package.json"), JSON.stringify({ name: pkg, version }));
  }
  const plugin = tracepanel();
  plugin.configResolved({ root });
  const [recording, widget] = plugin.transformIndexHtml();
  return {
    runtime: widget?.attrs["data-tracepanel-runtime"],
    framework: JSON.parse(recording?.children?.match(/record\((.*)\);$/)?.[1] ?? "null")?.framework,
  };
}

test("the page's framework, with its installed version, is what the pill says served it and what the console names", () => {
  expect(onProject({ react: "^19.2.0", "react-dom": "^19.2.0" }, { react: "19.2.1" })).toEqual({
    runtime: "Browser · React 19.2.1",
    framework: "React 19.2.1",
  });
  // An app on preact/compat lists react too: it is Preact.
  expect(onProject({ preact: "^10.27.0", react: "npm:@preact/compat" }, { preact: "10.27.2" })).toEqual({
    runtime: "Browser · Preact 10.27.2",
    framework: "Preact 10.27.2",
  });
});

test("a framework not installed yet is named without a version; a project with none is the browser", () => {
  expect(onProject({ vue: "^3.6.0" })).toEqual({ runtime: "Browser · Vue", framework: "Vue" });
  expect(onProject({ lodash: "^4.17.21" })).toEqual({ runtime: "Browser", framework: undefined });
});
