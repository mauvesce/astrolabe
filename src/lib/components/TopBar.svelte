<script lang="ts">
  import { m } from "$lib/paraglide/messages";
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
  let syncPathDraft = $state<string>("");
  let syncPathInputEl = $state<HTMLInputElement | null>(null);

  let currentSyncPath = $derived(store.syncSelectedPath || store.syncCurrentDir || "");

  let activeMasterTarget = $derived(
    store.activeSyncWorkspace
      ? store.activeSyncWorkspace.targets.find(
          (t) => t.id === store.activeSyncWorkspace?.masterTargetId
        ) ?? store.activeSyncWorkspace.targets[0]
      : undefined
  );

  $effect(() => {
    syncPathDraft = currentSyncPath;
  });

  async function submitSyncPath() {
    await store.jumpToSyncPath(syncPathDraft.trim());
    if (!store.syncError) {
      syncPathInputEl?.blur();
    }
  }

  function navigateToSyncRoot() {
    syncPathDraft = "";
    store.syncCurrentDir = "";
    store.syncSelectedPath = "";
    store.syncPushResult = null;
    void store.refreshSyncCompare();
  }

  const tabs: Array<{ id: ApiTab; label: string }> = [
    { id: "explorer", label: m.ws_tab_explorer() },
    { id: "scenarios", label: m.ws_tab_scenarios() },
    { id: "credentials", label: m.ws_tab_credentials() },
  ];

  const dbTabs: Array<{ id: DbTab; label: string }> = [
    { id: "explorer", label: m.ws_tab_explorer() },
    { id: "migration", label: m.ws_tab_migration() },
    { id: "importer", label: m.ws_tab_importer() },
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

{#if store.mode !== "command"}
<header class="flex min-h-[38px] flex-none flex-wrap items-center gap-2.5 px-0.5">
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
    <div class="inline-flex shrink-0 items-center gap-1.5">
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
    </div>

    {#if activeMasterTarget}
      <form
        class="flex h-9 min-w-52 flex-1 items-center rounded-[9px] border border-line-subtle bg-recessed pl-2 pr-1 transition-[border-color,background-color] duration-150 ease-ui hover:border-line-interactive focus-within:border-line-focus focus-within:bg-field-hover"
        onsubmit={(e: SubmitEvent) => {
          e.preventDefault();
          void submitSyncPath();
        }}
      >
        <button
          type="button"
          class="inline-flex shrink-0 items-center gap-1.5 rounded px-1 py-0.5 text-xs font-medium text-ink transition-[background-color,color,transform] duration-150 ease-ui hover:bg-hover active:scale-[0.98]"
          data-tip={activeMasterTarget.workingDir
            ? `Go to root (${activeMasterTarget.workingDir})`
            : "Go to working directory root"}
          onclick={navigateToSyncRoot}
        >
          <PhIcon name="hard-drives" size={14} class="shrink-0 text-ink-muted" />
          <span class="max-w-44 truncate">
            {activeMasterTarget.label || activeMasterTarget.workingDir}
          </span>
        </button>
        <span
          class="shrink-0 select-none px-0.5 font-mono text-xs text-ink-muted"
          aria-hidden="true"
        >
          /
        </span>
        <input
          bind:this={syncPathInputEl}
          type="text"
          bind:value={syncPathDraft}
          class="h-full min-w-0 flex-1 border-0 bg-transparent px-1 font-mono text-xs text-ink placeholder:text-ink-muted/70 focus:outline-none focus-visible:outline-none"
          placeholder="path/to/dir or file…"
          aria-label="Current directory or file path"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          onkeydown={(e: KeyboardEvent) => {
            if (e.key === "Escape") {
              syncPathDraft = currentSyncPath;
              syncPathInputEl?.blur();
            }
          }}
        />
        {#if syncPathDraft.trim() !== currentSyncPath}
          <Button
            type="submit"
            variant="ghost"
            size="xs"
            iconOnly
            class="shrink-0 text-acc"
            disabled={store.syncLoading}
            aria-label="Go to path"
            tooltip="Jump to path (Enter)"
          >
            <PhIcon name="arrow-right" size={13} />
          </Button>
        {/if}
      </form>
    {/if}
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
  {/if}
</header>
{/if}

<ApiConfigModal {store} open={apiConfigOpen} onClose={() => (apiConfigOpen = false)} />
