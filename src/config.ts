import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

/** Where Tracepanel keeps its state and what it calls the app: from TRACEPANEL_* variables and the project. */
export interface Config {
  enabled: boolean;
  /** The project's directory: paths in stacks are relative to it, and the store lives in it. */
  root: string;
  /** The store directory the agent uses (.tracepanel), where it leaves its addresses. */
  storeDir: string;
  /**
   * What the app shows an agent that asks for the store's token (one listening beyond this machine, for an app in a
   * container): TRACEPANEL_AGENT_TOKEN, else the store's agent.token, when the store is mounted in. None: not sent.
   */
  agentToken?: string | undefined;
  /** The app's name on the service map: TRACEPANEL_SERVICE, package.json's name, or the directory's. */
  service: string;
  maxTraces: number;
  /** The agent's limits for the issues it finds, as the Python SDK names them: TRACEPANEL_SLOW_SQL_MS and so on. */
  thresholds: Thresholds;
  /**
   * Keep a request's headers, query, cookies and the body the app read (masked; they never leave this machine):
   * TRACEPANEL_CAPTURE_REQUEST=0 turns it off.
   */
  captureRequest: boolean;
  /**
   * Keep the bodies of requests and of their responses with them (with captureRequest): JSON and forms (masked) and
   * text, a file upload by its name and size; a response's stream, pages, scripts, compressed and binary content by
   * their size only. TRACEPANEL_CAPTURE_BODY=0 turns it off.
   */
  captureBody: boolean;
  /** How much of a body is kept, in KiB: a longer one is cut there, marked as cut. TRACEPANEL_MAX_BODY_KB, 64. */
  maxBodyKb: number;
  /**
   * Keep the local variables of the app's own frames of an error (masked; they never leave this machine), read
   * through Node's inspector: TRACEPANEL_CAPTURE_LOCALS=0 turns it off.
   */
  captureLocals: boolean;
  /**
   * Sample where each trace's time goes in code (a flame graph in the console): every trace when on
   * (TRACEPANEL_PROFILE=1); a request with an X-Tracepanel-Profile: 1 header or a tracepanel_profile=1 cookie either
   * way.
   */
  profile: boolean;
  /**
   * Tell every profiled trace's memory too (V8's sampling heap profiler), not only a request's that asks with
   * "memory" in the header or cookie: TRACEPANEL_PROFILE_MEMORY=1.
   */
  profileMemory: boolean;
  /**
   * Record a developer's own debug output (console.dir(), console.table(), console.log() of an object) as a dump
   * the call tree always shows: TRACEPANEL_DUMPS=0 leaves console as before (console.log() an ordinary log line).
   */
  dumps: boolean;
  /** Put widget.min.js into the app's HTML pages: TRACEPANEL_WIDGET=0 leaves them as they are (the tests' pages). */
  widget: boolean;
  /** Whether profiling is possible at all: TRACEPANEL_PROFILE_ENABLED=0, and nothing profiles. */
  profileEnabled: boolean;
  /** How often a profiled trace is sampled: TRACEPANEL_PROFILE_INTERVAL_MS, each millisecond by default. */
  profileIntervalMs: number;
}

/** What the agent reports, and from when. Its defaults are these too. */
export interface Thresholds {
  /** Repeats of one statement or call in a request that make an N+1. */
  n_plus_one: number;
  /** For calls to memory stores (Redis, a cache): an N+1 only once the repeats cost this much together. */
  n_plus_one_min_ms: number;
  slow_sql_ms: number;
  /** Outgoing HTTP calls, and RPC calls. */
  slow_http_ms: number;
  long_transaction_ms: number;
  /** A task that waited this long in its queue. */
  queue_wait_ms: number;
  /** A SELECT without a LIMIT that returned this many rows. */
  large_result_rows: number;
  /**
   * A slow query for one database, by its `db.system` (`{ snowflake: 3000 }`): it wins over `slow_sql_ms` and the
   * agent's warehouse defaults. From TRACEPANEL_SLOW_SQL_MS=100,snowflake=3000.
   */
  slow_sql_ms_by_db?: Record<string, number>;
  /** A long transaction for one database, by its `db.system`: from TRACEPANEL_LONG_TRANSACTION_MS=500,snowflake=20000. */
  long_transaction_ms_by_db?: Record<string, number>;
}

type Limit = Exclude<keyof Thresholds, "slow_sql_ms_by_db" | "long_transaction_ms_by_db">;

const THRESHOLDS: Record<Limit, [string, number]> = {
  n_plus_one: ["TRACEPANEL_N_PLUS_ONE_THRESHOLD", 3],
  n_plus_one_min_ms: ["TRACEPANEL_N_PLUS_ONE_MIN_MS", 5],
  slow_sql_ms: ["TRACEPANEL_SLOW_SQL_MS", 100],
  slow_http_ms: ["TRACEPANEL_SLOW_HTTP_MS", 500],
  long_transaction_ms: ["TRACEPANEL_LONG_TRANSACTION_MS", 500],
  queue_wait_ms: ["TRACEPANEL_QUEUE_WAIT_MS", 1000],
  large_result_rows: ["TRACEPANEL_LARGE_RESULT_ROWS", 1000],
};

/** The limits that may be set per database too, and the field of their map. */
const BY_DB: Partial<Record<Limit, "slow_sql_ms_by_db" | "long_transaction_ms_by_db">> = {
  slow_sql_ms: "slow_sql_ms_by_db",
  long_transaction_ms: "long_transaction_ms_by_db",
};

/**
 * The limits from the environment, the agent's defaults for the rest. TRACEPANEL_SLOW_SQL_MS and
 * TRACEPANEL_LONG_TRANSACTION_MS take one per database too, by its `db.system`: `100,snowflake=3000` holds every
 * database to 100 ms but Snowflake, to 3 s. A part that isn't a number is left out.
 */
function thresholds(env: NodeJS.ProcessEnv): Thresholds {
  const found = {} as Thresholds;
  for (const [name, [variable, fallback]] of Object.entries(THRESHOLDS) as [Limit, [string, number]][]) {
    found[name] = fallback;
    for (const part of (env[variable] ?? "").split(",")) {
      const [left, right] = part.split("=", 2).map((piece) => piece.trim());
      const value = right === undefined ? left : right;
      if (value === undefined || value === "") continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) continue;
      if (right === undefined) {
        found[name] = number;
        continue;
      }
      const field = BY_DB[name];
      const system = left?.toLowerCase();
      if (field === undefined || !system) continue;
      found[field] = { ...found[field], [system]: number };
    }
  }
  return found;
}

const OFF = new Set(["0", "false", "no", "off"]);

/** A TRACEPANEL_* switch: on unless it says off. */
function on(value: string | undefined): boolean {
  return value === undefined || value === "" || !OFF.has(value.toLowerCase());
}

/** A TRACEPANEL_* switch that is off unless it says on. */
function onlyIf(value: string | undefined): boolean {
  return value !== undefined && value !== "" && !OFF.has(value.toLowerCase());
}

/** A size in KiB from a TRACEPANEL_* variable: a whole number, 0 or more; the default when it isn't one. */
function kibibytes(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return value === undefined || value.trim() === "" || !Number.isFinite(number) || number < 0
    ? fallback
    : Math.floor(number);
}

/** On in development: unless NODE_ENV is production, or TRACEPANEL_ENABLED turns it off (or on). */
function enabled(env: NodeJS.ProcessEnv): boolean {
  const explicit = env.TRACEPANEL_ENABLED?.toLowerCase();
  if (explicit !== undefined && explicit !== "") return !OFF.has(explicit);
  return env.NODE_ENV !== "production";
}

function packageName(root: string): string | undefined {
  try {
    const name: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name;
    return typeof name === "string" && name !== "" ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The token an agent beyond this machine asks for: TRACEPANEL_AGENT_TOKEN (set it in the environment, never commit
 * it), else the store's agent.token if this process can read it. Undefined when there is none.
 */
export function agentToken(storeDir: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env.TRACEPANEL_AGENT_TOKEN?.trim();
  if (named) return named;
  if (!storeDir) return undefined;
  try {
    return readFileSync(join(storeDir, "agent.token"), "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = resolve(env.TRACEPANEL_ROOT ?? process.cwd());
  const storeDir = resolve(root, env.TRACEPANEL_DIR ?? ".tracepanel");
  return {
    enabled: enabled(env),
    root,
    storeDir,
    agentToken: agentToken(storeDir, env),
    service: env.TRACEPANEL_SERVICE || packageName(root) || basename(root),
    maxTraces: Number(env.TRACEPANEL_MAX_TRACES) || 2000,
    thresholds: thresholds(env),
    captureRequest: on(env.TRACEPANEL_CAPTURE_REQUEST),
    captureBody: on(env.TRACEPANEL_CAPTURE_BODY),
    maxBodyKb: kibibytes(env.TRACEPANEL_MAX_BODY_KB, 64),
    captureLocals: on(env.TRACEPANEL_CAPTURE_LOCALS),
    widget: on(env.TRACEPANEL_WIDGET),
    dumps: on(env.TRACEPANEL_DUMPS),
    profile: onlyIf(env.TRACEPANEL_PROFILE),
    profileMemory: onlyIf(env.TRACEPANEL_PROFILE_MEMORY),
    profileEnabled: on(env.TRACEPANEL_PROFILE_ENABLED),
    profileIntervalMs: Math.max(Math.floor(Number(env.TRACEPANEL_PROFILE_INTERVAL_MS)) || 1, 1),
  };
}
