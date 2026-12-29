import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { databaseMatchesProject, releaseTarget } from "./targets.ts";

// PostgreSQL 17 client and restore server (official linux/amd64 image).
const postgres = "postgres:17-alpine@sha256:a14efa697bb582f59212a4f2005ba9429e8d5d1211c0473420c5355b81413006";
const bucket = "passo-hours-production-backups";
const caUrl = "https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt";
const caSha256 = "700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7";
const maxBytes = 256 * 1024 * 1024; // Below the R2 REST API's 300 MB single-object limit.

class BackupError extends Error {}

// Compare the live records, not just the presence of tables in the dump.
// A portal poll can change last_used between reads; a business edit must
// fail the comparison. The dump itself includes last_used and all PDF bytes.
const inventory = `
  set time zone 'UTC';
  select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(w order by owner) from hours.workspaces w),
    (select jsonb_agg(to_jsonb(g) - 'last_used' order by id) from hours.grants g),
    (select jsonb_agg(o order by owner, operation) from hours.operations o),
    (select jsonb_agg(jsonb_build_array(owner, workspace_id, invoice_id, sha256(content))
       order by owner, workspace_id, invoice_id) from hours.clockify_invoice_pdfs)
  )::text, 'UTF8')), 'hex')`;

// No shell on the host, no credentials in argv, no mounted data directory,
// and no forwarding Docker logs or database diagnostics into public CI logs.
function run(task: string, script: string, input: Buffer, options: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-i",
      "--log-driver=none",
      "--user=postgres",
      "--tmpfs=/tmp",
      ...options,
      postgres,
      "sh",
      "-ec",
      script
    ],
    { input, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, maxBuffer: maxBytes, timeout: 180_000 }
  );
  if (result.status !== 0 || result.error) throw new BackupError(`Postgres ${task} failed.`);
  return result.stdout;
}

export function restoreBackup(archive: Buffer) {
  // Only the isolated server sees the rehearsal SQL. Never run pg_restore
  // against the pooler or give the restore container production credentials.
  const migration = resolve("supabase/migrations/005_relational_workspace.sql");
  return run(
    "restore or migration rehearsal",
    `export PGHOST=/tmp PGDATABASE=postgres PGDATA=/tmp/postgres
     initdb -A trust --no-sync --no-locale --encoding=UTF8 </dev/null >/dev/null
     pg_ctl -w -l /tmp/postgres.log -o "-F -k /tmp -c listen_addresses=''" start </dev/null >/dev/null
     pg_restore --single-transaction --exit-on-error --no-owner -d postgres
     psql -XqAt -v ON_ERROR_STOP=1 -c "$INVENTORY"
     pending=$(psql -XqAt -v ON_ERROR_STOP=1 -c "select to_regclass('hours.workspace_accounts') is null")
     case "$pending" in
       t) psql -Xq --single-transaction -v ON_ERROR_STOP=1 -f /migration.sql >/dev/null ;;
       f) ;;
       *) exit 1 ;;
     esac`,
    archive,
    ["--network=none", "--mount", `type=bind,src=${migration},dst=/migration.sql,readonly`, "-e", "INVENTORY"],
    { INVENTORY: inventory }
  );
}

export function poolerHost(url: string, project: string) {
  if (!databaseMatchesProject(url, project)) throw new BackupError("Backup database does not match production.");
  const pooler = new URL(url);
  if (!pooler.hostname.endsWith(".pooler.supabase.com") || pooler.port !== "5432" || pooler.pathname !== "/postgres")
    throw new BackupError("Expected a Supabase session pooler.");
  return pooler.hostname;
}

async function dump(project: string, password: string) {
  const host = poolerHost(readFileSync("supabase/.temp/pooler-url", "utf8").trim(), project);
  const cert = await fetch(caUrl, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  const ca = Buffer.from(await cert.arrayBuffer());
  if (!cert.ok || createHash("sha256").update(ca).digest("hex") !== caSha256)
    throw new BackupError("Supabase CA verification failed.");
  const env = {
    PGHOST: host,
    PGUSER: `postgres.${project}`,
    PGPASSWORD: password,
    PGDATABASE: "postgres",
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: "/tmp/supabase.crt",
    PGCONNECT_TIMEOUT: "15",
    INVENTORY: inventory
  };
  const options = Object.keys(env).flatMap((key) => ["-e", key]);
  const remote = (task: string, command: string) =>
    run(task, `cat >"$PGSSLROOTCERT"; exec ${command}`, ca, options, env);
  const archive = remote("dump", "pg_dump --no-password --format=custom --lock-wait-timeout=5s --schema=hours");
  const expected = remote("inventory", 'psql -XqAt -w -v ON_ERROR_STOP=1 -c "$INVENTORY"');
  return { archive, expected };
}

export async function backup(env: NodeJS.ProcessEnv, request = fetch, capture = dump, restore = restoreBackup) {
  const { project } = releaseTarget("production", env);
  const { CLOUDFLARE_ACCOUNT_ID: account, R2_BACKUP_TOKEN: token, SUPABASE_DB_PASSWORD: password } = env;
  if (env.GITHUB_REF !== "refs/heads/production" || env.TARGET !== "production")
    throw new BackupError("Backups run only from the production release.");
  if (!account || !/^[a-f0-9]{32}$/.test(account) || !token || !password)
    throw new BackupError("Missing backup configuration.");

  const api = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}`;
  async function r2(path: string, body?: Buffer) {
    const response = await request(api + path, {
      method: body ? "PUT" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/octet-stream" }) },
      body: body && new Uint8Array(body),
      signal: AbortSignal.timeout(90_000),
      redirect: "error"
    });
    if (!response.ok)
      throw new BackupError(`R2 ${body ? "write" : "read"} failed (HTTP ${response.status}). Check bucket and token.`);
    return response;
  }
  const [managed, custom] = await Promise.all([r2("/domains/managed"), r2("/domains/custom")]);
  const dev = await managed.json();
  const domains = await custom.json();
  if (
    dev.success !== true ||
    dev.result?.enabled !== false ||
    domains.success !== true ||
    !Array.isArray(domains.result?.domains) ||
    domains.result.domains.length
  )
    throw new BackupError("The backup bucket must have no public domain or r2.dev access.");

  const { archive, expected } = await capture(project, password);
  if (
    archive.length > maxBytes ||
    archive.subarray(0, 5).toString() !== "PGDMP" ||
    !/^[0-9a-f]{64}\n$/.test(expected.toString())
  )
    throw new BackupError("Invalid or oversized database backup.");
  const key = `hours-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}.dump`;
  const path = `/objects/${key}`;
  const saved = await r2(path, archive);
  await saved.body?.cancel();
  const retrieved = Buffer.from(await (await r2(path)).arrayBuffer());
  if (!retrieved.equals(archive)) throw new BackupError("R2 backup differs from the original dump.");
  if (!restore(retrieved).equals(expected)) throw new BackupError("Restored records differ from production.");
  return key;
}

if (import.meta.main) {
  try {
    const key = await backup(process.env);
    console.log(`Private R2 backup restored and verified: ${key}`);
  } catch (error) {
    console.error(
      error instanceof BackupError ? error.message : "Production backup failed. Check project link and services."
    );
    process.exitCode = 1;
  }
}
