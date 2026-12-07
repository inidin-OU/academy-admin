import { createHash } from "node:crypto";
import { z } from "zod";
import { AuthError } from "./auth.js";

/*
 * The portal's catalogue of lab environments (its ADR 0183) and how a choice resolves into an
 * image's recipe and hash, copied from the portal's labs/environments/catalog.ts and resolve.ts and
 * its contracts' environments.ts. The portal's nodes build the images by hash: a choice must resolve
 * here exactly as it does there, so change this only together with the portal.
 */

export const envResourceClasses = ["S", "M", "L"] as const;
export type EnvResourceClass = (typeof envResourceClasses)[number];
export const envPreviewKinds = ["none", "web-http", "web-dev", "static", "terminal"] as const;
export type EnvPreviewKind = (typeof envPreviewKinds)[number];
export const envTestAdapters = ["io", "http", "unit-junit", "browser-e2e", "static"] as const;
export type EnvTestAdapter = (typeof envTestAdapters)[number];
export const envLifecycles = ["batch", "session"] as const;

export const EnvKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,59}$/, "lower-case letters, digits and hyphens, at most 60");
const EnvCatalogKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9.-]{0,59}$/, "lower-case letters, digits, dots and hyphens, at most 60");
const EnvActionKey = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/);

export const EnvSpec = z.object({
  base: EnvCatalogKey,
  blocks: z.array(EnvCatalogKey).max(30).default([]),
  resources: z.enum(envResourceClasses).default("M"),
  lifecycle: z.enum(envLifecycles).default("session"),
  preview: z.object({ kind: z.enum(envPreviewKinds), port: z.number().int().min(1024).max(65535).optional() }),
  actions: z.record(EnvActionKey, z.string().min(1).max(500)).optional(),
  tests: z.array(z.enum(envTestAdapters)).max(envTestAdapters.length).default([]),
});
export type EnvSpec = z.infer<typeof EnvSpec>;

interface EnvBaseView {
  key: string;
  title: string;
  language: "python" | "javascript" | "go" | "java" | "powershell" | "php" | "cobol" | "workplace";
  version: string;
  preview: { kind: EnvPreviewKind; port?: number };
  actions: Record<string, string>;
  tests: EnvTestAdapter[];
  editor: string[];
}
interface EnvBlockView {
  key: string;
  title: string;
  kind: "service" | "tool" | "extension";
  bases: string[];
  conflicts: string[];
  memoryMb: number;
}
export interface EnvBase extends EnvBaseView {
  from: string;
  smoke: string;
  /** Services the base itself brings, started before those of its blocks (the workplace app, the portal's ADR 0549). */
  services?: EnvService[];
  /** Sessions reach the platform's model through the model bridge (the workplace lab, stage 1). */
  modelBridge?: boolean;
}
interface EnvService {
  name: string;
  port: number;
  init: string;
  start: string;
  ready?: string;
  dump?: string;
  restore?: string;
}
export interface EnvBlock extends EnvBlockView {
  recipe: Record<string, string[]>;
  services?: EnvService[];
  smoke?: string;
}

export interface EnvResolution {
  hash: string;
  image: string;
  devcontainer: Record<string, unknown>;
  dockerfile: string;
  memoryMb: number;
  places: number;
  smoke: string[];
}

const apt = (packages: string) =>
  `RUN apt-get update && apt-get install -y --no-install-recommends ${packages} && rm -rf /var/lib/apt/lists/*`;

const webBases = ["php-8.4", "python-3.12", "node-26", "java-25", "go-1.25"];

const ENV_BASES: EnvBase[] = [
  {
    key: "php-8.4",
    smoke: "php -v",
    title: "PHP 8.4",
    language: "php",
    version: "8.4",
    from: "academy-lab/php:latest",
    preview: { kind: "web-http", port: 8080 },
    actions: { start: "php -S 0.0.0.0:8080 -t $( [ -d public ] && echo public || echo . )", run: "php index.php" },
    tests: ["io", "http"],
    editor: ["php", "html", "css", "javascript", "sql"],
  },
  {
    key: "python-3.12",
    smoke: "python3 --version",
    title: "Python 3.12",
    language: "python",
    version: "3.12",
    from: "academy-lab/python:latest",
    preview: { kind: "none" },
    actions: { run: "python3 main.py" },
    tests: ["io"],
    editor: ["python"],
  },
  {
    key: "node-26",
    smoke: "node --version",
    title: "Node.js 26",
    language: "javascript",
    version: "26",
    from: "academy-lab/javascript:latest",
    preview: { kind: "none" },
    actions: { run: "node main.js" },
    tests: ["io"],
    editor: ["javascript", "typescript", "html", "css"],
  },
  {
    key: "go-1.25",
    smoke: "go version",
    title: "Go 1.25",
    language: "go",
    version: "1.25",
    from: "academy-lab/go:latest",
    preview: { kind: "none" },
    actions: { run: "go run ." },
    tests: ["io"],
    editor: ["go"],
  },
  {
    key: "java-25",
    smoke: "java -version",
    title: "Java 25",
    language: "java",
    version: "25",
    from: "academy-lab/java:latest",
    preview: { kind: "none" },
    actions: { run: "java Main.java" },
    tests: ["io"],
    editor: ["java"],
  },
  {
    key: "powershell-7.4",
    smoke: "pwsh -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion'",
    title: "PowerShell 7.4",
    language: "powershell",
    version: "7.4",
    from: "academy-lab/powershell:latest",
    preview: { kind: "terminal" },
    actions: { run: "pwsh -NoLogo -File main.ps1" },
    tests: ["io"],
    editor: ["powershell"],
  },
  {
    // GnuCOBOL from Debian (the portal's ADR 0521): cobc compiles into /tmp, so the project keeps only its sources.
    // Debian's libcob prints a libxml version warning at every start; the run leaves out that line, as the lab node does.
    key: "gnucobol-3.2",
    smoke: "cobc --version",
    title: "GnuCOBOL 3.2",
    language: "cobol",
    version: "3.2",
    from: "academy-lab/cobol:latest",
    preview: { kind: "terminal" },
    actions: {
      run: "cobc -x -O0 -o /tmp/lab-program main.cob && { /tmp/lab-program 2>/tmp/lab-stderr; s=$?; grep -v '^Warning: program compiled against libxml ' /tmp/lab-stderr >&2; exit $s; }",
    },
    tests: ["io"],
    editor: ["cobol"],
  },
  {
    // The workplace lab (ADR 0549): mail, calendar, contacts and files in the browser, with an assistant whose
    // every step shows in its log. One app (infra/lab-images/workplace) serves the page on 8080 and the tools on
    // 127.0.0.1:8081; scenarios are YAML files in the project's scenarios/ folder. Mail never leaves the session.
    key: "workplace-1",
    smoke: "workplace selftest",
    title: "Workplace lab",
    language: "workplace",
    version: "1",
    from: "academy-lab/workplace:latest",
    preview: { kind: "web-http", port: 8080 },
    actions: {
      "scenario-check": "workplace check",
      "scenario-reload": "workplace reload",
      "scenario-next": "workplace next",
      "event-next": "workplace event --next",
      "scenario-result": "workplace checks",
    },
    tests: [],
    editor: ["yaml", "markdown"],
    services: [
      {
        name: "workplace",
        // The tools' port; the page's (8080) is the preview's.
        port: 8081,
        init: "mkdir -p /workspace/.data/workplace",
        start: "workplace serve",
        ready: "workplace ready",
        dump: "workplace dump",
        restore: "workplace restore",
      },
    ],
    modelBridge: true,
  },
];

const ENV_BLOCKS: EnvBlock[] = [
  {
    key: "sqlite",
    smoke: "sqlite3 --version",
    title: "SQLite",
    kind: "tool",
    bases: ["php-8.4", "python-3.12", "node-26", "go-1.25", "java-25"],
    conflicts: [],
    memoryMb: 0,
    // PHP and Python have SQLite built in; this adds the command line for looking into the file.
    recipe: { "*": [apt("sqlite3")] },
  },
  {
    key: "mariadb",
    smoke: "mariadbd --version",
    title: "MariaDB",
    kind: "service",
    bases: webBases,
    conflicts: [],
    memoryMb: 384,
    recipe: {
      "*": [apt("mariadb-server mariadb-client")],
      "php-8.4": [apt("mariadb-server mariadb-client"), "RUN docker-php-ext-install pdo_mysql mysqli"],
    },
    services: [
      {
        name: "mariadb",
        port: 3306,
        init: "mariadb-install-db --datadir=/workspace/.data/mariadb --auth-root-authentication-method=normal",
        start: "mariadbd --datadir=/workspace/.data/mariadb --socket=/tmp/mysqld.sock --bind-address=127.0.0.1",
        ready: "mariadb-admin --socket=/tmp/mysqld.sock ping",
        dump: "mariadb-dump --socket=/tmp/mysqld.sock --all-databases --single-transaction --routines --events",
        restore: "mariadb --socket=/tmp/mysqld.sock",
      },
    ],
  },
  {
    key: "postgres",
    smoke: "ls /usr/lib/postgresql/*/bin/postgres",
    title: "PostgreSQL",
    kind: "service",
    bases: webBases,
    conflicts: [],
    memoryMb: 256,
    recipe: {
      "*": [apt("postgresql postgresql-client")],
      "php-8.4": [apt("postgresql postgresql-client libpq-dev"), "RUN docker-php-ext-install pdo_pgsql pgsql"],
    },
    services: [
      {
        name: "postgres",
        port: 5432,
        init: "$(ls -d /usr/lib/postgresql/*/bin)/initdb -D /workspace/.data/postgres --auth=trust",
        start:
          "$(ls -d /usr/lib/postgresql/*/bin)/postgres -D /workspace/.data/postgres -k /tmp -c listen_addresses=127.0.0.1",
        ready: "pg_isready -h /tmp",
        dump: "pg_dumpall -h /tmp --clean --if-exists",
        restore: "psql -h /tmp -d postgres -q",
      },
    ],
  },
  {
    key: "redis",
    smoke: "redis-server --version",
    title: "Redis",
    kind: "service",
    bases: webBases,
    conflicts: [],
    memoryMb: 64,
    recipe: { "*": [apt("redis-server")] },
    services: [
      {
        name: "redis",
        port: 6379,
        init: "mkdir -p /workspace/.data/redis",
        start: "redis-server --bind 127.0.0.1 --dir /workspace/.data/redis --save 60 1",
      },
    ],
  },
  {
    key: "composer",
    smoke: "composer --version",
    title: "Composer",
    kind: "tool",
    bases: ["php-8.4"],
    conflicts: [],
    memoryMb: 0,
    recipe: { "php-8.4": [apt("git unzip"), "COPY --from=composer:2.8 /usr/bin/composer /usr/local/bin/composer"] },
  },
  {
    key: "phpunit",
    smoke: "phpunit --version",
    title: "PHPUnit",
    kind: "tool",
    bases: ["php-8.4"],
    conflicts: [],
    memoryMb: 0,
    recipe: {
      "php-8.4": [
        apt("git unzip"),
        "COPY --from=composer:2.8 /usr/bin/composer /usr/local/bin/composer",
        "RUN COMPOSER_HOME=/opt/composer composer global require --no-interaction phpunit/phpunit:^11 && ln -s /opt/composer/vendor/bin/phpunit /usr/local/bin/phpunit",
      ],
    },
  },
  {
    key: "xdebug",
    smoke: "php -m | grep -qi xdebug",
    title: "Xdebug",
    kind: "extension",
    bases: ["php-8.4"],
    conflicts: [],
    memoryMb: 0,
    recipe: {
      "php-8.4": [
        "RUN apt-get update && apt-get install -y --no-install-recommends $PHPIZE_DEPS && pecl install xdebug && docker-php-ext-enable xdebug && rm -rf /var/lib/apt/lists/* /tmp/pear",
      ],
    },
  },
  {
    key: "intl",
    smoke: "php -m | grep -qx intl",
    title: "PHP intl",
    kind: "extension",
    bases: ["php-8.4"],
    conflicts: [],
    memoryMb: 0,
    recipe: { "php-8.4": [apt("libicu-dev"), "RUN docker-php-ext-install intl"] },
  },
  {
    key: "pytest",
    smoke: "python3 -m pytest --version",
    title: "pytest",
    kind: "tool",
    bases: ["python-3.12"],
    conflicts: [],
    memoryMb: 0,
    recipe: { "python-3.12": ["RUN pip install --no-cache-dir pytest==8.3.4"] },
  },
  {
    key: "git",
    smoke: "git --version",
    title: "Git",
    kind: "tool",
    bases: ENV_BASES.map((b) => b.key),
    conflicts: [],
    memoryMb: 0,
    recipe: { "*": [apt("git")] },
  },
];

/** Session sizes; a place is one session of class S or M (§13.3 of the concept). */
const ENV_RESOURCES: Record<EnvResourceClass, { cpus: number; memoryMb: number; diskMb: number; places: number }> = {
  S: { cpus: 1, memoryMb: 1024, diskMb: 2048, places: 1 },
  M: { cpus: 2, memoryMb: 2048, diskMb: 3072, places: 1 },
  L: { cpus: 2, memoryMb: 4096, diskMb: 3072, places: 2 },
};

/** Earlier names of a base, for environments stored with them (Node 22 → 26, the portal's ADR 0441). */
const BASE_RENAMED: Record<string, string> = { "node-22": "node-26" };

/**
 * The catalogue as a whole (the portal's catalog.ts EnvCatalog). The one above is the starting stock;
 * the console keeps the catalogue in its tables (migration 0033, the portal's ADR 0493 K4c), and what
 * works with it reads it there first (lab-catalog-db.ts). Without the tables: the stock.
 */
export interface EnvCatalog {
  bases: EnvBase[];
  /** In the catalogue's order: the order blocks are applied in, so it is part of an image's hash. */
  blocks: EnvBlock[];
  resources: Record<EnvResourceClass, { cpus: number; memoryMb: number; diskMb: number; places: number }>;
  renamed: Record<string, string>;
}
export const CODE_CATALOG: EnvCatalog = {
  bases: ENV_BASES,
  blocks: ENV_BLOCKS,
  resources: ENV_RESOURCES,
  renamed: BASE_RENAMED,
};

export const envBase = (key: string, cat: EnvCatalog = CODE_CATALOG) =>
  cat.bases.find((b) => b.key === (cat.renamed[key] ?? key));
const envBlock = (key: string, cat: EnvCatalog) => cat.blocks.find((b) => b.key === key);

/** Environment images are named by their hash: the same choice is the same image (ADR 0183). */
export const ENV_IMAGE_PREFIX = "academy-env";
export const envImage = (hash: string) => `${ENV_IMAGE_PREFIX}/${hash.slice(0, 16)}:latest`;

const bad = (code: string, message: string) => new AuthError(400, code, message);

export function catalogView(cat: EnvCatalog = CODE_CATALOG) {
  return {
    bases: cat.bases.map(({ from: _from, smoke: _smoke, services: _services, ...base }) => base),
    blocks: cat.blocks.map(({ recipe: _recipe, services: _services, smoke: _smoke, ...block }) => block),
    resources: Object.entries(cat.resources).map(([key, r]) => ({ key: key as EnvResourceClass, ...r })),
  };
}

/** Each block chosen is in the catalogue, works with the base and clashes with no other chosen. */
function checkBlocks(base: { key: string; title: string }, picked: Set<string>, cat: EnvCatalog): void {
  for (const key of picked) {
    const block = envBlock(key, cat);
    if (!block) throw bad("env_unknown_block", `there is no building block ${key}`);
    if (!block.bases.includes(base.key)) throw bad("env_block_base", `${block.title} doesn't work with ${base.title}`);
    const clash = block.conflicts.find((c) => picked.has(c));
    if (clash)
      throw bad("env_block_conflict", `${block.title} can't be combined with ${envBlock(clash, cat)?.title ?? clash}`);
  }
}

/**
 * The base an image builds on, as the version it is pinned to (the portal's ADR 0517): `academy-lab/<key>:latest`
 * becomes that key's versioned tag when there is one; anything else stays as it is.
 */
function pinned(ref: string, bases: ReadonlyMap<string, string>): string {
  const key = /^academy-lab\/([a-z0-9-]+):latest$/.exec(ref)?.[1];
  return (key && bases.get(key)) ?? ref;
}

/**
 * The session's services: the base's own first (the workplace app, the portal's ADR 0549), then the blocks'. A
 * development server or a service needs a session, and no two may take the same port.
 */
function servicesOf(
  spec: EnvSpec,
  base: EnvBase,
  blocks: EnvBlock[],
  preview: { kind: string; port?: number },
): EnvService[] {
  const services = [...(base.services ?? []), ...blocks.flatMap((b) => b.services ?? [])];
  if (spec.lifecycle === "batch" && (preview.kind === "web-dev" || services.length))
    throw bad("env_needs_session", "a development server or a database needs a session, not single runs");
  const ports = [...services.map((s) => s.port), ...(preview.port ? [preview.port] : [])];
  if (new Set(ports).size !== ports.length) throw bad("env_port_twice", "the preview's port is taken by a service");
  return services;
}

/**
 * Checks a choice and turns it into the environment's description (devcontainer.json with the
 * platform's block), the image's recipe and its hash. Blocks are applied in the catalogue's order,
 * so the order they were picked in doesn't change the image. `bases` (key → versioned tag, see
 * lab-bases.ts) pins the base and the relay to the versions running now; without it the image
 * builds on whatever a node runs (`:latest`), as before the portal's ADR 0517.
 */
export function resolveEnvironment(
  spec: EnvSpec,
  cat: EnvCatalog = CODE_CATALOG,
  bases: ReadonlyMap<string, string> = new Map(),
): EnvResolution {
  const base = envBase(spec.base, cat);
  if (!base) throw bad("env_unknown_base", `there is no base image ${spec.base}`);
  const picked = new Set(spec.blocks);
  if (picked.size !== spec.blocks.length) throw bad("env_block_twice", "a building block is chosen twice");
  const blocks = cat.blocks.filter((b) => picked.has(b.key));
  checkBlocks(base, picked, cat);
  const preview =
    spec.preview.kind === "web-http" || spec.preview.kind === "web-dev"
      ? { kind: spec.preview.kind, port: spec.preview.port ?? base.preview.port ?? 8080 }
      : { kind: spec.preview.kind };
  const services = servicesOf(spec, base, blocks, preview);

  const lines = [`FROM ${pinned(base.from, bases)}`];
  const seen = new Set<string>();
  for (const block of blocks) {
    for (const line of block.recipe[base.key] ?? block.recipe["*"] ?? []) {
      // Blocks that need the same package or tool (Composer for PHPUnit) install it once.
      if (seen.has(line)) continue;
      seen.add(line);
      lines.push(line);
    }
  }
  // The preview reaches the session's server through this, with no network (ADR 0186).
  lines.push(`COPY --from=${pinned("academy-lab/relay:latest", bases)} /relay /usr/local/bin/academy-relay`);
  lines.push("RUN mkdir -p /work /workspace && chmod 1777 /work /workspace");
  const dockerfile = `${lines.join("\n")}\n`;

  const resources = cat.resources[spec.resources];
  const memoryMb = resources.memoryMb + blocks.reduce((sum, b) => sum + b.memoryMb, 0);
  const places = Math.max(resources.places, Math.ceil(memoryMb / cat.resources.M.memoryMb));
  const academy = {
    base: base.key,
    language: base.language,
    blocks: blocks.map((b) => b.key),
    resources: spec.resources,
    cpus: resources.cpus,
    memoryMb,
    diskMb: resources.diskMb,
    places,
    lifecycle: spec.lifecycle,
    services,
    preview,
    actions: { ...base.actions, ...spec.actions },
    tests: spec.tests,
    editor: base.editor,
    // Sessions of this environment reach the model through the bridge (W1's ADR 0548); only when on, so bases
    // without it keep their hash. Stays the last key.
    ...(base.modelBridge ? { modelBridge: true } : {}),
  };
  const hash = createHash("sha256").update(dockerfile).update("\0").update(JSON.stringify(academy)).digest("hex");
  const image = envImage(hash);
  return {
    hash,
    image,
    dockerfile,
    memoryMb,
    places,
    smoke: [base.smoke, ...blocks.flatMap((b) => (b.smoke ? [b.smoke] : []))],
    devcontainer: { name: `${base.title} ${hash.slice(0, 8)}`, image, customizations: { academy } },
  };
}
