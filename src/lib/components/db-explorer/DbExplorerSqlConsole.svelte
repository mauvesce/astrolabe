<script lang="ts">
  import { StateEffect, StateField } from "@codemirror/state";
  import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
  import {
    buildSqlSchemaCatalog,
    createSqlIntelligenceExtension,
    engineToSqlDialect,
    setSqlSchemaEffect,
    sliceAllStatements,
  } from "$lib/codemirror/sql";
  import type { DbExplorerStore } from "$lib/stores/db-explorer.svelte";
  import type { WorkspaceStore } from "$lib/stores/workspace.svelte";
  import type { DbExplorerTab } from "$lib/types/db-explorer";
  import type { ExportFormat, ExportQueryParam } from "$lib/types/workspace";
  import PhIcon from "../PhIcon.svelte";
  import { format } from "sql-formatter";
  import {
    Button,
    CodeMirror,
    Input,
    PopoverMenu,
    Select,
    Toolbar,
    type SelectOption,
  } from "../ui";
  import DbExplorerCopyControls from "./DbExplorerCopyControls.svelte";
  import DbExplorerDataGrid from "./DbExplorerDataGrid.svelte";
  import DbExplorerExplainPanel from "./DbExplorerExplainPanel.svelte";
  import DbExplorerExportControls from "./DbExplorerExportControls.svelte";
  import DbExplorerPaginationControls from "./DbExplorerPaginationControls.svelte";
  import DbExplorerTxControls from "./DbExplorerTxControls.svelte";
  import { sql } from "@codemirror/lang-sql";

  interface Props {
    store: WorkspaceStore;
    explorer: DbExplorerStore;
    tab: DbExplorerTab;
    onRequestExport: (opts: {
      format?: ExportFormat;
      sqlOverride?: string;
      scopeLabel?: string;
    }) => void;
    onOpenExportSettings: (opts?: { promptZipExport?: boolean }) => void;
  }

  let { store, explorer, tab, onRequestExport, onOpenExportSettings }: Props =
    $props();

  let connOptions = $derived.by((): SelectOption[] => {
    const list = [...explorer.workspaceConnections];
    const current = explorer.getConnection(tab.connectionId);
    if (current && !list.some((c) => c.id === current.id)) {
      list.unshift(current);
    }
    return list.map((c) => ({
      value: c.id,
      label: c.name,
      meta: c.engine.toUpperCase(),
    }));
  });

  const setStmtHighlightEffect = StateEffect.define<{
    from: number;
    to: number;
  } | null>();

  const stmtHighlightField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(decos, tr) {
      let next = decos.map(tr.changes);
      for (const effect of tr.effects) {
        if (effect.is(setStmtHighlightEffect)) {
          const range = effect.value;
          if (!range || range.from >= range.to) {
            next = Decoration.none;
          } else {
            const maxLen = tr.state.doc.length;
            const from = Math.max(0, Math.min(range.from, maxLen));
            const to = Math.max(from, Math.min(range.to, maxLen));
            next =
              from < to
                ? Decoration.set([
                    Decoration.mark({ class: "cm-sql-run-preview" }).range(
                      from,
                      to,
                    ),
                  ])
                : Decoration.none;
          }
        }
      }
      return next;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  const stmtHighlightTheme = EditorView.baseTheme({
    ".cm-sql-run-preview": {
      backgroundColor: "var(--acc-soft)",
      borderRadius: "3px",
    },
  });

  interface StatementChooserOption {
    id: string;
    label: string;
    preview: string;
    sql: string;
    scopeLabel?: string;
    isCurrent?: boolean;
    isAll?: boolean;
    range: { from: number; to: number } | null;
  }

  let activeConn = $derived(explorer.getConnection(tab.connectionId));
  let editorView = $state<EditorView | null>(null);
  let hasSelection = $state<boolean>(false);
  let stmtChooser = $state<{
    open: boolean;
    mode: "run" | "export" | "explain";
    exportFormat?: ExportFormat;
    top: number;
    left: number;
    activeIdx: number;
    options: StatementChooserOption[];
  } | null>(null);

  const selectionTrackerExt = EditorView.updateListener.of((update) => {
    if (update.selectionSet || update.docChanged) {
      const sel = update.state.selection.main;
      hasSelection =
        sel.from !== sel.to &&
        update.state.doc.sliceString(sel.from, sel.to).trim().length > 0;
    }
  });

  let sqlDialect = $derived(engineToSqlDialect(activeConn?.engine));
  let sqlExtensions = $derived([
    createSqlIntelligenceExtension({ dialect: sqlDialect, databases: {} }),
    stmtHighlightField,
    stmtHighlightTheme,
    selectionTrackerExt,
  ]);
  let sqlCatalog = $derived(
    buildSqlSchemaCatalog({
      explorer,
      connectionId: tab.connectionId,
      defaultDatabase: tab.database,
    }),
  );
  let cachedSqlEntry = $derived(
    explorer.getSqlCatalogEntry(tab.connectionId, tab.database),
  );
  let cachedSqlTableCount = $derived(
    cachedSqlEntry ? Object.keys(cachedSqlEntry.tables).length : 0,
  );
  let introspecting = $derived(
    explorer.isIntrospectingCatalog(tab.connectionId, tab.database),
  );

  $effect(() => {
    const view = editorView;
    const catalog = sqlCatalog;
    if (!view) return;
    view.dispatch({ effects: setSqlSchemaEffect.of(catalog) });
  });
  let dbOptions = $derived.by((): SelectOption[] => {
    const list = (activeConn?.databases ?? []).map((d) => ({
      value: d.name,
      label: d.name,
      mono: true,
    }));
    if (list.length === 0 && activeConn?.defaultDatabase) {
      list.push({
        value: activeConn.defaultDatabase,
        label: activeConn.defaultDatabase,
        mono: true,
      });
    }
    return list;
  });

  function formatStatementPreview(sql: string): string {
    const singleLine = sql.replace(/\s+/g, " ").trim();
    return singleLine.length > 72 ? `${singleLine.slice(0, 72)}…` : singleLine;
  }

  function setEditorHighlight(range: { from: number; to: number } | null) {
    if (!editorView) return;
    editorView.dispatch({
      effects: setStmtHighlightEffect.of(range),
    });
  }

  function closeStatementChooser(refocusEditor = false) {
    stmtChooser = null;
    setEditorHighlight(null);
    if (refocusEditor) {
      requestAnimationFrame(() => editorView?.focus());
    }
  }

  function runChooserOption(opt: StatementChooserOption) {
    const mode = stmtChooser?.mode ?? "run";
    const exportFormat = stmtChooser?.exportFormat;
    closeStatementChooser(false);
    if (mode === "export") {
      onRequestExport({
        format: exportFormat,
        sqlOverride: opt.sql,
        scopeLabel: opt.scopeLabel ?? opt.label,
      });
      return;
    }
    if (mode === "explain") {
      void explorer.explainConsoleSql(tab.id, opt.sql);
      return;
    }
    void explorer.executeConsoleSql(tab.id, opt.sql);
  }

  function openMultiStatementChooser(
    mode: "run" | "export" | "explain",
    anchorEl?: HTMLElement | null,
    exportFormat?: ExportFormat,
  ): boolean {
    const doc = editorView ? editorView.state.doc.toString() : tab.sql;
    const statements = sliceAllStatements(doc);
    if (statements.length <= 1) {
      return false;
    }

    const cursorPos = editorView ? editorView.state.selection.main.head : 0;
    let currentIdx = statements.findIndex(
      (s) => cursorPos >= s.rawFrom && cursorPos <= s.rawTo,
    );
    if (currentIdx < 0) {
      for (let i = statements.length - 1; i >= 0; i--) {
        if (cursorPos >= statements[i].from) {
          currentIdx = i;
          break;
        }
      }
      if (currentIdx < 0) currentIdx = 0;
    }

    const currentStmt = statements[currentIdx];
    const options: StatementChooserOption[] = [
      {
        id: `stmt-${currentStmt.index}`,
        label: `Statement ${currentStmt.index + 1}`,
        scopeLabel: `Statement ${currentStmt.index + 1} of ${statements.length}`,
        preview: formatStatementPreview(currentStmt.text),
        sql: currentStmt.text,
        isCurrent: true,
        range: { from: currentStmt.from, to: currentStmt.to },
      },
      ...statements
        .filter((_, idx) => idx !== currentIdx)
        .map((s) => ({
          id: `stmt-${s.index}`,
          label: `Statement ${s.index + 1}`,
          scopeLabel: `Statement ${s.index + 1} of ${statements.length}`,
          preview: formatStatementPreview(s.text),
          sql: s.text,
          range: { from: s.from, to: s.to },
        })),
    ];

    if (mode === "run") {
      options.push({
        id: "all",
        label: `All ${statements.length} statements`,
        preview: "Run entire script sequentially",
        sql: doc,
        isAll: true,
        range: {
          from: statements[0].from,
          to: statements[statements.length - 1].to,
        },
      });
    }

    const coords =
      mode === "run" && editorView ? editorView.coordsAtPos(cursorPos) : null;
    const fallbackRect = anchorEl?.getBoundingClientRect();
    const rawTop = coords
      ? coords.bottom + 6
      : fallbackRect
        ? fallbackRect.bottom + 6
        : 120;
    const rawLeft = coords
      ? coords.left
      : fallbackRect
        ? fallbackRect.left
        : 120;
    const estHeight = Math.min(264, options.length * 32 + 44);

    stmtChooser = {
      open: true,
      mode,
      exportFormat,
      top: Math.max(12, Math.min(rawTop, window.innerHeight - estHeight - 12)),
      left: Math.max(12, Math.min(rawLeft, window.innerWidth - 336)),
      activeIdx: 0,
      options,
    };
    setEditorHighlight(options[0].range);
    return true;
  }

  function requestRunSql(anchorEl?: HTMLElement | null) {
    if (tab.loading || !tab.sql.trim()) return;

    // 1. If text is selected, immediately execute ONLY the selected query block
    if (editorView) {
      const sel = editorView.state.selection.main;
      if (sel.from !== sel.to) {
        const selectedSql = editorView.state.doc
          .sliceString(sel.from, sel.to)
          .trim();
        if (selectedSql) {
          closeStatementChooser(false);
          void explorer.executeConsoleSql(tab.id, selectedSql);
          return;
        }
      }
    }

    // 2. Multiple statements -> open chooser
    if (openMultiStatementChooser("run", anchorEl)) {
      return;
    }

    // 3. Single statement -> run immediately
    const doc = editorView ? editorView.state.doc.toString() : tab.sql;
    const statements = sliceAllStatements(doc);
    closeStatementChooser(false);
    void explorer.executeConsoleSql(tab.id, statements[0]?.text ?? tab.sql);
  }

  function requestExplainSql(anchorEl?: HTMLElement | null) {
    if (tab.explainLoading || !tab.sql.trim()) return;

    // 1. If text is selected, explain ONLY the selected query block
    if (editorView) {
      const sel = editorView.state.selection.main;
      if (sel.from !== sel.to) {
        const selectedSql = editorView.state.doc
          .sliceString(sel.from, sel.to)
          .trim();
        if (selectedSql) {
          closeStatementChooser(false);
          void explorer.explainConsoleSql(tab.id, selectedSql);
          return;
        }
      }
    }

    // 2. Multiple statements -> open the same statement chooser
    if (openMultiStatementChooser("explain", anchorEl)) {
      return;
    }

    // 3. Single statement -> explain immediately
    const doc = editorView ? editorView.state.doc.toString() : tab.sql;
    const statements = sliceAllStatements(doc);
    closeStatementChooser(false);
    void explorer.explainConsoleSql(tab.id, statements[0]?.text ?? tab.sql);
  }

  function requestExportSql(opts?: {
    format?: ExportFormat;
    anchorEl?: HTMLElement | null;
  }) {
    if (!tab.sql.trim() && !tab.lastExecutedSql?.trim()) return;

    // 1. If text is selected, export ONLY the selected query block
    if (editorView) {
      const sel = editorView.state.selection.main;
      if (sel.from !== sel.to) {
        const selectedSql = editorView.state.doc
          .sliceString(sel.from, sel.to)
          .trim();
        if (selectedSql) {
          closeStatementChooser(false);
          onRequestExport({
            format: opts?.format,
            sqlOverride: selectedSql,
            scopeLabel: "Selected SQL",
          });
          return;
        }
      }
    }

    // 2. Multiple statements -> trigger the same statement chooser
    if (openMultiStatementChooser("export", opts?.anchorEl, opts?.format)) {
      return;
    }

    // 3. Single statement -> open export confirmation directly
    const doc = editorView ? editorView.state.doc.toString() : tab.sql;
    const statements = sliceAllStatements(doc);
    closeStatementChooser(false);
    onRequestExport({
      format: opts?.format,
      sqlOverride:
        statements[0]?.text ?? (tab.sql.trim() || tab.lastExecutedSql?.trim()),
      scopeLabel: "Full query",
    });
  }

  function handleChooserKeydown(e: KeyboardEvent) {
    if (!stmtChooser?.open) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      const next = (stmtChooser.activeIdx + 1) % stmtChooser.options.length;
      stmtChooser.activeIdx = next;
      setEditorHighlight(stmtChooser.options[next]?.range ?? null);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      const next =
        (stmtChooser.activeIdx - 1 + stmtChooser.options.length) %
        stmtChooser.options.length;
      stmtChooser.activeIdx = next;
      setEditorHighlight(stmtChooser.options[next]?.range ?? null);
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const picked = stmtChooser.options[stmtChooser.activeIdx];
      if (picked) runChooserOption(picked);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeStatementChooser(true);
    }
  }

  $effect(() => {
    if (!stmtChooser?.open) {
      if (stmtChooser) {
        stmtChooser = null;
        setEditorHighlight(null);
      }
      return;
    }
    window.addEventListener("keydown", handleChooserKeydown, true);
    return () => {
      window.removeEventListener("keydown", handleChooserKeydown, true);
    };
  });

  function formatSqlBasic() {
    tab.sql = format(tab.sql, {
      language: sqlDialect,
      keywordCase: "upper",
      paramTypes: {
        named: [":"],
      },
    });
  }

  const MIN_EDITOR_HEIGHT = 128;
  let consoleRootEl = $state<HTMLDivElement | null>(null);
  let editorPaneEl = $state<HTMLDivElement | null>(null);
  let editorHeight = $state<number | null>(null);
  let resizingEditor = $state<boolean>(false);
  let activeResizePointerId: number | null = null;
  let resizeStartY = 0;
  let resizeStartHeight = 0;

  function getMaxEditorHeight(): number {
    const rootH = consoleRootEl?.clientHeight ?? 0;
    if (rootH <= 0) return 600;
    return Math.max(MIN_EDITOR_HEIGHT, Math.floor(rootH * 0.75));
  }

  function clampEditorHeight(h: number): number {
    return Math.max(MIN_EDITOR_HEIGHT, Math.min(Math.round(h), getMaxEditorHeight()));
  }

  function startEditorResize(e: PointerEvent) {
    if (e.button !== 0 || resizingEditor || !editorPaneEl) return;
    e.preventDefault();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    activeResizePointerId = e.pointerId;
    resizeStartY = e.clientY;
    resizeStartHeight = editorPaneEl.getBoundingClientRect().height;
    resizingEditor = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";
  }

  function moveEditorResize(e: PointerEvent) {
    if (!resizingEditor || e.pointerId !== activeResizePointerId) return;
    editorHeight = clampEditorHeight(resizeStartHeight + (e.clientY - resizeStartY));
  }

  function endEditorResize(e: PointerEvent) {
    if (!resizingEditor || e.pointerId !== activeResizePointerId) return;
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    activeResizePointerId = null;
    resizingEditor = false;
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  }

  function handleResizeKeydown(e: KeyboardEvent) {
    if (!editorPaneEl) return;
    const current = editorHeight ?? editorPaneEl.getBoundingClientRect().height;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      editorHeight = clampEditorHeight(current + 24);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      editorHeight = clampEditorHeight(current - 24);
    } else if (e.key === "Home") {
      e.preventDefault();
      editorHeight = MIN_EDITOR_HEIGHT;
    } else if (e.key === "End") {
      e.preventDefault();
      editorHeight = getMaxEditorHeight();
    }
  }

  $effect(() => {
    const root = consoleRootEl;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (editorHeight !== null) {
        const clamped = clampEditorHeight(editorHeight);
        if (clamped !== editorHeight) editorHeight = clamped;
      }
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      if (resizingEditor) {
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
      }
    };
  });

  // ---------- Console :param Arguments ----------

  let paramsDrawerOpen = $state<boolean>(false);
  let addArgOpen = $state<boolean>(false);
  let newArgName = $state<string>("");
  let openTypeMenuParam = $state<string | null>(null);
  let typeMenuOpen = $state<boolean>(false);
  let typeMenuPos = $state<{ top: number; left: number }>({ top: 0, left: 0 });

  $effect(() => {
    if (!typeMenuOpen && openTypeMenuParam !== null) {
      openTypeMenuParam = null;
    }
  });

  const paramTypeOptions: Array<{
    value: ExportQueryParam["type"];
    label: string;
    icon: string;
  }> = [
    { value: "text", label: "Text", icon: "text-t" },
    { value: "number", label: "Number", icon: "hash" },
    { value: "date", label: "Date", icon: "calendar-blank" },
  ];

  function paramTypeMeta(type: ExportQueryParam["type"]) {
    return (
      paramTypeOptions.find((o) => o.value === type) ?? paramTypeOptions[0]
    );
  }

  let consoleParams = $derived(tab.consoleParams ?? []);
  let showParamsPanel = $derived(consoleParams.length > 0 || paramsDrawerOpen);

  function ensureTabParams(): ExportQueryParam[] {
    if (!tab.consoleParams) tab.consoleParams = [];
    if (!tab.consoleParamValues) tab.consoleParamValues = {};
    return tab.consoleParams;
  }

  function persistSavedIfLinked() {
    if (!tab.consoleSavedQueryId) return;
    store.debouncePersist(() => explorer.persistSavedQueryFromTab(tab.id));
  }

  function detectParamsFromSql(): boolean {
    const params = ensureTabParams();
    const matches = tab.sql.matchAll(
      /(?<![:'"a-zA-Z0-9_]):([a-zA-Z_][a-zA-Z0-9_]*)/g,
    );
    let added = false;
    for (const m of matches) {
      const name = m[1];
      if (!params.some((p) => p.name === name)) {
        const inferredType: ExportQueryParam["type"] = name.includes("date")
          ? "date"
          : name.includes("id") ||
              name.includes("count") ||
              name.includes("limit")
            ? "number"
            : "text";
        params.push({
          name,
          label: name.replace(/_/g, " "),
          type: inferredType,
          defaultValue: "",
        });
        added = true;
      }
    }
    if (added) {
      paramsDrawerOpen = true;
      persistSavedIfLinked();
    }
    return added;
  }

  function toggleParamsPanel() {
    if (consoleParams.length === 0 && !paramsDrawerOpen) {
      const found = detectParamsFromSql();
      paramsDrawerOpen = true;
      if (!found) {
        addArgOpen = true;
      }
      return;
    }
    paramsDrawerOpen = !paramsDrawerOpen;
  }

  function addArgument() {
    const params = ensureTabParams();
    const clean = newArgName.trim().replace(/\W+/g, "_");
    if (!clean || params.some((p) => p.name === clean)) return;
    params.push({
      name: clean,
      label: clean.replace(/_/g, " "),
      type: clean.includes("date") ? "date" : "text",
      defaultValue: "",
    });
    newArgName = "";
    addArgOpen = false;
    paramsDrawerOpen = true;
    persistSavedIfLinked();
  }

  function removeArgument(index: number) {
    if (!tab.consoleParams) return;
    const removed = tab.consoleParams[index];
    tab.consoleParams.splice(index, 1);
    if (removed && tab.consoleParamValues) {
      delete tab.consoleParamValues[removed.name];
    }
    openTypeMenuParam = null;
    if (tab.consoleParams.length === 0) {
      paramsDrawerOpen = false;
    }
    persistSavedIfLinked();
  }

  function toggleParamTypeMenu(paramName: string, btn: HTMLElement) {
    if (openTypeMenuParam === paramName && typeMenuOpen) {
      typeMenuOpen = false;
      openTypeMenuParam = null;
      return;
    }
    const rect = btn.getBoundingClientRect();
    const menuHeight = 112;
    const openUpward = rect.bottom + menuHeight > window.innerHeight - 8;
    typeMenuPos = {
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 144)),
      top: openUpward
        ? Math.max(8, rect.top - menuHeight - 4)
        : rect.bottom + 4,
    };
    openTypeMenuParam = paramName;
    typeMenuOpen = true;
  }
</script>

<div bind:this={consoleRootEl} class="flex min-h-0 flex-1 flex-col overflow-hidden">
  <!-- Icon-first Console Toolbar -->
  <Toolbar borderBottom density="sm">
    <div class="flex flex-wrap items-center gap-1">
      <Button
        variant="primary"
        size="sm"
        iconOnly={!hasSelection}
        disabled={tab.loading || !tab.sql.trim()}
        aria-label={hasSelection
          ? "Execute selected SQL (Cmd+Enter)"
          : "Execute SQL (Cmd+Enter)"}
        tooltip={hasSelection
          ? "Execute selected SQL (⌘↵)"
          : "Execute SQL (⌘↵)"}
        onclick={(e) => requestRunSql(e.currentTarget as HTMLElement)}
      >
        <PhIcon name="play" size={14} class="translate-x-[1px]" />
        {#if hasSelection}
          <span>Run selection</span>
        {/if}
      </Button>

      <Button
        variant="ghost"
        size="sm"
        iconOnly
        disabled={!tab.loading}
        aria-label="Stop query"
        tooltip="Stop execution"
        onclick={() => explorer.stopTabQuery(tab.id)}
      >
        <PhIcon name="stop" size={14} />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        iconOnly
        active={Boolean(tab.explainOpen)}
        disabled={tab.explainLoading || !tab.sql.trim()}
        aria-label={hasSelection ? "Explain selected SQL" : "Explain query"}
        tooltip={hasSelection ? "Explain selected SQL" : "Explain query"}
        onclick={(e) => requestExplainSql(e.currentTarget as HTMLElement)}
      >
        <PhIcon
          name={tab.explainLoading ? "arrows-clockwise" : "gauge"}
          size={14}
          class={tab.explainLoading ? "animate-spin text-acc" : ""}
        />
      </Button>

      <span class="mx-1 h-4 w-px bg-line"></span>

      <!-- Unified Transaction Controls matching Table Explorer -->
      <DbExplorerTxControls {explorer} {tab} />

      <span class="mx-1 h-4 w-px bg-line"></span>

      <Button
        variant="ghost"
        size="sm"
        iconOnly
        aria-label="Format SQL"
        tooltip="Format SQL"
        onclick={formatSqlBasic}
      >
        <PhIcon name="magic-wand" size={14} />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        iconOnly
        aria-label="Save query"
        tooltip="Save query to sidebar"
        onclick={() => explorer.openSaveQueryModal(tab.id)}
      >
        <PhIcon name="floppy-disk" size={14} />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        iconOnly
        aria-label="Clear editor"
        tooltip="Clear SQL"
        onclick={() => (tab.sql = "")}
      >
        <PhIcon name="eraser" size={14} />
      </Button>

      <Button
        variant="ghost"
        size="sm"
        active={showParamsPanel}
        aria-label="Query parameters"
        tooltip="Manage :param placeholders"
        onclick={toggleParamsPanel}
      >
        <PhIcon name="sliders-horizontal" size={14} />
        <span class="text-xs tabular-nums">
          {consoleParams.length > 0
            ? `:args (${consoleParams.length})`
            : ":args"}
        </span>
      </Button>

      <span class="mx-1 h-4 w-px bg-line"></span>

      <DbExplorerExportControls
        {store}
        {explorer}
        {tab}
        onRequestExport={(opts) => requestExportSql(opts)}
        onOpenSettings={onOpenExportSettings}
      />
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      <Select
        size="sm"
        searchable
        class="w-40"
        aria-label="Console connection"
        options={connOptions}
        value={tab.connectionId}
        onChange={(val) => {
          tab.connectionId = val;
          const nextConn = explorer.getConnection(val);
          tab.database =
            nextConn?.databases[0]?.name ?? nextConn?.defaultDatabase ?? "";
          if (
            nextConn &&
            !nextConn.databasesLoaded &&
            !nextConn.loadingDatabases
          ) {
            void explorer.loadDatabases(val).then((dbs) => {
              if (tab.connectionId === val && !tab.database && dbs[0]) {
                tab.database = dbs[0].name;
              }
            });
          }
        }}
      />
      <Select
        size="sm"
        searchable
        class="w-36"
        aria-label="Console database"
        options={dbOptions}
        value={tab.database}
        onChange={(val) => (tab.database = val)}
      />
      <Button
        size="sm"
        variant="ghost"
        disabled={!tab.connectionId || !tab.database || introspecting}
        tooltip={cachedSqlEntry
          ? `Schema cached (${cachedSqlTableCount} tables · ${new Date(cachedSqlEntry.cachedAt).toLocaleString()}). Click to re-introspect for SQL autocomplete.`
          : "Introspect full database schema and cache for SQL autocomplete"}
        onclick={() =>
          void explorer.introspectDatabaseCatalog(
            tab.connectionId,
            tab.database,
            true,
          )}
      >
        <PhIcon
          name="arrows-clockwise"
          size={13}
          class={introspecting
            ? "animate-spin text-acc"
            : cachedSqlEntry
              ? "text-method-get"
              : "text-ink-muted"}
        />
        <span class="text-xs tabular-nums">
          {#if introspecting}
            Introspecting…
          {:else if cachedSqlEntry}
            {cachedSqlTableCount} tbls
          {:else}
            Introspect
          {/if}
        </span>
      </Button>
    </div>
  </Toolbar>

  <!-- Main split: left (Editor + Results), right (collapsible Explain rail) -->
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
    <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <!-- Flush SQL Editor (+ optional right-docked :param Arguments rail) -->
      <div
        bind:this={editorPaneEl}
        class="flex min-h-32 flex-none flex-col overflow-hidden md:flex-row {editorHeight === null
          ? 'h-48 lg:h-56'
          : ''}"
        style:height={editorHeight !== null ? `${editorHeight}px` : undefined}
      >
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <CodeMirror
        bind:value={tab.sql}
        bind:view={editorView}
        language="text"
        extensions={sqlExtensions}
        surface="transparent"
        lineWrapping
        placeholder="Write SQL query… Press Cmd/Ctrl + Enter to run"
        ariaLabel="SQL console editor"
        class="min-h-0 flex-1"
        onModEnter={() => {
          requestRunSql();
        }}
      />
    </div>

    {#if showParamsPanel}
      <aside
        class="flex max-h-48 min-h-0 w-full shrink-0 flex-col border-t border-line md:h-full md:max-h-none md:w-80 md:border-l md:border-t-0 lg:w-96"
        aria-label="Query parameters"
      >
        <div
          class="flex shrink-0 items-center justify-between gap-1 px-3 py-1.5 shadow-inset-line"
        >
          <span class="text-xs font-semibold text-ink-muted tabular-nums">
            Parameters ({consoleParams.length})
          </span>
          <div class="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="xs"
              class="!px-1.5 text-ink-muted"
              tooltip="Scan SQL for :parameter placeholders"
              onclick={() => detectParamsFromSql()}
            >
              <PhIcon name="magic-wand" size={12} />
              <span>Detect</span>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              class="text-ink-muted"
              aria-label="Add parameter"
              tooltip="Add parameter"
              onclick={() => (addArgOpen = !addArgOpen)}
            >
              <PhIcon name={addArgOpen ? "x" : "plus"} size={12} />
            </Button>
            {#if consoleParams.length === 0}
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                class="text-ink-muted"
                aria-label="Close parameters panel"
                onclick={() => (paramsDrawerOpen = false)}
              >
                <PhIcon name="x" size={12} />
              </Button>
            {/if}
          </div>
        </div>

        {#if addArgOpen}
          <div
            class="flex shrink-0 items-center gap-1 px-3 py-1.5 shadow-inset-line"
          >
            <Input
              size="sm"
              class="min-w-0 flex-1"
              placeholder="param_name"
              aria-label="New parameter name"
              bind:value={newArgName}
              onkeydown={(e: KeyboardEvent) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addArgument();
                } else if (e.key === "Escape") {
                  addArgOpen = false;
                }
              }}
            />
            <Button size="sm" onclick={addArgument}>Add</Button>
          </div>
        {/if}

        <div
          class="min-h-0 flex-1 divide-y divide-line overflow-y-auto px-2.5"
          onscroll={() => (openTypeMenuParam = null)}
        >
          {#if consoleParams.length === 0}
            <div class="py-4 text-center text-xs text-ink-muted">
              Use <code class="font-mono text-ink">:name</code> in SQL and click
              <strong>Detect</strong>, or add one above.
            </div>
          {:else}
            {#each consoleParams as param, pi (param.name)}
              {@const tMeta = paramTypeMeta(param.type)}
              <div class="flex items-center gap-1.5 py-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  data-console-arg-type-trigger
                  class="shrink-0 text-ink-muted"
                  aria-haspopup="listbox"
                  aria-expanded={openTypeMenuParam === param.name}
                  aria-label="Parameter type for {param.name}: {tMeta.label}"
                  tooltip="Type: {tMeta.label}"
                  onclick={(e) =>
                    toggleParamTypeMenu(
                      param.name,
                      e.currentTarget as HTMLElement,
                    )}
                >
                  <PhIcon name={tMeta.icon} size={14} />
                </Button>

                <span
                  class="w-24 shrink-0 truncate font-mono text-xs text-ink"
                  data-tip=":{param.name}"
                >
                  :{param.name}
                </span>

                <Input
                  type={param.type === "date"
                    ? "date"
                    : param.type === "number"
                      ? "number"
                      : "text"}
                  size="sm"
                  class="min-w-0 flex-1 tabular-nums"
                  placeholder={param.defaultValue || "Value…"}
                  aria-label="Value for {param.name}"
                  value={tab.consoleParamValues?.[param.name] ??
                    param.defaultValue ??
                    ""}
                  oninput={(e: Event) => {
                    const val = (e.currentTarget as HTMLInputElement).value;
                    if (!tab.consoleParamValues) tab.consoleParamValues = {};
                    tab.consoleParamValues[param.name] = val;
                    param.defaultValue = val;
                    persistSavedIfLinked();
                  }}
                />

                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  class="shrink-0 text-ink-muted hover:text-danger"
                  aria-label="Remove parameter {param.name}"
                  tooltip="Remove parameter"
                  onclick={() => removeArgument(pi)}
                >
                  <PhIcon name="x" size={12} />
                </Button>
              </div>
            {/each}
          {/if}
        </div>
      </aside>
    {/if}
  </div>

  <!-- Vertical Resize Handle: 1px hairline in flow, 13px invisible hit target -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    role="separator"
    aria-orientation="horizontal"
    aria-label="Resize SQL editor"
    tabindex="0"
    data-tip={resizingEditor ? undefined : "Drag to resize · Double-click to reset"}
    class="group relative z-10 h-px flex-none cursor-row-resize select-none bg-line focus-visible:outline-none after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-['']"
    onpointerdown={startEditorResize}
    onpointermove={moveEditorResize}
    onpointerup={endEditorResize}
    onpointercancel={endEditorResize}
    ondblclick={() => (editorHeight = null)}
    onkeydown={handleResizeKeydown}
  >
    <!-- Accent rail that reveals smoothly on hover/focus/drag without shifting layout -->
    <span
      class="pointer-events-none absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-acc transition-opacity duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] {resizingEditor
        ? 'opacity-100'
        : 'opacity-0 group-hover:opacity-65 group-focus-visible:opacity-80'}"
    ></span>
    <!-- Whisper-quiet centered grip pill that expands via scaleX on interaction -->
    <span
      class="pointer-events-none absolute left-1/2 top-1/2 h-[3px] w-7 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] {resizingEditor
        ? 'scale-x-150 bg-acc'
        : 'bg-ink-muted/30 group-hover:scale-x-125 group-hover:bg-acc group-focus-visible:scale-x-125 group-focus-visible:bg-acc'}"
    ></span>
  </div>

  <PopoverMenu
    bind:open={typeMenuOpen}
    position={typeMenuPos}
    widthClass="min-w-32"
    role="listbox"
    ariaLabel="Parameter type"
    triggerAttr="data-console-arg-type-trigger"
  >
    {#if openTypeMenuParam}
      {@const targetParam = consoleParams.find(
        (p) => p.name === openTypeMenuParam,
      )}
      {#if targetParam}
        {#each paramTypeOptions as opt (opt.value)}
          {@const isSelected = targetParam.type === opt.value}
          <button
            type="button"
            role="option"
            aria-selected={isSelected}
            class="flex h-8 w-full items-center gap-2 rounded-r1 px-2.5 text-left text-xs transition-colors duration-100 ease-ui {isSelected
              ? 'bg-sel font-medium text-ink'
              : 'text-ink-muted hover:bg-hover hover:text-ink'}"
            onclick={() => {
              targetParam.type = opt.value;
              openTypeMenuParam = null;
              persistSavedIfLinked();
            }}
          >
            <PhIcon name={opt.icon} size={14} class="shrink-0" />
            <span class="flex-1">{opt.label}</span>
            {#if isSelected}
              <PhIcon name="check" size={13} class="shrink-0 text-acc" />
            {/if}
          </button>
        {/each}
      {/if}
    {/if}
  </PopoverMenu>

  <!-- Multi-Statement Execution / Export Chooser -->
  {#if stmtChooser && stmtChooser.open}
    <PopoverMenu
      bind:open={stmtChooser.open}
      position={{ top: stmtChooser.top, left: stmtChooser.left }}
      widthClass="w-80"
      role="listbox"
      ariaLabel={stmtChooser.mode === "export"
        ? "Choose SQL statement to export"
        : stmtChooser.mode === "explain"
          ? "Choose SQL statement to explain"
          : "Choose SQL statement to run"}
    >
      {#if stmtChooser.mode === "export"}
        <div class="px-2.5 pb-1 pt-0.5 text-[11px] font-medium text-ink-muted">
          Choose query to export
        </div>
      {:else if stmtChooser.mode === "explain"}
        <div class="px-2.5 pb-1 pt-0.5 text-[11px] font-medium text-ink-muted">
          Choose query to explain
        </div>
      {/if}
      <div class="max-h-56 overflow-y-auto">
        {#each stmtChooser.options as opt, idx (opt.id)}
          {#if opt.isAll}
            <div class="my-1 h-px bg-line"></div>
          {/if}
          <button
            type="button"
            role="option"
            aria-selected={idx === stmtChooser.activeIdx}
            class="flex w-full items-center justify-between gap-3 rounded-r1 px-2.5 py-1.5 text-left text-xs transition-colors duration-100 ease-ui {idx ===
            stmtChooser.activeIdx
              ? 'bg-sel text-ink'
              : 'text-ink hover:bg-hover'}"
            onmouseenter={() => {
              if (!stmtChooser) return;
              stmtChooser.activeIdx = idx;
              setEditorHighlight(opt.range);
            }}
            onclick={() => runChooserOption(opt)}
          >
            {#if opt.isAll}
              <span class="font-medium text-ink">{opt.label}</span>
            {:else}
              <span class="min-w-0 flex-1 truncate font-mono text-ink">
                {opt.preview}
              </span>
              {#if opt.isCurrent}
                <span class="shrink-0 font-mono text-[11px] text-ink-muted">
                  ↵
                </span>
              {/if}
            {/if}
          </button>
        {/each}
      </div>
    </PopoverMenu>
  {/if}

      <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- Results Toolbar matching DbExplorerView -->
        <div
          class="flex flex-none flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 shadow-inset-line"
        >
          <div class="flex flex-wrap items-center gap-1">
            <DbExplorerPaginationControls
              page={tab.page}
              pageSize={tab.pageSize}
              totalRows={tab.result?.totalRows ?? 0}
              totalPages={tab.result?.totalPages ?? 1}
              hasMore={tab.consoleAutoPaginated
                ? Boolean(tab.consoleHasMore)
                : undefined}
              hasResult={Boolean(tab.result)}
              loading={tab.loading}
              disabled={Boolean(tab.result) && !tab.consoleAutoPaginated}
              onPageChange={(nextPage) => {
                tab.page = nextPage;
                void explorer.reloadConsolePage(tab.id, false);
              }}
              onPageSizeChange={(nextSize) => {
                tab.pageSize = nextSize;
                void explorer.reloadConsolePage(tab.id, true);
              }}
            />

            <span class="mx-1 h-4 w-px bg-line"></span>

            <Button
              variant="ghost"
              size="sm"
              iconOnly
              disabled={tab.loading || !(tab.consoleLastRawSql || tab.sql.trim())}
              aria-label="Reload data"
              tooltip="Reload current page"
              onclick={() => void explorer.reloadConsolePage(tab.id, false)}
            >
              <PhIcon name="arrows-clockwise" size={14} />
            </Button>
          </div>

          <div class="flex items-center gap-1">
            {#if tab.result}
              <button
                type="button"
                class="inline-flex h-6 items-center gap-1 rounded-r1 px-2 font-mono text-[11px] tabular-nums transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] {tab.explainOpen
                  ? 'bg-acc-soft text-acc'
                  : 'bg-field text-ink-muted hover:bg-hover hover:text-ink'}"
                data-tip="Explain query plan"
                onclick={(e) => {
                  if (tab.explainOpen && tab.explainResult && tab.explainResult.sql === (tab.consoleLastRawSql || tab.sql).trim()) {
                    tab.explainOpen = false;
                  } else {
                    requestExplainSql(e.currentTarget as HTMLElement);
                  }
                }}
              >
                <PhIcon name="gauge" size={12} />
                <span>{tab.result.durationMs} ms</span>
              </button>
            {/if}
            {#if tab.result && tab.result.rows.length > 0}
              <DbExplorerCopyControls {explorer} {tab} class="!h-7 !px-0" />
            {/if}
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              active={explorer.inspector.open &&
                explorer.inspector.tabId === tab.id}
              disabled={!tab.result || tab.result.rows.length === 0}
              aria-label="Toggle record inspector drawer"
              tooltip="Inspect selected cell / row"
              onclick={() => {
                if (
                  explorer.inspector.open &&
                  explorer.inspector.tabId === tab.id
                ) {
                  explorer.inspector.open = false;
                } else if (tab.result && tab.result.rows.length > 0) {
                  const rk =
                    tab.selectedCell?.rowKey || tab.result.rows[0].__rowKey;
                  const col =
                    tab.selectedCell?.column || tab.result.columns[0]?.name;
                  explorer.openInspector({
                    tabId: tab.id,
                    rowKey: rk,
                    column: col,
                    mode: tab.selectedCell ? "field" : "record",
                  });
                }
              }}
            >
              <PhIcon name="sidebar-simple" size={14} class="rotate-180" />
            </Button>
          </div>
        </div>

        <DbExplorerDataGrid {explorer} {tab} readOnlyOverride={true} />
      </div>
    </div>

    {#if tab.explainOpen}
      <DbExplorerExplainPanel
        result={tab.explainResult}
        loading={tab.explainLoading}
        error={tab.explainError}
        onRerun={() => requestExplainSql()}
        onClose={() => (tab.explainOpen = false)}
        onInsertSql={(proposedSql) => {
          const base = tab.sql.trimEnd();
          tab.sql = base ? `${base}\n\n${proposedSql}` : proposedSql;
        }}
      />
    {/if}
  </div>
</div>
