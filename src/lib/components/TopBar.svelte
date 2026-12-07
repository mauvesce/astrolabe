<script lang="ts">
  import type { WorkspaceStore } from "$lib/stores/workspace.svelte";
  import type { ApiTab, DbTab } from "$lib/types/workspace";
  import ApiConfigModal from "./ApiConfigModal.svelte";
  import PhIcon from "./PhIcon.svelte";
  import { Button, SegmentedControl, Select, type SelectOption } from "./ui";

  interface Props {
    store: WorkspaceStore;
  }

  let { store }: Props = $props();

  let apiConfigOpen = $state<boolean>(false);

  const tabs: Array<{ id: ApiTab; label: string }> = [
    { id: "explorer", label: "Explorer" },
    { id: "scenarios", label: "Scenarios" },
    { id: "credentials", label: "Credentials" },
  ];

  const dbTabs: Array<{ id: DbTab; label: string }> = [
    { id: "explorer", label: "Explorer" },
    { id: "exporter", label: "Exporter" },
    { id: "migration", label: "Migration" },
    { id: "importer", label: "Importer" },
  ];

  let apiOptions = $derived<SelectOption[]>(
    store.data.apis.map((api) => ({ value: api.id, label: api.name }))
  );

  let syncOptions = $derived<SelectOption[]>(
    store.data.syncWorkspaces.map((sw) => ({ value: sw.id, label: sw.name }))
  );

  let dbWorkspaceOptions = $derived<SelectOption[]>(
    store.data.exportWorkspaces.map((ew) => ({
      value: ew.id,
      label: ew.name,
      meta:
        ew.connectionIds !== undefined
          ? `${ew.connectionIds.length} conn`
          : "all",
    }))
  );
</script>

<header class="flex flex-none flex-wrap items-center gap-3 px-3 pb-2 pt-2.5">
  {#if store.mode === "api"}
    <!-- API selector + Import WSDL -->
    <div class="inline-flex items-center gap-1.5">
      <Select
        variant="elevated"
        searchable
        searchPlaceholder="Search APIs…"
        placeholder="No APIs"
        aria-label="API"
        disabled={apiOptions.length === 0}
        options={apiOptions}
        value={store.activeApiId}
        onChange={(val) => store.selectApi(val)}
      />

      <Button
        variant="ghost"
        iconOnly
        disabled={!store.activeApi}
        aria-label="API base URL and headers"
        tooltip="API base URL & headers"
        onclick={() => (apiConfigOpen = true)}
      >
        <PhIcon name="sliders" size={15} />
      </Button>

      <Button
        variant="ghost"
        iconOnly
        aria-label="Import API (OpenAPI / WSDL)"
        tooltip="Import API (OpenAPI / WSDL)"
        onclick={() => store.openApiImport("openapi")}
      >
        <PhIcon name="cloud-arrow-down" size={16} />
      </Button>
    </div>

    <!-- Scoped tabs -->
    <SegmentedControl
      items={tabs}
      value={store.tab}
      size="nav"
      role="tablist"
      onChange={(id) => (store.tab = id as ApiTab)}
    />
  {:else if store.mode === "sync"}
    <!-- Sync Workspace selector + New sync workspace -->
    <div class="inline-flex items-center gap-1.5">
      <Select
        variant="elevated"
        searchable
        searchPlaceholder="Search sync workspaces…"
        placeholder="No sync workspaces"
        aria-label="Sync workspace"
        disabled={syncOptions.length === 0}
        options={syncOptions}
        value={store.syncSel}
        onChange={(val) => store.selectSyncWorkspace(val)}
      />

      <Button
        variant="ghost"
        iconOnly
        aria-label="New sync workspace"
        tooltip="New sync workspace"
        onclick={() => store.createSyncWorkspace()}
      >
        <PhIcon name="plus" size={16} />
      </Button>

      {#if store.activeSyncWorkspace}
        {@const masterTgt =
          store.activeSyncWorkspace.targets.find(
            (t) => t.id === store.activeSyncWorkspace?.masterTargetId
          ) ?? store.activeSyncWorkspace.targets[0]}
        {#if masterTgt}
          <span class="hidden items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted sm:inline-flex">
            <span aria-hidden="true">·</span>
            <span>Master:</span>
            <span class="font-medium text-ink">{masterTgt.label || masterTgt.workingDir}</span>
          </span>
        {/if}
      {/if}
    </div>
  {:else if store.mode === "export"}
    <!-- Shared Database Workspace selector (left of tabs, shared across Explorer / Exporter / Migration / Importer) -->
    <div class="inline-flex items-center gap-1.5">
      <Select
        variant="elevated"
        searchable
        searchPlaceholder="Search database workspaces…"
        placeholder="No workspaces"
        aria-label="Database workspace"
        disabled={dbWorkspaceOptions.length === 0}
        options={dbWorkspaceOptions}
        value={store.exportWorkspaceSel}
        onChange={(val) => store.selectExportWorkspace(val)}
      />

      <Button
        variant="ghost"
        iconOnly
        aria-label="New database workspace"
        tooltip="New database workspace"
        onclick={() => store.openCreateDbWorkspaceModal()}
      >
        <PhIcon name="plus" size={16} />
      </Button>

      <Button
        variant="ghost"
        iconOnly
        disabled={!store.activeExportWorkspace}
        aria-label="Configure workspace connections"
        tooltip="Configure workspace connections"
        onclick={() => store.openEditDbWorkspaceModal()}
      >
        <PhIcon name="sliders" size={15} />
      </Button>
    </div>

    <!-- Database scoped tabs -->
    <SegmentedControl
      items={dbTabs}
      value={store.dbTab}
      size="nav"
      role="tablist"
      onChange={(id) => (store.dbTab = id as DbTab)}
    />

    {#if store.dbTab === "exporter" && store.exportBundle.length > 1}
      <span class="hidden items-center gap-1.5 whitespace-nowrap text-xs text-ink-muted tabular-nums sm:inline-flex">
        <span aria-hidden="true">·</span>
        <span class="font-medium text-ink">{store.exportBundle.length} queries in XLSX bundle</span>
      </span>
    {/if}
  {/if}
</header>

<ApiConfigModal {store} open={apiConfigOpen} onClose={() => (apiConfigOpen = false)} />
