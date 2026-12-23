-- A browser connection survives the popup closing. Only the extension knows
-- the device credential; the web app approves its public SHA-256 challenge.
-- Legacy grants have neither column and keep their original expiry.
alter table hours.grants
  add column device_digest text unique,
  add column access_expires timestamptz,
  add constraint device_only_for_extension check (device_digest is null or kind = 'extension');
