import { portalData, progressScope, type PortalSource } from "../../../packages/billing/portal.ts";
import type { Query } from "./service.ts";

// Keep the workspace-before-grant lock order used by link replacement and
// deletion. Recheck the grant after waiting for the lock, even on a retry.
// Select fields in Postgres so the Worker never parses the import archive.
export async function readPortal(query: Query, hash: string, origin: string) {
  const [row] = await query(
    `with locked as materialized (
       select w.data, w.owner, g.id
       from hours.grants g join hours.workspaces w on w.owner=g.owner
       where g.digest=$1 and g.kind='portal' and g.audience=$2
         and g.challenge is null and g.expires>now()
       for share of w
     ), authorized as (
       update hours.grants g set last_used=now() from locked w
       where g.id=w.id and g.owner=w.owner and g.digest=$1 and g.kind='portal'
         and g.audience=$2 and g.challenge is null and g.expires>clock_timestamp()
       returning w.data, g.label as client, g.tools ? $3::text as progress
     ), scoped as (
       select data, client, progress, jsonb_build_object('client',client) as vars,
         case when progress then jsonb_path_query_array(
           data, '$.projects[*] ? (@.client == $client)', jsonb_build_object('client',client)
         ) else '[]'::jsonb end as projects
       from authorized
     )
     select client, progress, jsonb_build_object(
       'issuer', data->'issuer',
       'clients', jsonb_path_query_array(data, '$.clients[*] ? (@.id == $client)', vars),
       'invoices', jsonb_path_query_array(data,
         '$.invoices[*] ? (@.client == $client && exists(@.issued) && exists(@.number))', vars),
       'projects', projects,
       'entries', case when progress then coalesce((
         select jsonb_agg(e - 'memo')
         from jsonb_array_elements(data->'entries') e
         where e->'billable'='true'::jsonb and e->>'rate' is not null
           and e->>'project' in (select p->>'id' from jsonb_array_elements(projects) p)
       ), '[]'::jsonb) else '[]'::jsonb end
     ) as snapshot from scoped`,
    [hash, origin, progressScope]
  );
  if (!row) return;
  // Keep the same allowlist and billing calculations as the owner's preview.
  return portalData(
    row.snapshot as PortalSource,
    String(row.client),
    Math.floor(Date.now() / 1000),
    row.progress === true
  );
}
