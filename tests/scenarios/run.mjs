/**
 * Runs the scenario tests (tests/scenarios/flows.mts) against a throwaway database:
 *   pnpm test:scenarios
 *
 * - Postgres is PGlite (Postgres 17 in WASM, in memory) with every migration in drizzle/ applied,
 *   served over the wire protocol on a local port. Nothing touches your real database.
 * - Email goes to a fake ZeptoMail on localhost that only records what was sent, so nothing is
 *   delivered. flows.mts reads it back from MAIL_SINK_URL.
 * - Supabase points at a closed local port, so any accidental Supabase call fails fast.
 * Your .env is not read.
 */
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import net from "node:net";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/* ── Database ─────────────────────────────────────────────────────── */
const pg = await PGlite.create();
const migrations = join(root, "drizzle");
for (const f of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
  for (const stmt of readFileSync(join(migrations, f), "utf8").split("--> statement-breakpoint")) if (stmt.trim()) await pg.exec(stmt);
}

// PGlite is single-threaded: run one protocol batch at a time. Extended-protocol messages are
// buffered until Sync/Query/Flush, as a real backend would see them, so postgres-js works.
let chain = Promise.resolve();
const run = (bytes) => (chain = chain.then(() => pg.execProtocolRaw(bytes, { syncToFs: false })));
const dbServer = net.createServer((sock) => {
  let buf = Buffer.alloc(0);
  let started = false;
  let pending = [];
  let local = Promise.resolve();
  sock.on("error", () => {});
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    local = local
      .then(async () => {
        for (;;) {
          if (!started) {
            if (buf.length < 8) return;
            const len = buf.readInt32BE(0);
            if (buf.readInt32BE(4) === 80877103) {
              sock.write("N"); // no SSL
              buf = buf.subarray(8);
              continue;
            }
            if (buf.length < len) return;
            const msg = buf.subarray(0, len);
            buf = buf.subarray(len);
            started = true;
            sock.write(Buffer.from(await run(new Uint8Array(msg))));
            continue;
          }
          if (buf.length < 5) return;
          const type = String.fromCharCode(buf[0]);
          const len = buf.readInt32BE(1);
          if (buf.length < 1 + len) return;
          const msg = buf.subarray(0, 1 + len);
          buf = buf.subarray(1 + len);
          if (type === "X") return void sock.end();
          pending.push(msg);
          if (type === "S" || type === "Q" || type === "H") {
            const out = await run(new Uint8Array(Buffer.concat(pending)));
            pending = [];
            if (out.length) sock.write(Buffer.from(out));
          }
        }
      })
      .catch((e) => {
        console.error("db server error", e);
        sock.destroy();
      });
  });
});
await new Promise((r) => dbServer.listen(0, "127.0.0.1", r));
const dbPort = dbServer.address().port;

/* ── Fake ZeptoMail ───────────────────────────────────────────────── */
const sent = [];
let down = false; // PUT /mode "down" makes sends fail, to test retries
const mail = createHttpServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.method === "POST" && req.url === "/v1.1/email") {
      if (req.headers.authorization !== "Zoho-enczapikey test-token") return res.writeHead(401).end("{}");
      if (down) return res.writeHead(503).end(JSON.stringify({ error: { message: "Service unavailable" } }));
      sent.push(JSON.parse(body));
      return res.writeHead(201).end(JSON.stringify({ data: [{ code: "EM_104", message: "Email request received" }] }));
    }
    if (req.method === "GET" && req.url === "/sent") return res.end(JSON.stringify(sent));
    if (req.method === "PUT" && req.url === "/mode") return (down = body.trim() === "down"), res.end("{}");
    if (req.method === "DELETE" && req.url === "/sent") return (sent.length = 0), res.end("[]");
    res.writeHead(404).end("{}");
  });
});
await new Promise((r) => mail.listen(0, "127.0.0.1", r));
const mailUrl = `http://127.0.0.1:${mail.address().port}`;

/* ── Fake Vercel API (custom domains) ─────────────────────────────── */
// State per domain: { onProject, verified, misconfigured, servesId }. PUT /state merges into it, so
// flows.mts can play the owner adding DNS records. GET /<hostname>/api/domain-check stands in for
// fetching through the domain itself.
const domains = new Map();
const vercelCalls = [];
const vercel = createHttpServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const url = new URL(req.url, "http://x");
    if (req.method === "PUT" && url.pathname === "/state") {
      for (const [name, patch] of Object.entries(JSON.parse(body))) domains.set(name, { ...(domains.get(name) ?? {}), ...patch });
      return res.end("{}");
    }
    if (req.method === "GET" && url.pathname === "/calls") return res.end(JSON.stringify(vercelCalls));
    const probe = url.pathname.match(/^\/([^/]+)\/api\/domain-check$/);
    if (probe) {
      const d = domains.get(probe[1]);
      return d?.servesId ? res.end(JSON.stringify({ id: d.servesId })) : res.writeHead(502).end("{}");
    }
    if (req.headers.authorization !== "Bearer test-vercel") return res.writeHead(403).end(JSON.stringify({ error: { message: "Not authorized" } }));
    vercelCalls.push(`${req.method} ${url.pathname}${url.search}`);
    const apexOf = (n) => n.split(".").slice(-2).join(".");
    const view = (n) => {
      const d = domains.get(n);
      return {
        name: n,
        apexName: apexOf(n),
        projectId: "prj_test",
        verified: !!d.verified,
        verification: d.verified ? [] : [{ type: "TXT", domain: `_vercel.${apexOf(n)}`, value: `vc-domain-verify=${n},abc123`, reason: "pending_domain_verification" }],
      };
    };
    let m;
    if (req.method === "POST" && url.pathname === "/v10/projects/prj_test/domains") {
      const { name } = JSON.parse(body);
      const d = domains.get(name) ?? {};
      if (d.otherProject) return res.writeHead(409).end(JSON.stringify({ error: { code: "domain_already_in_use", message: "The domain is already assigned to another Vercel project" } }));
      if (d.onProject) return res.writeHead(409).end(JSON.stringify({ error: { message: "already exists" } }));
      domains.set(name, { ...d, onProject: true });
      return res.end(JSON.stringify(view(name)));
    }
    if ((m = url.pathname.match(/^\/v9\/projects\/prj_test\/domains\/([^/]+)(\/verify)?$/))) {
      const name = decodeURIComponent(m[1]);
      const d = domains.get(name);
      if (!d?.onProject) return res.writeHead(404).end(JSON.stringify({ error: { message: "not found" } }));
      if (req.method === "DELETE") return domains.set(name, { ...d, onProject: false }), res.end("{}");
      if (m[2]) return d.verified ? res.end(JSON.stringify(view(name))) : res.writeHead(400).end(JSON.stringify({ error: { message: "missing_txt_record" } }));
      return res.end(JSON.stringify(view(name)));
    }
    if (req.method === "GET" && (m = url.pathname.match(/^\/v6\/domains\/([^/]+)\/config$/))) {
      const d = domains.get(decodeURIComponent(m[1])) ?? {};
      return res.end(
        JSON.stringify({
          configuredBy: d.misconfigured === false ? "CNAME" : null,
          acceptedChallenges: [],
          misconfigured: d.misconfigured === false ? "false" : true, // Vercel's own example sends a string
          recommendedCNAME: [{ rank: 2, value: "cname.vercel-dns.com." }, { rank: 1, value: "abc123.vercel-dns-017.com." }],
          recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }],
        }),
      );
    }
    res.writeHead(404).end("{}");
  });
});
await new Promise((r) => vercel.listen(0, "127.0.0.1", r));
const vercelUrl = `http://127.0.0.1:${vercel.address().port}`;

/* ── Run the scenarios ────────────────────────────────────────────── */
const env = {
  PATH: process.env.PATH,
  Path: process.env.Path,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  APPDATA: process.env.APPDATA,
  LOCALAPPDATA: process.env.LOCALAPPDATA,
  NODE_ENV: "test",
  NODE_OPTIONS: `--import=${pathToFileURL(join(root, "tests", "scenarios", "preload.mjs")).href}`,
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres`,
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  ZEPTOMAIL_PASSWORD: "test-token",
  ZEPTOMAIL_API_URL: `${mailUrl}/v1.1/email`,
  EMAIL_FROM: "Lenigo <noreply@example.test>",
  SUPER_ADMIN_EMAILS: "root@example.test",
  MAIL_SINK_URL: `${mailUrl}/sent`,
  VERCEL_TOKEN: "test-vercel",
  VERCEL_PROJECT_ID: "prj_test",
  VERCEL_API_URL: vercelUrl,
  VERCEL_STATE_URL: `${vercelUrl}/state`,
  DOMAIN_CHECK_BASE_URL: vercelUrl,
};
for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];

const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs");
const child = spawn(process.execPath, [tsx, "--tsconfig", join(root, "tsconfig.json"), join(root, "tests", "scenarios", "flows.mts")], {
  cwd: root,
  env,
  stdio: "inherit",
});
const code = await new Promise((r) => child.on("exit", (c) => r(c ?? 1)));
dbServer.close();
mail.close();
vercel.close();
await pg.close();
process.exit(code);
