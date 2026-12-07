// An SPA on Vite's dev server gets the widget, whatever serves its API (Express, Nest, Django, FastAPI):
//
//   // vite.config.ts
//   import { tracepanel } from "@tracepanel/js/vite";
//   export default { plugins: [tracepanel({ dir: "../backend" })] };
//
// index.html gets widget.min.js, and /__tracepanel__/ on Vite's own origin goes to the console of the backend
// project's agent, so the widget and its console share the page's origin. The API's responses carry their trace's
// id; across origins they expose it to the page (the SDKs do that for CORS responses).
//
// Only this machine reaches the console here, whatever address Vite listens on (`vite --host` for a phone): the
// backend sees the proxy's own address, so its own local-only checks (switching the user) would let anyone through.

import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { type NoConsole, noConsole, Starter } from "./agent.js";
import { agentToken } from "./config.js";
import { answeredHere, forward, PREFIX, unavailable } from "./proxy.js";

export interface TracepanelViteOptions {
  /** The backend project's directory, where its .tracepanel/ is. By default Vite's root and the folders above it. */
  dir?: string;
  /** The console's address itself, such as http://127.0.0.1:8765/ (`tracepanel dev`). TRACEPANEL_CONSOLE too. */
  console?: string;
  /**
   * Record the pages in the browser too (@tracepanel/js/browser): each view, its calls with a traceparent to the
   * backend's traces, its errors and its console. On unless false; `{ service, propagateTo }` sets its options.
   */
  browser?: false | { service?: string; propagateTo?: string[] };
}

interface ViteServer {
  config: { root: string };
  middlewares: {
    use(path: string, handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): void;
  };
}

interface Plugin {
  name: string;
  apply: "serve";
  configResolved(config: { root: string }): void;
  configureServer(server: ViteServer): void;
  transformIndexHtml(): {
    tag: string;
    attrs: Record<string, string | boolean>;
    children?: string;
    injectTo: "head-prepend";
  }[];
}

/** The console's address: given, or what the project's agent wrote in .tracepanel/console.addr. */
function consoleAddress(options: TracepanelViteOptions, root: string): string | undefined {
  const given = options.console ?? process.env.TRACEPANEL_CONSOLE;
  if (given) return given;
  const store = foundStore(root, options);
  return store ? read(join(store, "console.addr")) : undefined;
}

/** The backend project's store with a console's address in it: its `dir`'s, else Vite's root's or a folder's above. */
function foundStore(root: string, options: TracepanelViteOptions): string | undefined {
  const store = process.env.TRACEPANEL_DIR ?? ".tracepanel";
  // A store given by its absolute path is the one: no folder to look up from.
  if (isAbsolute(store)) return store;
  let folder = options.dir ? resolve(root, options.dir) : root;
  for (;;) {
    if (existsSync(join(folder, store, "console.addr"))) return join(folder, store);
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
}

/** The store's token for a console that asks for it: TRACEPANEL_AGENT_TOKEN, or the backend's store's agent.token. */
function consoleToken(options: TracepanelViteOptions, root: string): string | undefined {
  const given = options.console ?? process.env.TRACEPANEL_CONSOLE;
  return agentToken(given ? undefined : foundStore(root, options));
}

/** An address file's address, if it has one. */
function read(file: string): string | undefined {
  return existsSync(file) ? readFileSync(file, "utf8").trim() || undefined : undefined;
}

/**
 * Where the backend project keeps its store, for an agent the plugin starts itself: its `dir`, else Vite's root. None
 * when the console is given (a backend that serves its own, as Django does, starts its agent itself).
 */
function storeDir(options: TracepanelViteOptions, root: string): string | undefined {
  if (options.console ?? process.env.TRACEPANEL_CONSOLE) return undefined;
  return resolve(root, options.dir ?? ".", process.env.TRACEPANEL_DIR ?? ".tracepanel");
}

/** Why no console answers: the backend's own (given) isn't up, or what keeps the project's agent from serving one. */
function whyNoConsole(options: TracepanelViteOptions, root: string): Promise<NoConsole> {
  const store = storeDir(options, root);
  if (store) return noConsole(store);
  const given = options.console ?? process.env.TRACEPANEL_CONSOLE;
  return Promise.resolve({
    title: "The console doesn't answer",
    detail: `No console answers at ${given}: start the backend in development, or correct the plugin's console option (TRACEPANEL_CONSOLE).`,
  });
}

// The frameworks a page may be made with, by the package that says so, as the console names them: Preact before React
// (an app on preact/compat may list react too), Angular (Analog) first.
const FRAMEWORKS: [pkg: string, name: string][] = [
  ["@angular/core", "Angular"],
  ["preact", "Preact"],
  ["solid-js", "Solid"],
  ["svelte", "Svelte"],
  ["vue", "Vue"],
  ["react", "React"],
];

/** A package.json's fields, if the file is there and is JSON. */
function packageJson(file: string): { version?: unknown; dependencies?: object; devDependencies?: object } | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** The version of `pkg` installed for the project at `root`: in its node_modules or one above it. */
function installedVersion(root: string, pkg: string): string | undefined {
  for (let folder = root; ; folder = dirname(folder)) {
    const version = packageJson(join(folder, "node_modules", pkg, "package.json"))?.version;
    if (typeof version === "string") return version;
    if (dirname(folder) === folder) return undefined;
  }
}

/**
 * The page's framework, from the project's package.json, with its installed version: "React 19.2.0". None for one it
 * doesn't name: the page is then said to run in the browser, never as the API its calls reach.
 */
function pageFramework(root: string): string | undefined {
  const project = packageJson(join(root, "package.json"));
  if (!project) return undefined;
  const listed = { ...project.devDependencies, ...project.dependencies };
  const found = FRAMEWORKS.find(([pkg]) => pkg in listed);
  if (!found) return undefined;
  const [pkg, name] = found;
  const version = installedVersion(root, pkg);
  return version ? `${name} ${version}` : name;
}

// Scripts Vite serves for itself: its client and env (/@vite/), React's refresh runtime (/@react-refresh).
const VITE_SOURCES = ["/@vite/", "/@react-refresh"];

export function tracepanel(options: TracepanelViteOptions = {}): Plugin {
  let starter: Starter | undefined;
  // The page's framework, read once Vite knows the project's root.
  let framework: string | undefined;
  /** The project's agent, started as the SDKs start it; its console. */
  const started = (root: string): string | undefined => {
    const store = storeDir(options, root);
    if (!store) return undefined;
    starter ??= new Starter(store);
    return starter.ensure() ? consoleAddress(options, root) : undefined;
  };
  /** Its console once the one at its address didn't answer: that agent's still, or a new one's. */
  const restarted = async (root: string): Promise<string | undefined> => {
    const store = storeDir(options, root);
    if (!store) return undefined;
    starter ??= new Starter(store);
    return (await starter.restart()) ? consoleAddress(options, root) : undefined;
  };
  return {
    name: "tracepanel",
    apply: "serve",
    configResolved(config) {
      framework = pageFramework(config.root);
    },
    configureServer(server) {
      server.middlewares.use(PREFIX, (req, res) => {
        if (answeredHere(req, res)) return;
        const root = server.config.root;
        // No agent yet (the backend starts it on its first request): the page's first load starts it here instead.
        const address = consoleAddress(options, root) ?? started(root);
        const why = () => whyNoConsole(options, root);
        if (!address) {
          void why().then((reason) => unavailable(req, res, reason));
          return;
        }
        const token = consoleToken(options, root);
        forward(new URL(address), req, res, { restart: () => restarted(root), why, token });
      });
    },
    transformIndexHtml() {
      // What the pill says served the page, as a server SDK labels its pages: its framework in the browser.
      const runtime = framework ? `Browser · ${framework}` : "Browser";
      const widget = {
        tag: "script",
        attrs: {
          src: `${PREFIX}widget.min.js`,
          "data-tracepanel-api": PREFIX,
          "data-tracepanel-runtime": runtime,
          defer: true,
        },
        injectTo: "head-prepend" as const,
      };
      if (options.browser === false) return [widget];
      // The dev server's own client logs (HMR, its connection) aren't the page's: by where they come from.
      const page = { api: PREFIX, ignoreSources: VITE_SOURCES, ...(framework ? { framework } : {}) };
      const settings = JSON.stringify({ ...page, ...options.browser });
      const recording = {
        tag: "script",
        attrs: { type: "module" },
        children: `import { record } from "${PREFIX}browser.js"; record(${settings});`,
        injectTo: "head-prepend" as const,
      };
      return [recording, widget];
    },
  };
}
