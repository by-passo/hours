import { portalData, progressScope, type PortalSource } from "../../../packages/billing/portal.ts";
import type { Query } from "./service.ts";

// One statement takes a consistent workspace snapshot without locking the
// owner row. UPDATE rechecks the live grant if a revocation races this read.
// No transaction stays open while the Worker processes the result.
export async function readPortal(query: Query, hash: string, origin: string) {
  const [row] = await query(
    `with authorized as (
       update hours.grants g set last_used=now()
       where g.digest=$1 and g.kind='portal'
         and g.audience=$2 and g.challenge is null and g.expires>clock_timestamp()
       returning g.owner, g.portal_client_id as client, g.tools ? $3::text as progress
     )
     select a.client, a.progress, jsonb_build_object(
       'issuer', s.settings->'issuer',
       'clients', jsonb_build_array(jsonb_build_object('id', c.id, 'name', c.name, 'currency', c.currency)),
       'invoices', coalesce((
         select jsonb_agg(i.record order by i.position) from hours.invoice_records i
         where i.workspace_id=a.owner and i.client_id=a.client and i.issued is not null
       ), '[]'),
       'projects', case when a.progress then coalesce((
         select jsonb_agg(p.record order by p.position) from hours.project_records p
         where p.workspace_id=a.owner and p.client_id=a.client
       ), '[]') else '[]'::jsonb end,
       'entries', case when a.progress then coalesce((
         select jsonb_agg(e.record - 'memo' order by e.position)
         from hours.entry_records e join hours.projects p
           on p.workspace_id=e.workspace_id and p.id=e.project_id
         where e.workspace_id=a.owner and p.client_id=a.client and e.billable
       ), '[]'::jsonb) else '[]'::jsonb end
     ) as snapshot from authorized a
     join hours.workspace_settings s on s.workspace_id=a.owner
     join hours.clients c on c.workspace_id=a.owner and c.id=a.client`,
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
