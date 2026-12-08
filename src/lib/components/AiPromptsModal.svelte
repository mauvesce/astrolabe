<script lang="ts">
	import type { WorkspaceStore } from '$lib/stores/workspace.svelte';
	import PhIcon from './PhIcon.svelte';
	import { Button, Checkbox, Modal, SearchInput, SidebarItem } from './ui';

	interface Props {
		store: WorkspaceStore;
		onClose: () => void;
	}

	interface PromptTemplate {
		id: string;
		title: string;
		category: string;
		targetPath: string;
		icon: string;
		description: string;
		prompt: string;
		isGuide?: boolean;
	}

	let { store, onClose }: Props = $props();

	let search = $state<string>('');
	let selectedId = $state<string>('api-definition');
	let includeGuide = $state<boolean>(false);
	let copied = $state<boolean>(false);

	let existingConnIds = $derived(
		store.data.connections.length > 0
			? store.data.connections.map((c) => `${c.id} (${c.type}: ${c.name})`).join(', ')
			: 'none yet'
	);

	let existingApiSlugs = $derived(
		store.data.apis.length > 0
			? store.data.apis.map((a) => `${a.slug} (${a.name})`).join(', ')
			: 'none yet'
	);

	let templates = $derived<PromptTemplate[]>([
		{
			id: 'api-definition',
			title: 'API Definition',
			category: 'API',
			targetPath: 'apis/<api-slug>/api.json',
			icon: 'globe',
			description: 'Convert OpenAPI, Swagger, WSDL/SOAP, Markdown docs, or cURL examples into an api.json definition.',
			prompt: `Generate a valid Astrolabe workspace API definition at \`apis/<api-slug>/api.json\` from the documentation I provide below.

Rules:
1. Use a lowercase kebab-case folder slug (\`[a-z0-9-]+\`).
2. Set \`"protocol": "rest"\` or \`"soap"\` (include \`"wsdl"\` and \`"targetNamespace"\` for SOAP when available).
3. Set \`"base"\` with optional \`{fieldKey}\` placeholders resolved from credentials (e.g. \`"https://{domain}/v1"\`).
4. Define \`"fields"\` ONLY for credential parameters required by this API: \`{ "key": "snake_case", "label": "Human label", "type": "text" | "secret" | "select", "options"?: [...] }\`.
5. Define \`"auth"\` injection rules: \`{ "in": "header" | "query" | "body", "name": "...", "value": "Bearer {token}" }\`.
6. Optionally include API-wide \`"headers"\` as \`[{ "key": "...", "value": "..." }]\`.
7. Add each documented endpoint under \`"endpoints"\` with \`id\`, \`name\`, \`method\` (\`GET|POST|PUT|PATCH|DELETE|SOAP\`), \`path\` (with \`{param}\` placeholders), \`params\`, optional \`headers\`, and formatted \`body\`.
8. Provide one realistic \`"sample"\` JSON response (and \`"sampleXml"\` for SOAP) for Scenario variable autocomplete.
9. Never invent undocumented endpoints or fields.

Output only the JSON file(s) with their target workspace path(s).

---
Paste API docs / OpenAPI / cURL examples below:
`
		},
		{
			id: 'connections',
			title: 'Connections (SSH & DB)',
			category: 'Workspace',
			targetPath: 'connections/<id>.json',
			icon: 'plugs-connected',
			description: 'Generate SSH jump hosts/bastions and Postgres, MySQL, or MSSQL database connection files.',
			prompt: `Generate Astrolabe connection JSON file(s) under \`connections/<connection-id>.json\` from the infrastructure details I provide below.

Existing workspace connections: ${existingConnIds}

Schemas:
- SSH connection (\`connections/ssh-<name>.json\`):
  {
    "id": "ssh_prod_bastion",
    "type": "ssh",
    "name": "Prod Bastion",
    "host": "bastion.example.com",
    "port": "22",
    "user": "deploy",
    "authMethod": "key",
    "privateKeyPath": "~/.ssh/id_ed25519",
    "passphrase": "",
    "via": ""
  }
  (Use \`"authMethod": "password"\` and \`"password"\` if password-authenticated. Set \`"via"\` to another SSH connection ID for jump hosts.)

- Database connection (\`connections/db-<name>.json\`):
  {
    "id": "db_prod_replica",
    "type": "db",
    "name": "Prod Replica",
    "engine": "postgres",
    "host": "10.0.0.15",
    "port": "5432",
    "database": "app_prod",
    "user": "readonly",
    "password": "",
    "via": "ssh_prod_bastion"
  }
  (\`"engine"\` must be \`"postgres"\`, \`"mysql"\`, or \`"mssql"\`. Leave \`"via"\` empty for direct connections.)

Output each file with its path and valid JSON. Never fabricate secrets—leave unknown passwords empty.

---
Paste server / database details below:
`
		},
		{
			id: 'credentials-queries',
			title: 'Credentials & Lookup Queries',
			category: 'API',
			targetPath: 'apis/<slug>/credentials.json & queries/<id>.json',
			icon: 'key',
			description: 'Create manual or SQL-backed API credentials along with parameterized lookup queries.',
			prompt: `Generate Astrolabe credential profiles (\`apis/<api-slug>/credentials.json\`) and any backing SQL lookup queries (\`queries/<query-id>.json\`).

Existing APIs: ${existingApiSlugs}
Existing connections: ${existingConnIds}

Schemas:
1. Credential query (\`queries/<id>.json\`):
   {
     "id": "q_site_creds",
     "name": "Site credentials",
     "connectionId": "<db-connection-id>",
     "shape": "row",
     "params": ["site_id"],
     "cache": {},
     "sql": "SELECT api_token, domain FROM integrations WHERE site_id = :site_id LIMIT 1"
   }
   - Use \`"shape": "row"\` when SQL returns one row whose columns map to credential fields.
   - Use \`"shape": "kv"\` when SQL returns multiple \`(slug, value)\` rows.
   - Use \`:param\` named bind syntax matching \`params\`.

2. Credentials array (\`apis/<api-slug>/credentials.json\`):
   [
     {
       "id": "c_prod",
       "api": "<api-id>",
       "name": "Production",
       "source": "query",
       "via": "",
       "values": {},
       "queryConfig": {
         "queryId": "q_site_creds",
         "params": { "site_id": "101" },
         "map": { "token": "api_token", "domain": "domain" },
         "cachedValues": null,
         "cachedAt": null
       }
     }
   ]
   - For manual credentials, set \`"source": "manual"\` and populate \`"values": { "<fieldKey>": "..." }\`.
   - Set \`"via"\` to an SSH connection ID if requests should tunnel over SSH.

---
Describe the API fields, credential environments, or SQL table structure below:
`
		},
		{
			id: 'scenarios',
			title: 'API Scenarios',
			category: 'API',
			targetPath: 'apis/<api-slug>/scenarios/<slug>.json',
			icon: 'flow-arrow',
			description: 'Build multi-step chained API workflows with variable interpolation and optional DB writes.',
			prompt: `Generate an Astrolabe Scenario JSON file at \`apis/<api-slug>/scenarios/<scenario-slug>.json\`.

Existing APIs: ${existingApiSlugs}
Existing connections: ${existingConnIds}

Schema:
{
  "id": "sc_check_and_sync",
  "api": "<api-id>",
  "name": "Check booking & sync",
  "credentialId": "<credential-id>",
  "steps": [
    {
      "id": "s1",
      "endpointIndex": 0,
      "credentialId": "<credential-id>",
      "inputs": [{ "key": "bookingId", "value": "TST-2938" }],
      "headers": [],
      "body": "",
      "then": [
        {
          "id": "a1",
          "type": "call",
          "open": true,
          "endpointIndex": 1,
          "inputs": [{ "key": "roomHash", "value": "{{s1.data.rooms[0].hash}}" }]
        },
        {
          "id": "a2",
          "type": "db",
          "open": true,
          "connectionId": "<db-connection-id>",
          "mode": "upsert-many",
          "table": "synced_rooms",
          "path": "rooms",
          "keyColumn": "hash",
          "columns": [
            { "key": "hash", "value": "{{item.hash}}" },
            { "key": "name", "value": "{{item.name}}" }
          ]
        }
      ]
    }
  ]
}

Use \`{{s1.data...}}\` to reference previous step responses. DB action \`mode\` supports \`"insert"\`, \`"insert-many"\`, \`"upsert-many"\`, or \`"update"\`.

---
Describe the multi-step workflow below:
`
		},
		{
			id: 'sql-exports',
			title: 'SQL Export Queries',
			category: 'Database',
			targetPath: 'exports/<id>.json',
			icon: 'file-arrow-down',
			description: 'Generate parameterized SQL export definitions for XLSX, CSV, JSON, or ZIP archive outputs.',
			prompt: `Generate Astrolabe SQL Export query JSON file(s) under \`exports/<export-id>.json\` (and optionally \`export-workspaces/<id>.json\`).

Existing connections: ${existingConnIds}

Schema (\`exports/<id>.json\`):
{
  "id": "exp_daily_orders",
  "workspaceId": "ew_default",
  "name": "Daily Orders Report",
  "connectionId": "<db-connection-id>",
  "sql": "SELECT id, created_at, total, status FROM orders WHERE created_at >= :start_date ORDER BY created_at DESC",
  "params": [
    { "name": "start_date", "label": "Start date", "type": "date", "defaultValue": "2025-01-01" }
  ],
  "columnWidths": [
    { "column": "id", "width": 16 },
    { "column": "created_at", "width": 22 }
  ],
  "sheetField": "sheet",
  "sheetName": "Orders",
  "format": "xlsx",
  "timeoutMs": 30000,
  "limit": 10000,
  "defaultFilename": "daily_orders"
}

Notes:
- \`"format"\`: \`"xlsx"\` | \`"csv"\` | \`"json"\` | \`"zip"\`.
- Parameter \`"type"\`: \`"text"\` | \`"number"\` | \`"date"\`. Use \`:param_name\` in SQL.
- If the query selects a column matching \`sheetField\`, XLSX exports automatically split rows into sheets by that value.
- For \`"format": "zip"\`, include \`"zipConfig": { "filenamePattern": "{id}.json", "contentColumn": "payload", "autoDetectJsonXml": true, "duplicateMode": "suffix", "nullMode": "skip" }\`.

---
Describe the report / export query requirements and table schema below:
`
		},
		{
			id: 'db-importer',
			title: 'Database Importer Presets',
			category: 'Database',
			targetPath: 'importer-presets/<id>.json',
			icon: 'upload-simple',
			description: 'Create reusable column-mapping and transformation presets for CSV, JSON, XLSX, or Parquet imports.',
			prompt: `Generate an Astrolabe Database Importer preset JSON file at \`importer-presets/<preset-id>.json\`.

Existing connections: ${existingConnIds}

Schema:
{
  "id": "imp_orders_csv",
  "name": "Orders CSV Import",
  "connectionId": "<db-connection-id>",
  "database": "app_prod",
  "table": "orders",
  "writeMode": "upsert",
  "duplicatePolicy": "skip",
  "keyColumns": ["external_id"],
  "batchSize": 500,
  "stopOnError": false,
  "mappings": [
    {
      "id": "m1",
      "sourceField": "Order ID",
      "sourceType": "string",
      "targetColumn": "external_id",
      "outputName": "external_id",
      "ignore": false,
      "transform": "trim",
      "required": true
    },
    {
      "id": "m2",
      "sourceField": "Amount",
      "sourceType": "decimal",
      "targetColumn": "total_amount",
      "outputName": "total_amount",
      "ignore": false,
      "transform": "to_decimal"
    }
  ]
}

Supported \`writeMode\`: \`"insert"\` | \`"upsert"\` | \`"update"\`.
Supported \`duplicatePolicy\`: \`"skip"\` | \`"overwrite"\` | \`"error"\`.
Supported \`transform\`: \`"none"\` | \`"trim"\` | \`"lowercase"\` | \`"uppercase"\` | \`"to_integer"\` | \`"to_decimal"\` | \`"to_boolean"\` | \`"to_iso_date"\` | \`"null_if_empty"\` | \`"json_stringify"\` | \`"default_value"\`.

---
Paste sample input columns / CSV headers and target table schema below:
`
		},
		{
			id: 'command-scripts',
			title: 'Command Scripts & Helpers',
			category: 'Automation',
			targetPath: 'commands/<name>.mjs & shared/<name>.mjs',
			icon: 'terminal-window',
			description: 'Write executable .mjs scripts that combine DB queries, SSH commands, and API calls.',
			prompt: `Write an Astrolabe Command Mode script at \`commands/<script-name>.mjs\` (and optional reusable helpers in \`shared/<helper-name>.mjs\`).

Existing APIs: ${existingApiSlugs}
Existing connections: ${existingConnIds}

Contract:
- Export a default async function receiving \`ctx\`:
  \`\`\`js
  export default async function run(ctx) {
    const rows = await ctx.db('db_id').query('SELECT id FROM items LIMIT 5');
    const res = await ctx.api('api-slug').call('Endpoint Name', { id: rows[0]?.id });
    ctx.log('Status:', res.status);
    return { count: rows.length, status: res.status };
  }
  \`\`\`
- Available \`ctx\` helpers:
  - \`ctx.db(connectionId)\` -> \`{ query(sql, params), execute(sql, params) }\`
  - \`ctx.ssh(connectionId)\` -> \`{ exec(cmd), tunnel(host, port) }\`
  - \`ctx.api(slug, credentialId?)\` -> \`{ call(endpointName, inputs) }\`
  - \`ctx.shared\` -> Exports loaded from \`shared/*.mjs\`
  - \`ctx.args\` -> Parsed JSON arguments provided in Command Mode UI
  - \`ctx.log(...args)\` -> Emits structured output lines in the console

---
Describe what the command script should automate below:
`
		},
		{
			id: 'sync-workspace',
			title: 'Sync Workspace',
			category: 'Sync',
			targetPath: 'sync/<id>.json',
			icon: 'arrows-left-right',
			description: 'Configure multi-server SFTP/SSH directory sync targets with a master node.',
			prompt: `Generate an Astrolabe Sync Workspace JSON file at \`sync/<sync-id>.json\`.

Existing connections: ${existingConnIds}

Schema:
{
  "id": "sync_edge_cluster",
  "name": "Prod Edge Cluster",
  "masterTargetId": "tgt_primary",
  "targets": [
    {
      "id": "tgt_primary",
      "label": "Edge EU-1 (Master)",
      "connectionId": "<ssh-connection-id>",
      "workingDir": "/var/www/app/config",
      "enabled": true
    },
    {
      "id": "tgt_node2",
      "label": "Edge EU-2",
      "connectionId": "<ssh-connection-id-2>",
      "workingDir": "/var/www/app/config",
      "enabled": true
    }
  ]
}

Every target's \`connectionId\` must reference an SSH connection in \`connections/\`.

---
List the servers, SSH connection IDs, and remote directories below:
`
		},
		{
			id: 'ai-guide',
			title: 'Full AI_GUIDE.md',
			category: 'Reference',
			targetPath: 'workspace/AI_GUIDE.md',
			icon: 'book-open-text',
			description: 'View or copy the full workspace/AI_GUIDE.md specification directly.',
			prompt:
				store.data.aiGuide ||
				'No workspace/AI_GUIDE.md file was found in the active workspace directory.',
			isGuide: true
		}
	]);

	let filteredTemplates = $derived.by(() => {
		const q = search.trim().toLowerCase();
		if (!q) return templates;
		return templates.filter(
			(t) =>
				t.title.toLowerCase().includes(q) ||
				t.category.toLowerCase().includes(q) ||
				t.targetPath.toLowerCase().includes(q) ||
				t.description.toLowerCase().includes(q)
		);
	});

	let selectedTemplate = $derived(
		templates.find((t) => t.id === selectedId) ?? templates[0]
	);

	let composedPrompt = $derived.by(() => {
		if (!selectedTemplate) return '';
		if (selectedTemplate.isGuide || !includeGuide || !store.data.aiGuide.trim()) {
			return selectedTemplate.prompt;
		}
		return `${selectedTemplate.prompt}\n\n---\nWorkspace AI_GUIDE.md reference:\n\n${store.data.aiGuide}`;
	});

	async function copyPrompt() {
		if (!composedPrompt) return;
		try {
			await navigator.clipboard?.writeText(composedPrompt);
			copied = true;
			setTimeout(() => {
				copied = false;
			}, 1500);
		} catch {
			// clipboard unavailable
		}
	}
</script>

<Modal
	open={true}
	{onClose}
	title="AI Workspace Prompts"
	subtitle="Copy ready-to-use prompts to generate workspace files with an AI model"
	size="lg"
>
	<div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
		<!-- Left template list -->
		<div class="flex flex-none flex-col overflow-hidden bg-canvas p-3 lg:w-64 lg:shadow-inset-right">
			<div class="pb-2">
				<SearchInput
					bind:value={search}
					size="sm"
					placeholder="Filter prompts…"
					ariaLabel="Filter AI prompts"
				/>
			</div>

			<div class="min-h-0 flex-1 space-y-0.5 overflow-auto">
				{#each filteredTemplates as item (item.id)}
					<SidebarItem
						active={item.id === selectedTemplate?.id}
						onclick={() => {
							selectedId = item.id;
							copied = false;
						}}
						class="py-2"
					>
						{#snippet leading()}
							<PhIcon
								name={item.icon}
								active={item.id === selectedTemplate?.id}
								size={16}
								class="shrink-0 text-ink-muted"
							/>
						{/snippet}
						<span class="block truncate">{item.title}</span>
						<small class="block truncate font-mono text-[11px] font-normal text-ink-muted">
							{item.category} · {item.targetPath}
						</small>
					</SidebarItem>
				{:else}
					<div class="px-2 py-6 text-center text-xs text-ink-muted">No matching prompts.</div>
				{/each}
			</div>
		</div>

		<!-- Right prompt preview -->
		<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-5">
			{#if selectedTemplate}
				<div class="mb-3 flex flex-wrap items-start justify-between gap-3">
					<div class="min-w-0 flex-1">
						<div class="flex items-center gap-2">
							<h3 class="m-0 text-balance text-sm font-semibold text-ink">{selectedTemplate.title}</h3>
							<span class="rounded-r1 bg-field px-2 py-0.5 font-mono text-[11px] text-ink-muted">
								{selectedTemplate.targetPath}
							</span>
						</div>
						<p class="mb-0 mt-1 text-pretty text-xs text-ink-muted">{selectedTemplate.description}</p>
					</div>

					<Button variant="primary" onclick={copyPrompt}>
						<PhIcon name="copy" activeName="check" active={copied} size={15} />
						<span>{copied ? 'Copied' : 'Copy prompt'}</span>
					</Button>
				</div>

				{#if !selectedTemplate.isGuide && store.data.aiGuide.trim()}
					<label class="mb-3 inline-flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
						<Checkbox
							checked={includeGuide}
							onChange={(val) => (includeGuide = val)}
						/>
						<span>Append full <code class="font-mono text-ink">workspace/AI_GUIDE.md</code> context</span>
					</label>
				{/if}

				<pre
					class="m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-r2 bg-field p-3.5 font-mono text-xs leading-relaxed text-ink select-text"
				>{composedPrompt}</pre>
			{/if}
		</div>
	</div>
</Modal>
