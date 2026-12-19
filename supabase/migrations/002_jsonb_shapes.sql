-- Earlier postgres.js writes encoded the JSON values twice. Unwrap only those rows.
update hours.workspaces set data = (data #>> '{}')::jsonb where jsonb_typeof(data) = 'string';
update hours.operations set result = (result #>> '{}')::jsonb where jsonb_typeof(result) = 'string';
update hours.grants set tools = (tools #>> '{}')::jsonb where jsonb_typeof(tools) = 'string';

alter table hours.workspaces add constraint workspace_data_object check (jsonb_typeof(data) = 'object');
alter table hours.operations add constraint operation_result_object check (jsonb_typeof(result) = 'object');
alter table hours.grants add constraint grant_tools_array check (jsonb_typeof(tools) = 'array');
