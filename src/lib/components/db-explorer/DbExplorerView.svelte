<script lang="ts">
  import { onMount } from "svelte";
  import * as m from "$lib/paraglide/messages";
  import type { WorkspaceStore } from "$lib/stores/workspace.svelte";
  import type { DbExplorerTab } from "$lib/types/db-explorer";
  import type {
    DbConnection,
    ExportFormat,
    ExportQueryDefinition,
  } from "$lib/types/workspace";
  import PhIcon from "../PhIcon.svelte";
  import SqlExportSettingsModal from "../SqlExportSettingsModal.svelte";
  import { NOTICE_IN, NOTICE_OUT, subtleShift } from "../ui/transitions";
  import {
    Button,
    CollapsibleDrawer,
    EmptyState,
    Kbd,
    SearchInput,
    Select,
    Sheet,
    SqlClauseInput,
    Toast,
    type SelectOption,
    type SqlSuggestion,
  } from "../ui";
  import DbExplorerCopyControls from "./DbExplorerCopyControls.svelte";
  import DbExplorerDataGrid from "./DbExplorerDataGrid.svelte";
  import DbExplorerExportControls from "./DbExplorerExportControls.svelte";
  import DbExplorerInspectorDrawer from "./DbExplorerInspectorDrawer.svelte";
  import DbExplorerModals from "./DbExplorerModals.svelte";
  import DbExplorerPaginationControls from "./DbExplorerPaginationControls.svelte";
  import DbExplorerSidebar from "./DbExplorerSidebar.svelte";
  import DbExplorerSqlConsole from "./DbExplorerSqlConsole.svelte";
  import DbExplorerTabsPopover from "./DbExplorerTabsPopover.svelte";
  import DbExplorerTxControls from "./DbExplorerTxControls.svelte";

  interface Props {
    store: WorkspaceStore;
  }

  let { store }: Props = $props();

  let explorer = $derived(store.dbExplorer);
  let activeTab = $derived(explorer.activeTab);
  let tabListEl = $state<HTMLDivElement | null>(null);
  let canScrollLeft = $state<boolean>(false);
  let canScrollRight = $state<boolean>(false);
  let draggingTabId = $state<string | null>(null);
  let dropTarget = $state<{ tabId: string; side: 'left' | 'right' } | null>(null);
  let suppressNextTabClick = false;

  function startTabPointerDrag(e: PointerEvent, tabId: string) {
    if (e.button !== 0 || explorer.tabs.length <= 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-tab-close]')) return;

    const startX = e.clientX;
    let started = false;

    const resolveDropTarget = (clientX: number): { tabId: string; side: 'left' | 'right' } | null => {
      if (!tabListEl) return null;
      const tabEls = Array.from(tabListEl.querySelectorAll<HTMLElement>('[data-tab-id]'));
      if (tabEls.length === 0) return null;

      for (const el of tabEls) {
        const rect = el.getBoundingClientRect();
        if (clientX <= rect.right) {
          const id = el.dataset.tabId || '';
          const side: 'left' | 'right' = clientX < rect.left + rect.width / 2 ? 'left' : 'right';
          return id ? { tabId: id, side } : null;
        }
      }
      const last = tabEls[tabEls.length - 1];
      const lastId = last?.dataset.tabId || '';
      return lastId ? { tabId: lastId, side: 'right' } : null;
    };

    const onMove = (ev: PointerEvent) => {
      if (!started) {
        if (Math.abs(ev.clientX - startX) < 4) return;
        started = true;
        draggingTabId = tabId;
        document.body.style.userSelect = 'none';
      }

      if (tabListEl) {
        const stripRect = tabListEl.getBoundingClientRect();
        const edgeZone = 36;
        if (ev.clientX < stripRect.left + edgeZone) {
          tabListEl.scrollLeft -= 10;
        } else if (ev.clientX > stripRect.right - edgeZone) {
          tabListEl.scrollLeft += 10;
        }
      }

      const nextTarget = resolveDropTarget(ev.clientX);
      if (nextTarget && nextTarget.tabId === tabId) {
        dropTarget = null;
      } else {
        dropTarget = nextTarget;
      }
    };

    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.style.userSelect = '';

      if (started) {
        if (commit && dropTarget && dropTarget.tabId !== tabId) {
          const fromIdx = explorer.tabs.findIndex((t) => t.id === tabId);
          const targetIdx = explorer.tabs.findIndex((t) => t.id === dropTarget!.tabId);
          if (fromIdx >= 0 && targetIdx >= 0) {
            let insertIdx = dropTarget.side === 'right' ? targetIdx + 1 : targetIdx;
            if (fromIdx < insertIdx) insertIdx -= 1;
            explorer.reorderTab(tabId, insertIdx);
          }
        }
        suppressNextTabClick = true;
        requestAnimationFrame(() => {
          suppressNextTabClick = false;
        });
      }
      draggingTabId = null;
      dropTarget = null;
    };

    const onUp = () => finish(true);
    const onCancel = () => finish(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }

  function updateTabScrollFades() {
    if (!tabListEl) {
      canScrollLeft = false;
      canScrollRight = false;
      return;
    }
    canScrollLeft = tabListEl.scrollLeft > 4;
    canScrollRight =
      tabListEl.scrollLeft + tabListEl.clientWidth < tabListEl.scrollWidth - 4;
  }

  function handleTabWheel(e: WheelEvent) {
    if (!tabListEl) return;
    if (tabListEl.scrollWidth <= tabListEl.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      tabListEl.scrollLeft += e.deltaY;
      updateTabScrollFades();
    }
  }

  $effect(() => {
    const el = tabListEl;
    const tabCount = explorer.tabs.length;
    void tabCount;
    if (!el) return;
    updateTabScrollFades();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => updateTabScrollFades());
    observer.observe(el);
    return () => observer.disconnect();
  });

  $effect(() => {
    const activeId = activeTab?.id;
    const _len = explorer.tabs.length;
    void _len;
    if (!activeId || !tabListEl) return;
    const rafId = requestAnimationFrame(() => {
      const el = tabListEl?.querySelector<HTMLElement>(
        `[data-tab-id="${CSS.escape(activeId)}"]`,
      );
      if (!el) return;
      const reduceMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({
        behavior: reduceMotion ? "instant" : "smooth",
        block: "nearest",
        inline: "nearest",
      });
    });
    return () => cancelAnimationFrame(rafId);
  });

  onMount(() => {
    const workspaceDbConns = store.data.connections.filter(
      (c): c is DbConnection => c.type === "db",
    );
    void explorer.ensureInitialized(workspaceDbConns);
  });

  $effect(() => {
    if (!explorer.initialized) return;
    explorer.persistTabsToStorage();
  });

  let pageSizeOptions = $derived<SelectOption[]>(
    [25, 50, 100, 250].map((n) => ({
      value: n,
      label: m.dbe_page_rows_option({ count: String(n) }),
      mono: false,
    })),
  );

  // Schema-driven autocomplete suggestions for WHERE / GROUP BY / ORDER BY
  let activeColumns = $derived.by(() => {
    if (!activeTab) return [];
    if (activeTab.kind === "table") {
      return (
        explorer.getTable(
          activeTab.connectionId,
          activeTab.database,
          activeTab.objectName,
        )?.columns ??
        activeTab.result?.columns ??
        []
      );
    }
    return activeTab.result?.columns ?? [];
  });

  let whereSuggestions = $derived.by((): SqlSuggestion[] => {
    const colSugs: SqlSuggestion[] = activeColumns.map((c) => ({
      label: c.name,
      meta: c.type,
      kind: "column",
    }));
    const opSugs: SqlSuggestion[] = [
      { label: "AND", kind: "keyword", meta: "logical" },
      { label: "OR", kind: "keyword", meta: "logical" },
      { label: "IN ()", insertText: "IN (", kind: "operator", meta: "list" },
      { label: "LIKE", kind: "operator", meta: "pattern" },
      { label: "ILIKE", kind: "operator", meta: "case-insensitive" },
      { label: "IS NULL", kind: "operator", meta: "null check" },
      { label: "IS NOT NULL", kind: "operator", meta: "null check" },
    ];
    return [...colSugs, ...opSugs];
  });

  let orderBySuggestions = $derived.by((): SqlSuggestion[] => {
    const colSugs: SqlSuggestion[] = activeColumns.map((c) => ({
      label: c.name,
      meta: c.type,
      kind: "column",
    }));
    const dirSugs: SqlSuggestion[] = [
      { label: "ASC", kind: "keyword", meta: "ascending" },
      { label: "DESC", kind: "keyword", meta: "descending" },
    ];
    return [...colSugs, ...dirSugs];
  });

  function handleSortFromGrid(
    tab: DbExplorerTab,
    colName: string,
    dir: "ASC" | "DESC" | null,
  ) {
    tab.orderByClause = dir ? `${colName} ${dir}` : "";
    void explorer.runTabQuery(tab.id, true);
  }

  function handleAppendWhere(tab: DbExplorerTab, expr: string) {
    tab.whereClause = tab.whereClause.trim()
      ? `(${tab.whereClause.trim()}) AND ${expr}`
      : expr;
    void explorer.runTabQuery(tab.id, true);
  }

  let exportModalState = $state<{
    tabId: string;
    query: ExportQueryDefinition;
    initialView: "confirm" | "settings";
    promptZipExport: boolean;
    sqlOverride?: string;
    scopeLabelOverride?: string;
    sourceContext: string;
    scopeLabel: string;
    isSavedQuery: boolean;
    previewColumns: string[];
    sampleRow: Record<string, unknown>;
    includeAllColumns: boolean;
    visibleColumnCount: number;
    totalColumnCount: number;
    canToggleColumnScope: boolean;
  } | null>(null);

  function buildTabScopeLabel(
    tab: DbExplorerTab,
    override?: string,
    includeAllColumns = false,
  ): string {
    if (override) return override;
    if (tab.kind === "console") return m.sql_export_scope_full_query();
    const kindLabel =
      tab.kind === "view"
        ? m.dbe_view_scope_view()
        : tab.kind === "custom_from"
          ? m.dbe_view_scope_custom_from()
          : m.dbe_view_scope_table();
    const modifiers: string[] = [];
    if (tab.whereClause.trim()) modifiers.push(m.dbe_view_mod_filtered());
    if (tab.orderByClause.trim()) modifiers.push(m.dbe_view_mod_sorted());
    const colSummary = explorer.getTabColumnSummary(tab);
    if (!includeAllColumns && colSummary.hiddenCount > 0) {
      modifiers.push(
        m.dbe_view_mod_cols({
          visible: String(colSummary.visible.length),
          total: String(colSummary.all.length),
        }),
      );
    }
    const suffix = modifiers.length > 0 ? ` (${modifiers.join(", ")})` : "";
    return `${kindLabel} ${tab.objectName}${suffix}`;
  }

  function openTabExportModal(
    tabId: string,
    opts?: {
      initialView?: "confirm" | "settings";
      promptZipExport?: boolean;
      format?: ExportFormat;
      sqlOverride?: string;
      scopeLabel?: string;
    },
  ) {
    const tab = explorer.tabs.find((t) => t.id === tabId);
    const built = explorer.buildExportQueryForTab(tabId, opts?.sqlOverride, {
      includeAllColumns: false,
    });
    if (!tab || !built) {
      explorer.showToast(m.dbe_view_no_sql_export(), "error");
      return;
    }
    if (opts?.format) {
      built.query.format = opts.format;
    }
    const colSummary = explorer.getTabColumnSummary(tab);
    const canToggleColumnScope =
      tab.kind !== "console" &&
      !opts?.sqlOverride &&
      colSummary.hiddenCount > 0;
    const previewColumns =
      tab.kind !== "console" &&
      !opts?.sqlOverride &&
      colSummary.visible.length > 0
        ? colSummary.visible
        : (tab.result?.columns ?? []).map((c) => c.name);
    const rawFirst = tab.result?.rows?.[0];
    const sampleRow: Record<string, unknown> = {};
    if (rawFirst) {
      for (const [k, v] of Object.entries(rawFirst)) {
        if (k !== "__rowKey") sampleRow[k] = v;
      }
    }
    const connName =
      explorer.getConnection(tab.connectionId)?.name ?? tab.connectionId;
    const sourceParts = [
      connName,
      tab.database,
      tab.kind === "console" ? tab.title : tab.objectName,
    ].filter(Boolean);

    exportModalState = {
      tabId,
      query: built.query,
      initialView: opts?.initialView ?? "confirm",
      promptZipExport: Boolean(opts?.promptZipExport),
      sqlOverride: opts?.sqlOverride,
      scopeLabelOverride: opts?.scopeLabel,
      sourceContext: sourceParts.join(" · "),
      scopeLabel: buildTabScopeLabel(tab, opts?.scopeLabel, false),
      isSavedQuery: Boolean(tab.consoleSavedQueryId),
      previewColumns,
      sampleRow,
      includeAllColumns: false,
      visibleColumnCount: colSummary.visible.length,
      totalColumnCount: colSummary.all.length,
      canToggleColumnScope,
    };
  }

  function setExportColumnScope(mode: "visible" | "all") {
    const state = exportModalState;
    if (!state) return;
    const tab = explorer.tabs.find((t) => t.id === state.tabId);
    if (!tab) return;
    const includeAllColumns = mode === "all";
    const rebuilt = explorer.buildExportQueryForTab(
      state.tabId,
      state.sqlOverride,
      {
        includeAllColumns,
      },
    );
    if (!rebuilt) return;
    const colSummary = explorer.getTabColumnSummary(tab);
    state.includeAllColumns = includeAllColumns;
    state.query.sql = rebuilt.query.sql;
    state.scopeLabel = buildTabScopeLabel(
      tab,
      state.scopeLabelOverride,
      includeAllColumns,
    );
    state.previewColumns = includeAllColumns
      ? colSummary.all
      : colSummary.visible;
  }

  function syncExportSettingsToTab() {
    const state = exportModalState;
    if (!state) return;
    const tab = explorer.tabs.find((t) => t.id === state.tabId);
    if (!tab) return;
    const cfg = explorer.ensureTabExportConfig(tab);
    cfg.format = state.query.format;
    cfg.sheetField = state.query.sheetField ?? "sheet";
    cfg.sheetName = state.query.sheetName ?? tab.title;
    cfg.columnWidths = state.query.columnWidths ?? [];
    cfg.timeoutMs = state.query.timeoutMs;
    cfg.limit = state.query.limit;
    cfg.defaultFilename = state.query.defaultFilename;
    cfg.zipConfig = state.query.zipConfig;
    if (tab.consoleSavedQueryId) {
      store.debouncePersist(() => explorer.persistSavedQueryFromTab(tab.id));
    }
  }

  function tabIcon(kind: DbExplorerTab["kind"]): string {
    if (kind === "view") return "eyeglasses";
    if (kind === "custom_from") return "git-merge";
    if (kind === "console") return "terminal";
    return "table";
  }

  let tabDisplayLabels = $derived.by(() => {
    const counts = new Map<string, number>();
    const distinctConns = new Set<string>();
    for (const t of explorer.tabs) {
      const key = t.title.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (t.connectionId) distinctConns.add(t.connectionId);
    }
    const multiConn =
      distinctConns.size > 1 || explorer.workspaceConnections.length > 1;
    const map = new Map<string, string>();
    for (const t of explorer.tabs) {
      const key = t.title.trim().toLowerCase();
      let label = t.title;
      if ((counts.get(key) ?? 0) > 1 && t.database) {
        label = `${t.database}.${label}`;
      }
      if (multiConn && t.connectionId) {
        const connName = explorer.getConnection(t.connectionId)?.name;
        if (connName) label = `${label} [${connName}]`;
      }
      map.set(t.id, label);
    }
    return map;
  });

  function getTabDisplayLabel(tab: DbExplorerTab): string {
    return tabDisplayLabels.get(tab.id) ?? tab.title;
  }

  function isDataTab(tab?: DbExplorerTab): boolean {
    return Boolean(
      tab &&
        (tab.kind === "table" ||
          tab.kind === "view" ||
          tab.kind === "custom_from"),
    );
  }

  let filteredHistory = $derived.by(() => {
    const q = explorer.historyFilter.trim().toLowerCase();
    if (!q) return explorer.history;
    return explorer.history.filter(
      (h) =>
        h.sql.toLowerCase().includes(q) ||
        h.database.toLowerCase().includes(q) ||
        h.connectionName.toLowerCase().includes(q),
    );
  });

  let activePendingCount = $derived(
    activeTab ? explorer.getPendingCount(activeTab) : 0,
  );

  $effect(() => {
    const req = store.pendingDbExportRequest;
    if (!req) return;
    store.pendingDbExportRequest = null;
    openTabExportModal(req.tabId, { initialView: req.initialView });
  });

  function hasBlockingDbModal(): boolean {
    return Boolean(
      store.modal ||
        store.paletteMode !== null ||
        explorer.schemaModal?.open ||
        explorer.ddlModal?.open ||
        explorer.dbModal?.open ||
        explorer.visibleDbModal?.open ||
        explorer.customFromModal?.open ||
        explorer.saveQueryModal?.open ||
        explorer.confirmModal ||
        exportModalState,
    );
  }

  function cycleDbTab(delta: 1 | -1) {
    if (explorer.tabs.length <= 1 || !activeTab) return;
    const idx = explorer.tabs.findIndex((t) => t.id === activeTab.id);
    if (idx < 0) return;
    const next =
      explorer.tabs[
        (idx + delta + explorer.tabs.length) % explorer.tabs.length
      ];
    if (next) explorer.selectTab(next.id);
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if (hasBlockingDbModal()) return;

    if (store.matchesKeybind(e, "db.newConsole")) {
      e.preventDefault();
      explorer.openConsoleTab();
      return;
    }

    if (store.matchesKeybind(e, "db.closeTab") && activeTab) {
      e.preventDefault();
      e.stopPropagation();
      explorer.closeTab(activeTab.id);
      return;
    }

    if (store.matchesKeybind(e, "db.prevTab")) {
      e.preventDefault();
      cycleDbTab(-1);
      return;
    }

    if (store.matchesKeybind(e, "db.nextTab")) {
      e.preventDefault();
      cycleDbTab(1);
      return;
    }

    if (store.matchesKeybind(e, "db.toggleHistory")) {
      e.preventDefault();
      explorer.historyOpen = !explorer.historyOpen;
    }
  }
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<main class="flex min-h-0 flex-1 flex-col gap-2.5 lg:flex-row lg:gap-0">
  <!-- Left Sidebar: Saved Connections, Databases, Tables, Views, Routines, Custom Froms -->
  <DbExplorerSidebar
    {store}
    {explorer}
    collapsed={store.sidebarCollapsed.dbExplorer}
    onToggleCollapse={() => store.toggleSidebar("dbExplorer")}
    onConfigureWorkspace={() => store.openEditDbWorkspaceModal()}
  />

  <!-- Primary Workspace Sheet -->
  <Sheet minHeight={false} class="relative flex-1">
    <!-- ROW 1: Tabs -->
    <div
      class="flex h-9 flex-none items-stretch gap-1 border-b border-line bg-panel"
    >
      <div class="relative flex min-w-0 flex-1 items-stretch">
        <div
          bind:this={tabListEl}
          class="db-tab-strip flex h-full min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto"
          class:fade-left={canScrollLeft}
          class:fade-right={canScrollRight}
          role="tablist"
          aria-label={m.dbe_view_open_tabs_aria()}
          onscroll={updateTabScrollFades}
          onwheel={handleTabWheel}
        >
          {#each explorer.tabs as tab (tab.id)}
            {@const isActive = activeTab?.id === tab.id}
            {@const dirty = explorer.hasUnsavedChanges(tab)}
            {@const displayLabel = getTabDisplayLabel(tab)}
            {@const isDragging = draggingTabId === tab.id}
            {@const isDropLeft = dropTarget?.tabId === tab.id && dropTarget.side === 'left'}
            {@const isDropRight = dropTarget?.tabId === tab.id && dropTarget.side === 'right'}
            <div
              data-tab-id={tab.id}
              class="group relative flex h-full shrink-0 select-none items-stretch text-xs transition-[background-color,color,opacity] duration-150 ease-ui {isActive
                ? 'bg-tab-active font-medium text-ink-strong shadow-inset-tab'
                : 'bg-transparent text-ink-muted hover:bg-hover hover:text-ink'} {isDragging
                ? 'opacity-45'
                : ''}"
            >
              {#if isDropLeft}
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute bottom-1 left-0 top-1 z-20 w-[2px] rounded-full bg-acc"
                ></span>
              {/if}
              {#if isDropRight}
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute bottom-1 right-0 top-1 z-20 w-[2px] rounded-full bg-acc"
                ></span>
              {/if}
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                class="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-3 pr-8 text-left transition-transform duration-100 ease-ui active:scale-[0.985] {draggingTabId
                  ? 'cursor-grabbing'
                  : ''}"
                onpointerdown={(e) => startTabPointerDrag(e, tab.id)}
                onclick={() => {
                  if (suppressNextTabClick) return;
                  explorer.selectTab(tab.id);
                }}
                onauxclick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    explorer.closeTab(tab.id);
                  }
                }}
              >
                <PhIcon
                  name={tabIcon(tab.kind)}
                  active={isActive}
                  size={14}
                  class="shrink-0 {isActive ? 'text-acc' : 'text-ink-muted'}"
                />
                <span class="truncate">{displayLabel}</span>
                {#if dirty}
                  <span
                    class="shrink-0 font-mono text-[11px] font-medium text-warn"
                    title={m.dbe_tabs_unsaved_title()}
                  >
                    *
                  </span>
                {/if}
              </button>
              <button
                type="button"
                data-tab-close
                class="absolute right-1.5 top-1/2 flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-[6px] text-ink-muted transition-[background-color,color,opacity,transform] duration-150 ease-ui hover:bg-sel hover:text-ink-strong active:scale-[0.95] {isActive
                  ? 'opacity-75 hover:opacity-100'
                  : 'opacity-0 group-hover:opacity-75 hover:!opacity-100'}"
                aria-label={m.dbe_tabs_close_tab({ title: displayLabel })}
                onclick={(e) => {
                  e.stopPropagation();
                  explorer.closeTab(tab.id);
                }}
              >
                <PhIcon name="x" size={12} />
              </button>
            </div>
          {/each}
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1 pl-1">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={m.dbe_view_new_console_aria()}
          tooltip={store.formatKeybind("db.newConsole")
            ? m.dbe_view_new_console_tip({ key: store.formatKeybind("db.newConsole") })
            : m.dbe_view_new_console()}
          onclick={() => explorer.openConsoleTab()}
        >
          <PhIcon name="plus" size={15} />
        </Button>
        <DbExplorerTabsPopover
          {explorer}
          activeTabId={activeTab?.id}
          getTabLabel={getTabDisplayLabel}
        />
      </div>
    </div>

    {#if !activeTab}
      <div class="flex min-h-0 flex-1 flex-col">
        <EmptyState
          description={m.dbe_view_empty_desc()}
        >
          <div class="flex flex-wrap items-center justify-center gap-2">
            <Button
              variant="primary"
              onclick={() => (store.paletteMode = "tables")}
            >
              <PhIcon name="magnifying-glass" size={14} />
              <span>
                {m.dbe_view_quick_jump({ key: store.formatKeybind("global.quickJump") || "⌘K" })}
              </span>
            </Button>
            <Button onclick={() => explorer.openConsoleTab()}>
              <PhIcon name="terminal" size={14} />
              <span>{m.dbe_view_new_console()}</span>
            </Button>
            <Button onclick={() => explorer.openCreateCustomFromModal()}>
              <PhIcon name="git-merge" size={14} />
              <span>{m.dbe_view_new_custom_from()}</span>
            </Button>
          </div>
        </EmptyState>
      </div>
    {:else if isDataTab(activeTab)}
      {@const tab = activeTab}
      {@const res = tab.result}
      {@const editable = Boolean(res?.editable)}

      <!-- ROW 2: Pagination controls (merged range + page size), query controls, transaction mode, SQL preview & DDL -->
      <div
        class="toolbar-adaptive flex flex-none flex-wrap items-center justify-between gap-x-1.5 gap-y-1 px-2.5 py-1.5 shadow-inset-line"
      >
        <div class="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
          <!-- Pagination controls -->
          <DbExplorerPaginationControls
            page={tab.page}
            pageSize={tab.pageSize}
            totalRows={res?.totalRows ?? 0}
            totalPages={res?.totalPages ?? 1}
            hasMore={res?.hasMore}
            exactCount={res?.exactCount}
            counting={tab.countingRows}
            hasResult={Boolean(res)}
            loading={tab.loading}
            {pageSizeOptions}
            onPageChange={(nextPage) => {
              tab.page = nextPage;
              void explorer.runTabQuery(tab.id);
            }}
            onPageSizeChange={(nextSize) => {
              tab.pageSize = nextSize;
              void explorer.runTabQuery(tab.id, true);
            }}
            onCountClick={() => void explorer.countTabRows(tab.id)}
          />

          <span class="mx-0.5 h-4 w-px shrink-0 bg-line"></span>

          <!-- Query Controls (icon-only) -->
          <div class="flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={tab.loading}
              aria-label={m.dbe_view_run_query_aria()}
              tooltip={m.dbe_view_run_query_tip()}
              onclick={() => explorer.runTabQuery(tab.id, true)}
            >
              <PhIcon
                name="play"
                size={14}
                class="translate-x-[1px] text-acc"
              />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={!tab.loading}
              aria-label={m.dbe_view_stop_query()}
              tooltip={m.dbe_view_stop_query()}
              onclick={() => explorer.stopTabQuery(tab.id)}
            >
              <PhIcon
                name="stop"
                size={14}
                class={tab.loading ? "text-danger" : ""}
              />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={tab.loading}
              aria-label={m.dbe_view_reload_data_aria()}
              tooltip={m.dbe_view_reload_page_tip()}
              onclick={() => explorer.runTabQuery(tab.id)}
            >
              <PhIcon name="arrows-clockwise" size={14} />
            </Button>
          </div>

          <span class="mx-0.5 h-4 w-px shrink-0 bg-line"></span>

          <!-- Row Controls (icon-only) -->
          <div class="flex shrink-0 items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={!editable}
              aria-label={m.dbe_view_add_row_aria()}
              tooltip={editable
                ? m.dbe_view_insert_row_tip()
                : res?.readOnlyReason || m.dbe_view_read_only()}
              onclick={() => explorer.addBlankRow(tab.id)}
            >
              <PhIcon name="plus" size={14} />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              danger={tab.selectedRowKeys.length > 0 ||
                Boolean(tab.selectedCell)}
              disabled={!editable}
              aria-label={m.dbe_view_delete_rows_aria()}
              tooltip={editable
                ? m.dbe_view_delete_rows_tip()
                : res?.readOnlyReason || m.dbe_view_read_only()}
              onclick={() => explorer.toggleDeleteSelectedRows(tab.id)}
            >
              <PhIcon name="trash" size={14} />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={activePendingCount === 0 && !tab.inTransaction}
              aria-label={m.dbe_view_rollback_aria()}
              tooltip={tab.inTransaction
                ? m.dbe_view_rollback_tx_tip()
                : m.dbe_view_revert_edits_tip()}
              onclick={() => explorer.revertTabChanges(tab.id)}
            >
              <PhIcon name="arrow-u-up-left" size={14} />
            </Button>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={activePendingCount === 0}
              aria-label={m.dbe_view_preview_changes_aria()}
              tooltip={activePendingCount > 0
                ? m.dbe_view_preview_changes_tip({ count: String(activePendingCount) })
                : m.dbe_view_no_pending_preview()}
              onclick={() => explorer.openSqlPreviewModal(tab.id)}
            >
              <PhIcon name="eye" size={14} />
            </Button>

            <Button
              variant={activePendingCount > 0 ? "primary" : "ghost"}
              size="sm"
              iconOnly={activePendingCount === 0}
              disabled={activePendingCount === 0 && !tab.inTransaction}
              aria-label={m.dbe_view_save_changes_aria()}
              tooltip={tab.inTransaction
                ? m.dbe_view_commit_tx_tip({ count: String(activePendingCount + tab.txStatementsCount) })
                : m.dbe_view_save_edits_tip({ count: String(activePendingCount) })}
              onclick={() =>
                tab.inTransaction
                  ? explorer.commitTransaction(tab.id)
                  : explorer.commitTabChanges(tab.id)}
            >
              <PhIcon name="floppy-disk" size={14} />
              {#if activePendingCount > 0}
                <span class="font-mono text-method tabular-nums">
                  {activePendingCount}
                </span>
              {/if}
            </Button>
          </div>

          <span class="mx-0.5 h-4 w-px shrink-0 bg-line"></span>

          <!-- Transaction mode toggle + Begin / Commit / Rollback -->
          <DbExplorerTxControls {explorer} {tab} />
        </div>

        <!-- Right side: context metadata + View DDL + Modify Schema + Record Inspector -->
        <div class="ml-auto flex shrink-0 flex-wrap items-center gap-1">
          {#if tab.kind === "table"}
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={m.dbe_view_modify_schema()}
              tooltip={m.dbe_view_modify_schema()}
              onclick={() =>
                explorer.openSchemaModal(
                  tab.connectionId,
                  tab.database,
                  tab.objectName,
                )}
            >
              <PhIcon name="pencil-simple-line" size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={m.dbe_view_open_in_console()}
              tooltip={m.dbe_view_open_in_console()}
              onclick={() =>
                explorer.openConsoleTab({
                  connectionId: tab.connectionId,
                  database: tab.database,
                  sql: explorer.buildTablePreviewSql(tab.id),
                })}
            >
              <PhIcon name="terminal" size={14} />
            </Button>
          {:else if tab.kind === "custom_from" && tab.customFromId}
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={m.dbe_view_edit_cf_aria()}
              tooltip={m.dbe_view_edit_cf_tip()}
              onclick={() =>
                tab.customFromId &&
                explorer.openEditCustomFromModal(tab.customFromId)}
            >
              <PhIcon name="pencil-simple" size={14} />
            </Button>
          {/if}

          <DbExplorerExportControls
            {store}
            {explorer}
            {tab}
            onRequestExport={(opts) =>
              openTabExportModal(tab.id, {
                initialView: "confirm",
                format: opts?.format,
              })}
            onOpenSettings={(opts) =>
              openTabExportModal(tab.id, {
                initialView: "settings",
                promptZipExport: opts?.promptZipExport,
              })}
          />

          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={m.dbe_view_view_ddl()}
            tooltip={m.dbe_view_view_ddl_tip()}
            onclick={() =>
              explorer.openDdlForObject(
                tab.connectionId,
                tab.database,
                tab.kind === "view"
                  ? "view"
                  : tab.kind === "custom_from"
                    ? "custom_from"
                    : "table",
                tab.objectName,
                tab.customFromId,
              )}
          >
            <PhIcon name="code" size={14} />
          </Button>
        </div>
      </div>

      <!-- ROW 3: WHERE, ORDER BY, Copy Options (flush transparent 3-column bar separated by hairline dividers) -->
      <div
        class="grid flex-none grid-cols-1 divide-y divide-line shadow-inset-line md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto] md:divide-x md:divide-y-0 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
      >
        <SqlClauseInput
          variant="flush"
          prefix="WHERE"
          dialect={explorer.getConnection(tab.connectionId)?.engine ??
            "standard"}
          bind:value={tab.whereClause}
          placeholder="status = 'paid' AND total_amount > 250"
          suggestions={whereSuggestions}
          onApply={() => void explorer.runTabQuery(tab.id, true)}
        />
        <SqlClauseInput
          variant="flush"
          prefix="ORDER BY"
          dialect={explorer.getConnection(tab.connectionId)?.engine ??
            "standard"}
          bind:value={tab.orderByClause}
          placeholder="created_at DESC"
          suggestions={orderBySuggestions}
          onApply={() => void explorer.runTabQuery(tab.id, true)}
        />
        <DbExplorerCopyControls {explorer} {tab} />
      </div>

      <!-- ROW 4: Data Table (+ optional right-docked Field/Record Inspector Drawer) -->
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <DbExplorerDataGrid
          {explorer}
          {tab}
          onApplyFilterClause={(expr) => handleAppendWhere(tab, expr)}
          onSortColumn={(col, dir) => handleSortFromGrid(tab, col, dir)}
        />
        <DbExplorerInspectorDrawer {explorer} />
      </div>
    {:else if activeTab.kind === "console"}
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <DbExplorerSqlConsole
          {store}
          {explorer}
          tab={activeTab}
          onRequestExport={(opts) =>
            openTabExportModal(activeTab.id, {
              initialView: "confirm",
              format: opts.format,
              sqlOverride: opts.sqlOverride,
              scopeLabel: opts.scopeLabel,
            })}
          onOpenExportSettings={(opts) =>
            openTabExportModal(activeTab.id, {
              initialView: "settings",
              promptZipExport: opts?.promptZipExport,
            })}
        />
        <DbExplorerInspectorDrawer {explorer} />
      </div>
    {/if}

    <!-- ROW 5: Collapsible Query History -->
    <CollapsibleDrawer
      bind:open={explorer.historyOpen}
      bind:popoutOpen={explorer.historyPopoutOpen}
      title={m.dbe_view_history_title()}
      icon="clock-counter-clockwise"
      canPopout
      popoutTitle={m.dbe_view_history_popout()}
      heightClass="h-52 min-h-40"
    >
      {#snippet headerMeta()}
        <span class="text-method font-normal tabular-nums text-ink-muted">
          · {explorer.history.length}
        </span>
      {/snippet}

      {#snippet headerActions()}
        {@const lastDurationMs =
          activeTab?.result?.durationMs ?? explorer.history[0]?.durationMs}
        {#if explorer.historyOpen}
          <SearchInput
            bind:value={explorer.historyFilter}
            size="sm"
            class="w-44"
            placeholder={m.dbe_view_filter_history_placeholder()}
            ariaLabel={m.dbe_view_filter_history_aria()}
          />
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={m.dbe_view_clear_history_aria()}
            tooltip={m.dbe_view_clear_history_tip()}
            onclick={() => {
              explorer.history = [];
              explorer.showToast(m.dbe_view_cleared_history_toast(), "info");
            }}
          >
            <PhIcon name="trash" size={13} />
          </Button>
        {/if}
        {#if lastDurationMs !== undefined}
          {#if activeTab?.kind === "console"}
            <button
              type="button"
              class="inline-flex h-5 items-center gap-1 rounded-r1 px-1.5 font-mono text-[11px] tabular-nums transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] {activeTab.explainOpen
                ? 'bg-acc-soft text-acc'
                : 'text-ink-muted hover:bg-hover hover:text-ink'}"
              data-tip={m.dbe_view_explain_last_tip()}
              onclick={(e) => {
                e.stopPropagation();
                if (activeTab.explainOpen) {
                  activeTab.explainOpen = false;
                } else if (activeTab.explainResult) {
                  activeTab.explainOpen = true;
                } else {
                  const sql = (
                    activeTab.consoleLastRawSql || activeTab.sql
                  ).trim();
                  if (sql) void explorer.explainConsoleSql(activeTab.id, sql);
                }
              }}
            >
              <PhIcon name="gauge" size={11} />
              <span>{lastDurationMs} ms</span>
            </button>
          {:else}
            <span
              class="px-1.5 font-mono text-[11px] tabular-nums text-ink-muted"
              data-tip={m.dbe_view_last_duration_tip()}
            >
              {lastDurationMs} ms
            </span>
          {/if}
        {/if}
      {/snippet}

      <div class="min-h-0 flex-1 divide-y divide-line overflow-auto text-xs">
        {#if filteredHistory.length === 0}
          <div class="px-4 py-6 text-center font-sans text-xs text-ink-muted">
            {m.dbe_view_no_history_match()}
          </div>
        {:else}
          {#each filteredHistory as entry (entry.id)}
            <div
              class="row-reveal flex items-start gap-2.5 px-3 py-1.5 hover:bg-hover/60"
            >
              <span class="w-16 shrink-0 tabular-nums text-ink-muted">
                {entry.timestamp}
              </span>
              <span
                class="w-12 shrink-0 font-semibold uppercase {entry.status ===
                'ok'
                  ? 'text-method-get'
                  : entry.status === 'aborted'
                    ? 'text-method-put'
                    : 'text-danger'}"
              >
                {entry.status}
              </span>
              <span class="w-36 shrink-0 truncate text-ink-muted">
                {entry.connectionName}/{entry.database}
              </span>
              <div class="min-w-0 flex-1">
                <div class="truncate text-ink" title={entry.sql}>
                  {entry.sql}
                </div>
                {#if entry.error}
                  <div class="mt-0.5 text-method text-danger">
                    {entry.error}
                  </div>
                {/if}
              </div>
              <span class="shrink-0 tabular-nums text-ink-muted">
                {entry.durationMs} ms · {entry.rowCount}r
                {#if entry.inTransaction}
                  · TX
                {/if}
              </span>
              <div class="row-action flex shrink-0 items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  aria-label={m.dbe_view_open_sql_console_aria()}
                  tooltip={m.dbe_view_open_sql_console_tip()}
                  onclick={() =>
                    explorer.openConsoleTab({
                      connectionId: entry.connectionId,
                      database: entry.database,
                      sql: entry.sql,
                    })}
                >
                  <PhIcon name="terminal" size={12} />
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  iconOnly
                  aria-label={m.dbe_explain_copy_sql()}
                  tooltip={m.dbe_explain_copy_sql()}
                  onclick={async () => {
                    await navigator.clipboard?.writeText(entry.sql);
                    explorer.showToast(m.dbe_view_copied_sql_toast(), "info");
                  }}
                >
                  <PhIcon name="copy" size={12} />
                </Button>
              </div>
            </div>
          {/each}
        {/if}
      </div>
    </CollapsibleDrawer>

    <!-- Subtle Floating Feedback Toast -->
    <div class="pointer-events-none absolute bottom-12 right-4 z-30">
      <Toast
        visible={Boolean(explorer.toast)}
        tone={explorer.toast?.tone === "error"
          ? "error"
          : explorer.toast?.tone === "success"
            ? "success"
            : "info"}
        message={explorer.toast?.text ?? ""}
      />
    </div>
  </Sheet>
</main>

<!-- Modals & Confirmation Dialogs -->
<DbExplorerModals {explorer} />

{#if exportModalState}
  <SqlExportSettingsModal
    {store}
    query={exportModalState.query}
    initialView={exportModalState.initialView}
    promptZipExport={exportModalState.promptZipExport}
    sourceContext={exportModalState.sourceContext}
    scopeLabel={exportModalState.scopeLabel}
    isSavedQuery={exportModalState.isSavedQuery}
    previewColumns={exportModalState.previewColumns}
    sampleRow={exportModalState.sampleRow}
    columnScope={exportModalState.canToggleColumnScope
      ? {
          mode: exportModalState.includeAllColumns ? "all" : "visible",
          visibleCount: exportModalState.visibleColumnCount,
          totalCount: exportModalState.totalColumnCount,
        }
      : null}
    onChangeColumnScope={setExportColumnScope}
    onPersist={syncExportSettingsToTab}
    onClose={() => {
      syncExportSettingsToTab();
      exportModalState = null;
    }}
    onConfirmExport={(fmt) => {
      syncExportSettingsToTab();
      const tabId = exportModalState?.tabId;
      const sqlOverride = exportModalState?.sqlOverride;
      const includeAllColumns = exportModalState?.includeAllColumns ?? false;
      exportModalState = null;
      if (tabId) {
        void store.runExplorerTabExport(tabId, fmt, sqlOverride, {
          includeAllColumns,
        });
      }
    }}
    onExportZip={() => {
      syncExportSettingsToTab();
      const tabId = exportModalState?.tabId;
      const sqlOverride = exportModalState?.sqlOverride;
      const includeAllColumns = exportModalState?.includeAllColumns ?? false;
      exportModalState = null;
      if (tabId) {
        void store.runExplorerTabExport(tabId, "zip", sqlOverride, {
          includeAllColumns,
        });
      }
    }}
  />
{/if}

<style>
  .db-tab-strip {
    scrollbar-width: none;
    -ms-overflow-style: none;
  }

  .db-tab-strip::-webkit-scrollbar {
    display: none;
  }

  .db-tab-strip.fade-left:not(.fade-right) {
    mask-image: linear-gradient(to right, transparent 0, #000 20px, #000 100%);
    -webkit-mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 20px,
      #000 100%
    );
  }

  .db-tab-strip.fade-right:not(.fade-left) {
    mask-image: linear-gradient(
      to right,
      #000 0,
      #000 calc(100% - 20px),
      transparent 100%
    );
    -webkit-mask-image: linear-gradient(
      to right,
      #000 0,
      #000 calc(100% - 20px),
      transparent 100%
    );
  }

  .db-tab-strip.fade-left.fade-right {
    mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 20px,
      #000 calc(100% - 20px),
      transparent 100%
    );
    -webkit-mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 20px,
      #000 calc(100% - 20px),
      transparent 100%
    );
  }
</style>
