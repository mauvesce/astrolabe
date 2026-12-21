<script lang="ts">
  import * as m from "$lib/paraglide/messages";
  import type {
    SshConnection,
    SyncCompareResponse,
    SyncCustomMasterPayload,
    SyncTarget,
    SyncWorkspace,
  } from "$lib/types/workspace";
  import {
    applyHunkResolution,
    collapseSideBySideHunks,
    collapseUnifiedHunks,
    computeCodeDiff,
    detectLanguage,
    type InlineSegment,
  } from "$lib/utils/code-diff";
  import PhIcon from "./PhIcon.svelte";
  import SyncDiffViewer from "./SyncDiffViewer.svelte";
  import {
    Button,
    Checkbox,
    CodeMirror,
    EmptyState,
    Modal,
    PopoverMenu,
    SegmentedControl,
    Toolbar,
    type SegmentedItem,
  } from "./ui";

  interface Props {
    workspace: SyncWorkspace;
    compare: SyncCompareResponse | null;
    loading?: boolean;
    pushing?: boolean;
    enabledTargetsCount?: number;
    sshConnections: SshConnection[];
    compareTargetId: string;
    customMaster?: SyncCustomMasterPayload | null;
    isPopout?: boolean;
    onSelectCompareTarget: (targetId: string) => void;
    onSelectMaster: (targetId: string) => void;
    onSyncTargetPath: (relativePath: string) => void;
    onReload?: () => void;
    onEnableCustomMaster?: (
      relativePath: string,
      initialContent: string,
    ) => void;
    onChangeCustomMaster?: (content: string) => void;
    onToggleIncludeMaster?: (includeMaster: boolean) => void;
    onExitCustomMaster?: () => void;
    onClosePopout?: () => void;
  }

  let {
    workspace,
    compare,
    loading = false,
    pushing = false,
    enabledTargetsCount = 0,
    sshConnections,
    compareTargetId,
    customMaster = null,
    isPopout = false,
    onSelectCompareTarget,
    onSelectMaster,
    onSyncTargetPath,
    onReload,
    onEnableCustomMaster,
    onChangeCustomMaster,
    onToggleIncludeMaster,
    onExitCustomMaster,
    onClosePopout,
  }: Props = $props();

  let viewStyle = $state<"unified" | "split">("unified");
  let manualEditOpen = $state<boolean>(false);
  let writeCompareSource = $state<"target" | "master">("target");
  let copiedRef = $state<boolean>(false);
  let splitCollapse = $state<"none" | "left" | "right">("none");
  let onlyChanges = $state<boolean>(false);
  let wrapLines = $state<boolean>(false);
  let popoutOpen = $state<boolean>(false);
  let targetMenuOpen = $state<boolean>(false);
  let copiedPath = $state<boolean>(false);
  let activeHunk = $state<number>(0);
  let diffScroller = $state<HTMLDivElement | null>(null);
  let leftSplitScroller = $state<HTMLDivElement | null>(null);
  let rightSplitScroller = $state<HTMLDivElement | null>(null);
  let syncingSplitFrom: "left" | "right" | null = null;
  let scrollSyncRaf = 0;
  let customUndoStack = $state<string[]>([]);

  let viewModeItems = $derived<SegmentedItem[]>([
    { id: "unified", label: m.sync_diff_unified() },
    { id: "split", label: m.sync_diff_split() },
  ]);

  let masterTarget = $derived(
    workspace.targets.find(
      (t) => t.id === (compare?.masterTargetId || workspace.masterTargetId),
    ) ?? workspace.targets[0],
  );

  let otherTargets = $derived(
    workspace.targets.filter((t) => t.id !== masterTarget?.id),
  );

  let compareTarget = $derived(
    otherTargets.find(
      (t) => t.id === (compare?.compareTargetId || compareTargetId),
    ) ?? otherTargets[0],
  );

  let isCustomActive = $derived(
    Boolean(
      customMaster &&
        compare?.entryType === "file" &&
        customMaster.relativePath === compare.relativePath,
    ),
  );

  let effectiveMasterContent = $derived(
    isCustomActive && customMaster
      ? customMaster.content
      : (compare?.masterFileContent ?? ""),
  );

  let isCustomModified = $derived(
    isCustomActive &&
      customMaster !== null &&
      customMaster.content !== (compare?.masterFileContent ?? ""),
  );

  let isTextEditable = $derived(
    compare?.entryType === "file" &&
      !(compare.masterFileContent ?? "").startsWith("[Binary file") &&
      !(compare.masterFileContent ?? "").startsWith("[File exceeds"),
  );

  function targetDisplayName(t: SyncTarget): string {
    if (t.label.trim()) return t.label.trim();
    if (t.type === "local") return t.workingDir || m.sync_local_folder();
    const conn = sshConnections.find((c) => c.id === t.connectionId);
    return conn ? conn.name : t.workingDir;
  }

  function summaryForTarget(targetId: string) {
    return compare?.targetSummaries.find((s) => s.targetId === targetId);
  }

  let activeTargetSummary = $derived(
    compare?.entryType === "file" && compareTarget
      ? summaryForTarget(compareTarget.id)
      : undefined,
  );

  let lang = $derived(
    compare?.relativePath ? detectLanguage(compare.relativePath) : "plaintext",
  );

  let computedDiff = $derived.by(() => {
    if (!compare || compare.entryType !== "file") return null;
    const masterText = effectiveMasterContent;
    const targetText = compare.targetExists
      ? (compare.targetFileContent ?? "")
      : "";
    return computeCodeDiff(targetText, masterText, compare.relativePath);
  });

  let writeReferenceText = $derived.by(() => {
    if (!compare || compare.entryType !== "file") return "";
    if (writeCompareSource === "master") {
      return compare.masterFileContent ?? "";
    }
    return compare.targetExists ? (compare.targetFileContent ?? "") : "";
  });

  let writeReferenceLabel = $derived.by(() => {
    if (writeCompareSource === "master") {
      return m.sync_diff_master_tag({
        name: masterTarget ? targetDisplayName(masterTarget) : m.sync_diff_master(),
      });
    }
    return compareTarget ? targetDisplayName(compareTarget) : m.sync_diff_target();
  });

  let writeDiff = $derived.by(() => {
    if (!compare || compare.entryType !== "file" || !manualEditOpen || !isCustomActive) {
      return null;
    }
    return computeCodeDiff(writeReferenceText, effectiveMasterContent, compare.relativePath);
  });

  let displayWriteUnified = $derived.by(() => {
    if (!writeDiff) return [];
    return onlyChanges ? collapseUnifiedHunks(writeDiff.unified) : writeDiff.unified;
  });

  let activeDiffStats = $derived(
    manualEditOpen && viewStyle === "split" ? writeDiff : computedDiff,
  );

  let displayUnified = $derived.by(() => {
    if (!computedDiff) return [];
    return onlyChanges
      ? collapseUnifiedHunks(computedDiff.unified)
      : computedDiff.unified;
  });

  let displaySideBySide = $derived.by(() => {
    if (!computedDiff) return [];
    return onlyChanges
      ? collapseSideBySideHunks(computedDiff.sideBySide)
      : computedDiff.sideBySide;
  });

  let customLineCount = $derived(effectiveMasterContent.split("\n").length);

  let rootRelativePath = $derived(
    compare?.relativePath
      ? `/${compare.relativePath.replace(/^\/+/, "")}`
      : "/",
  );

  $effect(() => {
    void compare?.relativePath;
    void compare?.compareTargetId;
    activeHunk = 0;
  });

  $effect(() => {
    void compare?.relativePath;
    customUndoStack = [];
    manualEditOpen = false;
  });

  function activateCustomMaster() {
    if (!compare || compare.entryType !== "file") return;
    if (!isCustomActive) {
      customUndoStack = [];
      onEnableCustomMaster?.(
        compare.relativePath,
        compare.masterFileContent ?? "",
      );
    }
  }

  async function copyRootPath(pathText: string) {
    try {
      await navigator.clipboard?.writeText(pathText);
      copiedPath = true;
      setTimeout(() => {
        copiedPath = false;
      }, 1400);
    } catch {
      // clipboard unavailable
    }
  }

  function pickHunk(hunkIndex: number, choice: "target" | "both") {
    const srcDiff = manualEditOpen && viewStyle === "split" ? writeDiff : computedDiff;
    if (!srcDiff || !isCustomActive || !customMaster) return;
    const hunk = srcDiff.hunks[hunkIndex];
    if (!hunk) return;
    customUndoStack = [...customUndoStack.slice(-29), customMaster.content];
    const updated = applyHunkResolution(customMaster.content, hunk, choice);
    onChangeCustomMaster?.(updated);
  }

  async function copyWriteReference() {
    try {
      await navigator.clipboard?.writeText(writeReferenceText);
      copiedRef = true;
      setTimeout(() => (copiedRef = false), 1400);
    } catch {
      // clipboard unavailable
    }
  }

  function undoCustomEdit() {
    if (customUndoStack.length === 0) return;
    const previous = customUndoStack[customUndoStack.length - 1];
    customUndoStack = customUndoStack.slice(0, -1);
    onChangeCustomMaster?.(previous);
  }

  function resetCustomToMaster() {
    if (!compare || !customMaster) return;
    if (customMaster.content !== (compare.masterFileContent ?? "")) {
      customUndoStack = [...customUndoStack.slice(-29), customMaster.content];
      onChangeCustomMaster?.(compare.masterFileContent ?? "");
    }
  }

  function syncSplitScroll(source: "left" | "right") {
    if (syncingSplitFrom && syncingSplitFrom !== source) return;
    const srcEl = source === "left" ? leftSplitScroller : rightSplitScroller;
    const dstEl = source === "left" ? rightSplitScroller : leftSplitScroller;
    if (!srcEl || !dstEl) return;

    syncingSplitFrom = source;
    if (dstEl.scrollTop !== srcEl.scrollTop) {
      dstEl.scrollTop = srcEl.scrollTop;
    }
    if (dstEl.scrollLeft !== srcEl.scrollLeft) {
      dstEl.scrollLeft = srcEl.scrollLeft;
    }

    if (scrollSyncRaf) cancelAnimationFrame(scrollSyncRaf);
    scrollSyncRaf = requestAnimationFrame(() => {
      syncingSplitFrom = null;
      scrollSyncRaf = 0;
    });
  }

  function jumpToHunk(delta: number) {
    const srcDiff = activeDiffStats;
    if (!srcDiff || srcDiff.hunkCount === 0) return;
    const scroller =
      viewStyle === "split" && !wrapLines && !manualEditOpen
        ? splitCollapse === "left"
          ? rightSplitScroller
          : leftSplitScroller
        : diffScroller;
    if (!scroller) return;
    const total = srcDiff.hunkCount;
    const next = (activeHunk + delta + total) % total;
    activeHunk = next;
    const targetEl = scroller.querySelector(`[data-hunk="${next}"]`);
    if (targetEl instanceof HTMLElement) {
      targetEl.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }

  function renderTokenText(tokens: Array<{ text: string }>): string {
    return tokens.map((t) => t.text).join("");
  }

  function hasInlineSegments(
    inline?: InlineSegment[],
  ): inline is InlineSegment[] {
    return Boolean(inline && inline.some((s) => s.emphasized));
  }
</script>

<section
  class="flex min-w-0 flex-col overflow-hidden bg-surface-float {isPopout
    ? 'min-h-0 flex-1'
    : 'min-h-sheet-sm rounded-lg border border-line'}"
>
  <!-- Top Bar: Comparison Target, Diff Navigation, Edit, View Modes, Wrap, Reload, and Fullscreen -->
  <Toolbar borderBottom>
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {#if (otherTargets.length > 0 && compareTarget) || (manualEditOpen && isCustomActive && masterTarget)}
        <div class="relative">
          <Button
            size="sm"
            data-target-trigger
            class="max-w-full gap-1.5"
            aria-haspopup="listbox"
            aria-expanded={targetMenuOpen}
            tooltip={manualEditOpen
              ? m.sync_diff_choose_ref_tip()
              : m.sync_diff_select_target_tip()}
            onclick={() => (targetMenuOpen = !targetMenuOpen)}
          >
            {#if manualEditOpen && writeCompareSource === "master"}
              <PhIcon name="crown" weight="fill" size={12} class="shrink-0 text-acc" />
              <span class="max-w-36 truncate font-medium">
                {m.sync_diff_master_tag({
                  name: masterTarget ? targetDisplayName(masterTarget) : m.sync_diff_master(),
                })}
              </span>
            {:else if compareTarget}
              <span
                class="max-w-36 truncate font-medium {!compareTarget.enabled
                  ? 'opacity-70'
                  : ''}"
              >
                {targetDisplayName(compareTarget)}
              </span>
              {#if activeTargetSummary?.status === "different"}
                <PhIcon
                  name="git-diff"
                  size={13}
                  class="shrink-0 text-method-put"
                />
              {:else if activeTargetSummary?.status === "missing"}
                <PhIcon
                  name="warning-circle"
                  size={13}
                  class="shrink-0 text-danger"
                />
              {/if}
              {#if !compareTarget.enabled}
                <PhIcon name="pause" size={11} class="shrink-0 text-ink-muted" />
              {/if}
            {/if}
            <PhIcon
              name="caret-down"
              size={12}
              class="shrink-0 text-ink-muted transition-transform duration-150 ease-ui {targetMenuOpen ? 'rotate-180' : ''}"
            />
          </Button>

          <PopoverMenu
            bind:open={targetMenuOpen}
            align="left"
            widthClass="min-w-api-select max-w-xs"
            role="listbox"
            ariaLabel={m.sync_diff_ref_aria()}
            triggerAttr="data-target-trigger"
          >
            {#if manualEditOpen && isCustomActive && masterTarget}
              <button
                type="button"
                role="option"
                aria-selected={writeCompareSource === "master"}
                class="flex h-8 w-full items-center gap-2 rounded-r1 px-2.5 text-left text-xs transition-colors duration-100 ease-ui {writeCompareSource === 'master'
                  ? 'bg-sel font-medium text-ink'
                  : 'text-ink-muted hover:bg-hover hover:text-ink'}"
                onclick={() => {
                  writeCompareSource = "master";
                  targetMenuOpen = false;
                }}
              >
                <PhIcon name="crown" weight="fill" size={13} class="shrink-0 text-acc" />
                <span class="min-w-0 flex-1 truncate">
                  {m.sync_diff_master_tag({ name: targetDisplayName(masterTarget) })}
                </span>
                {#if writeCompareSource === "master"}
                  <PhIcon name="check" size={13} class="shrink-0 text-acc" />
                {/if}
              </button>
              {#if otherTargets.length > 0}
                <div class="my-1 shadow-inset-line">&nbsp;</div>
              {/if}
            {/if}

            {#each otherTargets as target (target.id)}
              {@const sum =
                compare?.entryType === "file"
                  ? summaryForTarget(target.id)
                  : undefined}
              {@const isSelected =
                (!manualEditOpen || writeCompareSource === "target") &&
                compareTarget?.id === target.id}
              <button
                type="button"
                role="option"
                aria-selected={isSelected}
                class="flex h-8 w-full items-center gap-2 rounded-r1 px-2.5 text-left text-xs transition-colors duration-100 ease-ui {isSelected
                  ? 'bg-sel font-medium text-ink'
                  : 'text-ink-muted hover:bg-hover hover:text-ink'}"
                onclick={() => {
                  writeCompareSource = "target";
                  targetMenuOpen = false;
                  onSelectCompareTarget(target.id);
                }}
              >
                <span
                  class="min-w-0 flex-1 truncate {!target.enabled
                    ? 'opacity-70'
                    : ''}"
                >
                  {targetDisplayName(target)}
                </span>
                {#if sum?.status === "different"}
                  <PhIcon
                    name="git-diff"
                    size={13}
                    class="shrink-0 text-method-put"
                  />
                {:else if sum?.status === "missing"}
                  <PhIcon
                    name="warning-circle"
                    size={13}
                    class="shrink-0 text-danger"
                  />
                {/if}
                {#if !target.enabled}
                  <PhIcon
                    name="pause"
                    size={11}
                    class="shrink-0 text-ink-muted"
                  />
                {/if}
                {#if isSelected}
                  <PhIcon name="check" size={13} class="shrink-0 text-acc" />
                {/if}
              </button>
            {/each}
          </PopoverMenu>
        </div>

        {#if compareTarget && (!manualEditOpen || writeCompareSource === "target")}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={m.sync_diff_set_master_aria({ name: targetDisplayName(compareTarget) })}
            tooltip={m.sync_diff_set_master_aria({ name: targetDisplayName(compareTarget) })}
            onclick={() => onSelectMaster(compareTarget.id)}
          >
            <PhIcon name="crown" size={14} />
          </Button>
        {/if}
      {/if}

      {#if isCustomActive}
        <span
          class="shrink-0 rounded bg-acc-soft px-1.5 py-0.5 font-mono text-xs font-medium text-acc"
        >
          {m.sync_diff_edit_badge()}{isCustomModified ? " *" : ""}
        </span>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-1">
      {#if compare?.entryType === "file"}
        {#if !manualEditOpen || viewStyle === "split"}
          {#if activeDiffStats && activeDiffStats.hunkCount > 0}
            <div class="flex items-center gap-0.5">
              <span class="px-1 font-mono text-xs text-ink-muted tabular-nums">
                {activeHunk + 1}/{activeDiffStats.hunkCount}
              </span>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={m.sync_diff_prev_change_aria()}
                tooltip={m.sync_diff_prev_hunk_tip()}
                onclick={() => jumpToHunk(-1)}
              >
                <PhIcon name="caret-up" size={13} />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                aria-label={m.sync_diff_next_change_aria()}
                tooltip={m.sync_diff_next_hunk_tip()}
                onclick={() => jumpToHunk(1)}
              >
                <PhIcon name="caret-down" size={13} />
              </Button>
            </div>
          {/if}

          <Button
            variant="ghost"
            size="sm"
            iconOnly
            active={onlyChanges}
            class={onlyChanges ? "text-acc" : ""}
            aria-label={m.sync_diff_changes_only_aria()}
            aria-pressed={onlyChanges}
            tooltip={onlyChanges
              ? m.sync_diff_showing_hunks_tip()
              : m.sync_diff_changes_only_tip()}
            onclick={() => (onlyChanges = !onlyChanges)}
          >
            <PhIcon name="git-diff" size={14} />
          </Button>

          <span class="mx-0.5 h-4 w-px bg-line" aria-hidden="true"></span>
        {/if}

        {#if isTextEditable}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            class={isCustomActive ? "bg-acc-soft text-acc" : ""}
            aria-label={m.sync_diff_edit_aria()}
            aria-pressed={isCustomActive}
            tooltip={isCustomActive
              ? m.sync_diff_exit_edit_tip()
              : m.sync_diff_enter_edit_tip()}
            onclick={() => {
              if (isCustomActive) {
                manualEditOpen = false;
                writeCompareSource = "target";
                onExitCustomMaster?.();
              } else {
                activateCustomMaster();
              }
            }}
          >
            <PhIcon name="pencil-simple" size={14} />
          </Button>
        {/if}

        <SegmentedControl
          items={viewModeItems}
          value={viewStyle}
          size="md"
          ariaLabel={m.sync_diff_view_mode_aria()}
          onChange={(id) => {
            viewStyle = id as "unified" | "split";
          }}
        />

        <Button
          variant="ghost"
          size="sm"
          iconOnly
          active={wrapLines}
          class={wrapLines ? "text-acc" : ""}
          aria-label={m.sync_diff_wrap_aria()}
          aria-pressed={wrapLines}
          tooltip={wrapLines ? m.sync_diff_disable_wrap_tip() : m.sync_diff_wrap_lines_tip()}
          onclick={() => (wrapLines = !wrapLines)}
        >
          <PhIcon name="arrow-u-down-left" size={14} />
        </Button>
      {/if}

      {#if onReload}
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={m.sync_diff_reload_aria()}
          tooltip={m.sync_diff_reload_tip()}
          disabled={loading}
          onclick={onReload}
        >
          <PhIcon
            name="arrows-clockwise"
            size={14}
            class={loading ? "animate-spin" : ""}
          />
        </Button>
      {/if}

      {#if !isPopout}
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={m.sync_diff_popout_aria()}
          tooltip={m.sync_diff_popout_tip()}
          disabled={!compare}
          onclick={() => (popoutOpen = true)}
        >
          <PhIcon name="arrows-out" size={15} />
        </Button>
      {:else}
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={m.sync_diff_close_popout_aria()}
          tooltip={m.sync_diff_close_popout_aria()}
          onclick={() => onClosePopout?.()}
        >
          <PhIcon name="arrows-in" size={15} />
        </Button>
      {/if}
    </div>
  </Toolbar>

  {#if isCustomActive && customMaster && compare?.entryType === "file"}
    <Toolbar surface="field" density="sm" borderBottom class="text-xs">
      <div class="flex flex-wrap items-center gap-2">
        <span class="font-medium text-ink">
          {#if manualEditOpen}
            {m.sync_diff_editing_meta({ lines: String(customLineCount), lang })}
          {:else}
            {m.sync_diff_pick_or_write()}
          {/if}
        </span>

        <div class="flex items-center gap-1">
          {#if !manualEditOpen}
            <Button
              size="xs"
              class="gap-1"
              onclick={() => (manualEditOpen = true)}
            >
              <PhIcon name="pencil-line" size={12} />
              <span>{m.sync_diff_write_code()}</span>
            </Button>
          {:else}
            <Button
              size="xs"
              class="gap-1"
              onclick={() => (manualEditOpen = false)}
            >
              <PhIcon name="git-diff" size={12} />
              <span>{m.sync_diff_pick_diffs()}</span>
            </Button>
          {/if}

          {#if customUndoStack.length > 0}
            <Button
              variant="ghost"
              size="xs"
              class="gap-1"
              tooltip={m.sync_diff_undo_tip()}
              onclick={undoCustomEdit}
            >
              <PhIcon name="arrow-counter-clockwise" size={12} />
              <span>{m.sync_diff_undo()}</span>
            </Button>
          {/if}

          {#if isCustomModified}
            <Button
              variant="ghost"
              size="xs"
              class="text-ink-muted"
              tooltip={m.sync_diff_reset_tip()}
              onclick={resetCustomToMaster}
            >
              {m.common_reset()}
            </Button>
          {/if}
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Checkbox
          checked={Boolean(customMaster.includeMaster)}
          label={m.sync_diff_also_update_master()}
          class="text-xs text-ink-muted hover:text-ink"
          onchange={(e: Event) =>
            onToggleIncludeMaster?.(
              (e.currentTarget as HTMLInputElement).checked,
            )}
        />

        <Button
          variant="primary"
          size="xs"
          class="gap-1 !px-2.5"
          disabled={pushing ||
            (enabledTargetsCount === 0 && !customMaster.includeMaster)}
          tooltip={m.sync_diff_sync_edits_tip()}
          onclick={() => onSyncTargetPath(compare.relativePath)}
        >
          <PhIcon name="paper-plane-tilt" size={12} />
          <span>{m.sync_diff_sync_edits()}</span>
        </Button>

        <Button
          variant="ghost"
          size="xs"
          iconOnly
          class="text-ink-muted"
          aria-label={m.sync_diff_discard_edits()}
          tooltip={m.sync_diff_discard_edits()}
          onclick={() => {
            manualEditOpen = false;
            onExitCustomMaster?.();
          }}
        >
          <PhIcon name="x" size={12} />
        </Button>
      </div>
    </Toolbar>
  {/if}

  <!-- Comparison Body -->
  <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    {#if loading && !compare}
      <div class="flex flex-1 flex-col gap-3 p-4">
        <div class="text-xs font-medium text-ink-muted">{m.sync_diff_loading()}</div>
        <div class="space-y-2 opacity-60">
          <div class="h-4 w-3/4 animate-pulse rounded bg-sel"></div>
          <div class="h-4 w-1/2 animate-pulse rounded bg-sel"></div>
          <div class="h-4 w-5/6 animate-pulse rounded bg-sel"></div>
        </div>
      </div>
    {:else if otherTargets.length === 0}
      <EmptyState
        description={m.sync_diff_need_more_targets()}
        class="flex-1"
      />
    {:else if !compare || compare.entryType !== "file"}
      <EmptyState
        title={m.sync_diff_no_file_title()}
        description={m.sync_diff_no_file_desc()}
        compact
        class="flex-1"
      />
    {:else if manualEditOpen && isCustomActive && customMaster}
      {#if viewStyle === "split" && writeDiff}
        <!-- Split Write Mode: Editable CodeMirror + Live Reference Diff -->
        <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-2">
          <!-- Left: Editable CodeMirror -->
          <div class="flex min-h-0 min-w-0 flex-col overflow-hidden lg:shadow-inset-right">
            <div class="flex flex-none items-center justify-between gap-2 bg-sheet px-3 py-1.5 text-xs text-ink-muted shadow-inset-line">
              <span class="truncate font-medium text-ink">
                {m.sync_diff_edited_meta({ lines: String(customLineCount), lang })}
              </span>
              <span class="shrink-0 font-mono text-method text-acc">{m.sync_diff_write_mode()}</span>
            </div>
            <CodeMirror
              filename={compare.relativePath}
              language={lang}
              surface="transparent"
              lineWrapping={wrapLines}
              class="min-h-0 flex-1"
              ariaLabel={m.sync_diff_edited_content_aria()}
              value={customMaster.content}
              onChange={(val) => onChangeCustomMaster?.(val)}
            />
          </div>

          <!-- Right: Live Diff vs Selected Reference (Current Master or Target) -->
          <div class="flex min-h-0 min-w-0 flex-col overflow-hidden shadow-inset-top lg:shadow-none">
            <div class="flex flex-none items-center justify-between gap-2 bg-sheet px-3 py-1.5 text-xs text-ink-muted shadow-inset-line">
              <span class="min-w-0 truncate">
                {m.sync_diff_diff_vs_prefix()}<strong class="font-medium text-ink">{writeReferenceLabel}</strong>
              </span>
              <div class="flex shrink-0 items-center gap-2">
                <span class="font-mono tabular-nums text-method-get">+{writeDiff.stats.added}</span>
                <span class="font-mono tabular-nums text-danger">-{writeDiff.stats.removed}</span>
                <Button
                  variant="ghost"
                  size="xs"
                  tooltip={m.sync_diff_copy_ref_tip({ name: writeReferenceLabel })}
                  onclick={() => void copyWriteReference()}
                >
                  <PhIcon
                    name="copy"
                    activeName="check"
                    active={copiedRef}
                    size={12}
                    class={copiedRef ? "text-method-get" : ""}
                  />
                  <span>{copiedRef ? m.common_copied() : m.common_copy()}</span>
                </Button>
              </div>
            </div>

            <div
              bind:this={diffScroller}
              class="code-hljs min-h-0 flex-1 overflow-auto py-1 font-mono text-code-ui leading-relaxed"
            >
              {#if writeDiff.stats.added === 0 && writeDiff.stats.removed === 0}
                <EmptyState
                  compact
                  description={m.sync_diff_matches_ref({ name: writeReferenceLabel })}
                />
              {:else}
                <div class={wrapLines ? "w-full" : "min-w-full w-max"}>
                  {#each displayWriteUnified as row, idx (idx)}
                    {#if row.type === "hunk"}
                      <div class="bg-field px-3 py-0.5 font-sans text-xs text-ink-muted">
                        ⋯ {row.hiddenCount === 1
                          ? m.sync_diff_unchanged_one()
                          : m.sync_diff_unchanged_other({ count: String(row.hiddenCount) })}
                      </div>
                    {:else}
                      {#if row.hunkStart !== undefined}
                        <div
                          data-hunk={row.hunkStart}
                          class="flex items-center justify-between gap-2 bg-field px-3 py-1 font-sans text-xs text-ink-muted shadow-inset-top"
                        >
                          <span class="font-mono tabular-nums">{m.sync_diff_change_num({ num: String(row.hunkStart + 1) })}</span>
                          <div class="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              tooltip={m.sync_diff_apply_ref_tip({ name: writeReferenceLabel })}
                              onclick={() => pickHunk(row.hunkStart!, "target")}
                            >
                              {m.sync_diff_use_name({
                                name: writeCompareSource === "master" ? m.sync_diff_master() : m.sync_diff_target(),
                              })}
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              tooltip={m.sync_diff_keep_both_tip()}
                              onclick={() => pickHunk(row.hunkStart!, "both")}
                            >
                              {m.sync_diff_keep_both()}
                            </Button>
                          </div>
                        </div>
                      {/if}
                      <div
                        class="flex px-3 {row.type === 'added'
                          ? 'diff-row-add'
                          : row.type === 'removed'
                            ? 'diff-row-rem'
                            : ''}"
                      >
                        <span class="w-8 shrink-0 select-none pr-2 text-right text-xs tabular-nums text-ink-muted">
                          {row.oldLineNo ?? ""}
                        </span>
                        <span class="w-8 shrink-0 select-none pr-2 text-right text-xs tabular-nums text-ink-muted">
                          {row.newLineNo ?? ""}
                        </span>
                        <span
                          class="w-4 shrink-0 select-none text-center text-xs {row.type === 'added'
                            ? 'text-method-get'
                            : row.type === 'removed'
                              ? 'text-danger'
                              : 'text-ink-muted/50'}"
                        >
                          {row.type === "added" ? "+" : row.type === "removed" ? "-" : " "}
                        </span>
                        <span class="flex-1 {wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}">
                          {#each row.tokens as tok, ti (ti)}<span class={tok.cls}>{tok.text}</span>{/each}
                          {#if row.tokens.length === 0}&nbsp;{/if}
                        </span>
                      </div>
                    {/if}
                  {/each}
                </div>
              {/if}
            </div>
          </div>
        </div>
      {:else}
        <!-- Full-Width CodeMirror Editor -->
        <div class="flex min-h-0 flex-1 overflow-hidden">
          <CodeMirror
            filename={compare.relativePath}
            language={lang}
            surface="transparent"
            lineWrapping={wrapLines}
            class="min-h-0 flex-1"
            ariaLabel={m.sync_diff_edited_content_aria()}
            value={customMaster.content}
            onChange={(val) => onChangeCustomMaster?.(val)}
          />
        </div>
      {/if}
    {:else if viewStyle === "split" && computedDiff}
      {@const leftLabel = isCustomActive
        ? m.sync_diff_edited()
        : masterTarget
          ? targetDisplayName(masterTarget)
          : m.sync_diff_master()}
      {@const rightLabel = compareTarget
        ? targetDisplayName(compareTarget)
        : m.sync_diff_target()}
      <!-- Split Diff: Non-scrollable outer shell with collapsible, synchronized scrollable halves -->
      <div
        class="code-hljs flex min-h-0 flex-1 flex-col overflow-hidden font-mono text-code-ui leading-relaxed"
      >
        {#if splitCollapse === "none"}
          <div
            class="grid shrink-0 grid-cols-2 bg-sheet font-sans text-xs font-medium text-ink-muted shadow-inset-line"
          >
            <div
              class="flex items-center justify-between gap-2 px-3 py-1 shadow-inset-right"
            >
              <span class="truncate">{leftLabel}</span>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                class="shrink-0"
                aria-label={m.sync_diff_collapse_panel({ name: leftLabel })}
                tooltip={m.sync_diff_collapse_panel({ name: leftLabel })}
                onclick={() => (splitCollapse = "left")}
              >
                <PhIcon name="caret-line-left" size={13} />
              </Button>
            </div>
            <div class="flex items-center justify-between gap-2 px-3 py-1">
              <span class="truncate">{rightLabel}</span>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                class="shrink-0"
                aria-label={m.sync_diff_collapse_panel({ name: rightLabel })}
                tooltip={m.sync_diff_collapse_panel({ name: rightLabel })}
                onclick={() => (splitCollapse = "right")}
              >
                <PhIcon name="caret-line-right" size={13} />
              </Button>
            </div>
          </div>
        {:else if splitCollapse === "left"}
          <div
            class="flex shrink-0 items-center justify-between gap-2 bg-sheet px-3 py-1 font-sans text-xs font-medium text-ink-muted shadow-inset-line"
          >
            <Button
              variant="ghost"
              size="xs"
              class="gap-1 !px-1.5 text-ink-muted hover:text-ink"
              aria-label={m.sync_diff_expand_panel({ name: leftLabel })}
              tooltip={m.sync_diff_expand_panel({ name: leftLabel })}
              onclick={() => (splitCollapse = "none")}
            >
              <PhIcon name="caret-line-right" size={13} />
              <span class="max-w-36 truncate">{leftLabel}</span>
            </Button>
            <span class="truncate font-medium text-ink">{rightLabel}</span>
            <span class="w-6 shrink-0"></span>
          </div>
        {:else}
          <div
            class="flex shrink-0 items-center justify-between gap-2 bg-sheet px-3 py-1 font-sans text-xs font-medium text-ink-muted shadow-inset-line"
          >
            <span class="truncate font-medium text-ink">{leftLabel}</span>
            <Button
              variant="ghost"
              size="xs"
              class="gap-1 !px-1.5 text-ink-muted hover:text-ink"
              aria-label={m.sync_diff_expand_panel({ name: rightLabel })}
              tooltip={m.sync_diff_expand_panel({ name: rightLabel })}
              onclick={() => (splitCollapse = "none")}
            >
              <span class="max-w-36 truncate">{rightLabel}</span>
              <PhIcon name="caret-line-left" size={13} />
            </Button>
          </div>
        {/if}

        {#if displaySideBySide.length === 0}
          <EmptyState compact description={m.sync_diff_no_line_diffs()} class="flex-1 font-sans" />
        {:else if wrapLines}
          <div
            bind:this={diffScroller}
            class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-2"
          >
            {#each displaySideBySide as row, ri (ri)}
              {#if row.kind === "hunk"}
                <div
                  class="flex items-center justify-between gap-3 bg-hover px-4 py-1 font-sans text-xs text-ink-muted shadow-inset-line shadow-inset-top"
                >
                  <span class="tabular-nums">
                    ··· {row.hiddenCount === 1
                      ? m.sync_diff_unchanged_one()
                      : m.sync_diff_unchanged_other({ count: String(row.hiddenCount) })} ···
                  </span>
                  <button
                    type="button"
                    class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
                    onclick={() => (onlyChanges = false)}
                  >
                    {m.sync_diff_show_all_lines()}
                  </button>
                </div>
              {:else}
                {#if isCustomActive && row.hunkStart !== undefined && compareTarget}
                  {@const hunkObj = computedDiff.hunks[row.hunkStart]}
                  <div
                    class="flex items-center gap-2 bg-field px-3 py-1 font-sans text-xs shadow-inset-line shadow-inset-top"
                  >
                    <div class="flex items-center gap-1">
                      <Button size="xs" onclick={() => pickHunk(row.hunkStart!, "target")}>
                        {m.sync_diff_use_name({ name: targetDisplayName(compareTarget) })}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onclick={() => pickHunk(row.hunkStart!, "both")}
                      >
                        {m.sync_diff_keep_both()}
                      </Button>
                    </div>
                    <span class="font-mono text-ink-muted tabular-nums">
                      {m.sync_diff_change_num({ num: String(row.hunkStart + 1) })}
                      {#if hunkObj}
                        (+{hunkObj.masterLines.length} / −{hunkObj.targetLines
                          .length})
                      {/if}
                    </span>
                  </div>
                {/if}
                <div
                  class="grid {splitCollapse === 'none'
                    ? 'grid-cols-2'
                    : 'grid-cols-1'}"
                  data-hunk={row.hunkStart !== undefined
                    ? row.hunkStart
                    : undefined}
                >
                  {#if splitCollapse !== "left"}
                    <div
                      class="flex min-w-0 px-2 {splitCollapse === 'none'
                        ? 'border-r border-line'
                        : ''} {row.kind === 'added' || row.kind === 'modified'
                        ? 'diff-row-add'
                        : ''}"
                    >
                      <span
                        class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                      >
                        {row.leftLineNo ?? ""}
                      </span>
                      <span
                        class="min-w-0 flex-1 whitespace-pre-wrap break-words"
                      >
                        {#if row.leftLineNo === null}
                          &nbsp;
                        {:else if hasInlineSegments(row.leftInline)}
                          {#each row.leftInline as seg, si (si)}<span
                              class={seg.emphasized ? "diff-emph-add" : ""}
                            >
                              {seg.text}
                            </span>{/each}
                          {#if row.leftInline.every((s) => s.text === "")}&nbsp;{/if}
                        {:else}
                          {#each row.leftTokens as tok, ti (ti)}<span
                              class={tok.cls}
                            >
                              {tok.text}
                            </span>{/each}
                          {#if renderTokenText(row.leftTokens) === ""}&nbsp;{/if}
                        {/if}
                      </span>
                    </div>
                  {/if}

                  {#if splitCollapse !== "right"}
                    <div
                      class="flex min-w-0 px-2 {row.kind === 'removed' ||
                      row.kind === 'modified'
                        ? 'diff-row-rem'
                        : ''}"
                    >
                      <span
                        class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                      >
                        {row.rightLineNo ?? ""}
                      </span>
                      <span
                        class="min-w-0 flex-1 whitespace-pre-wrap break-words"
                      >
                        {#if row.rightLineNo === null}
                          &nbsp;
                        {:else if hasInlineSegments(row.rightInline)}
                          {#each row.rightInline as seg, si (si)}<span
                              class={seg.emphasized ? "diff-emph-rem" : ""}
                            >
                              {seg.text}
                            </span>{/each}
                          {#if row.rightInline.every((s) => s.text === "")}&nbsp;{/if}
                        {:else}
                          {#each row.rightTokens as tok, ti (ti)}<span
                              class={tok.cls}
                            >
                              {tok.text}
                            </span>{/each}
                          {#if renderTokenText(row.rightTokens) === ""}&nbsp;{/if}
                        {/if}
                      </span>
                    </div>
                  {/if}
                </div>
              {/if}
            {/each}
          </div>
        {:else}
          <div
            class="grid min-h-0 flex-1 overflow-hidden {splitCollapse === 'none'
              ? 'grid-cols-2'
              : 'grid-cols-1'}"
          >
            {#if splitCollapse !== "left"}
              <div
                bind:this={leftSplitScroller}
                onscroll={splitCollapse === "none"
                  ? () => syncSplitScroll("left")
                  : undefined}
                class="min-h-0 min-w-0 overflow-auto {splitCollapse === 'none'
                  ? 'shadow-inset-right'
                  : ''}"
              >
                <div class="min-w-full w-max pb-2">
                  {#each displaySideBySide as row, ri (ri)}
                    {#if row.kind === "hunk"}
                      <div
                        class="flex h-7 items-center justify-between gap-3 bg-hover px-3 font-sans text-xs text-ink-muted shadow-inset-line shadow-inset-top"
                      >
                        <span class="truncate tabular-nums">
                          ··· {row.hiddenCount === 1
                            ? m.sync_diff_unchanged_one()
                            : m.sync_diff_unchanged_other({ count: String(row.hiddenCount) })} ···
                        </span>
                        {#if splitCollapse === "right"}
                          <button
                            type="button"
                            class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
                            onclick={() => (onlyChanges = false)}
                          >
                            {m.sync_diff_show_all_lines()}
                          </button>
                        {/if}
                      </div>
                    {:else}
                      {#if isCustomActive && row.hunkStart !== undefined && compareTarget}
                        {@const hunkObj = computedDiff.hunks[row.hunkStart]}
                        <div
                          class="flex h-8 items-center gap-2 bg-field px-3 font-sans text-xs shadow-inset-line shadow-inset-top"
                        >
                          {#if splitCollapse === "right"}
                            <div class="flex items-center gap-1">
                              <Button
                                size="xs"
                                class="shrink-0"
                                onclick={() =>
                                  pickHunk(row.hunkStart!, "target")}
                              >
                                {m.sync_diff_use_name({ name: targetDisplayName(compareTarget) })}
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                class="shrink-0"
                                onclick={() => pickHunk(row.hunkStart!, "both")}
                              >
                                {m.sync_diff_keep_both()}
                              </Button>
                            </div>
                          {/if}
                          <span
                            class="truncate font-mono text-ink-muted tabular-nums"
                          >
                            {m.sync_diff_change_num({ num: String(row.hunkStart + 1) })}
                            {#if hunkObj}
                              (+{hunkObj.masterLines.length} / −{hunkObj
                                .targetLines.length})
                            {/if}
                          </span>
                        </div>
                      {/if}
                      <div
                        data-hunk={row.hunkStart !== undefined
                          ? row.hunkStart
                          : undefined}
                        class="flex px-2 {row.kind === 'added' ||
                        row.kind === 'modified'
                          ? 'diff-row-add'
                          : ''}"
                      >
                        <span
                          class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                        >
                          {row.leftLineNo ?? ""}
                        </span>
                        <span class="flex-1 whitespace-pre">
                          {#if row.leftLineNo === null}
                            &nbsp;
                          {:else if hasInlineSegments(row.leftInline)}
                            {#each row.leftInline as seg, si (si)}<span
                                class={seg.emphasized ? "diff-emph-add" : ""}
                              >
                                {seg.text}
                              </span>{/each}
                            {#if row.leftInline.every((s) => s.text === "")}&nbsp;{/if}
                          {:else}
                            {#each row.leftTokens as tok, ti (ti)}<span
                                class={tok.cls}
                              >
                                {tok.text}
                              </span>{/each}
                            {#if renderTokenText(row.leftTokens) === ""}&nbsp;{/if}
                          {/if}
                        </span>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            {/if}

            {#if splitCollapse !== "right"}
              <div
                bind:this={rightSplitScroller}
                onscroll={splitCollapse === "none"
                  ? () => syncSplitScroll("right")
                  : undefined}
                class="min-h-0 min-w-0 overflow-auto"
              >
                <div class="min-w-full w-max pb-2">
                  {#each displaySideBySide as row, ri (ri)}
                    {#if row.kind === "hunk"}
                      <div
                        class="flex h-7 items-center justify-between gap-3 bg-hover px-3 font-sans text-xs text-ink-muted shadow-inset-line shadow-inset-top"
                      >
                        {#if splitCollapse === "left"}
                          <span class="truncate tabular-nums">
                            ··· {row.hiddenCount === 1
                              ? m.sync_diff_unchanged_one()
                              : m.sync_diff_unchanged_other({ count: String(row.hiddenCount) })} ···
                          </span>
                        {:else}
                          <span></span>
                        {/if}
                        <button
                          type="button"
                          class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
                          onclick={() => (onlyChanges = false)}
                        >
                          {m.sync_diff_show_all_lines()}
                        </button>
                      </div>
                    {:else}
                      {#if isCustomActive && row.hunkStart !== undefined && compareTarget}
                        {@const hunkObj = computedDiff.hunks[row.hunkStart]}
                        <div
                          class="flex h-8 items-center gap-1 bg-field px-3 font-sans text-xs shadow-inset-line shadow-inset-top"
                        >
                          <div class="flex items-center gap-1">
                            <Button
                              size="xs"
                              class="shrink-0"
                              onclick={() => pickHunk(row.hunkStart!, "target")}
                            >
                              {m.sync_diff_use_name({ name: targetDisplayName(compareTarget) })}
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              class="shrink-0"
                              onclick={() => pickHunk(row.hunkStart!, "both")}
                            >
                              {m.sync_diff_keep_both()}
                            </Button>
                          </div>
                          {#if splitCollapse === "left"}
                            <span
                              class="truncate font-mono text-ink-muted tabular-nums"
                            >
                              {m.sync_diff_change_num({ num: String(row.hunkStart + 1) })}
                              {#if hunkObj}
                                (+{hunkObj.masterLines.length} / −{hunkObj
                                  .targetLines.length})
                              {/if}
                            </span>
                          {:else}
                            <span></span>
                          {/if}
                        </div>
                      {/if}
                      <div
                        data-hunk={splitCollapse === "left" &&
                        row.hunkStart !== undefined
                          ? row.hunkStart
                          : undefined}
                        class="flex px-2 {row.kind === 'removed' ||
                        row.kind === 'modified'
                          ? 'diff-row-rem'
                          : ''}"
                      >
                        <span
                          class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                        >
                          {row.rightLineNo ?? ""}
                        </span>
                        <span class="flex-1 whitespace-pre">
                          {#if row.rightLineNo === null}
                            &nbsp;
                          {:else if hasInlineSegments(row.rightInline)}
                            {#each row.rightInline as seg, si (si)}<span
                                class={seg.emphasized ? "diff-emph-rem" : ""}
                              >
                                {seg.text}
                              </span>{/each}
                            {#if row.rightInline.every((s) => s.text === "")}&nbsp;{/if}
                          {:else}
                            {#each row.rightTokens as tok, ti (ti)}<span
                                class={tok.cls}
                              >
                                {tok.text}
                              </span>{/each}
                            {#if renderTokenText(row.rightTokens) === ""}&nbsp;{/if}
                          {/if}
                        </span>
                      </div>
                    {/if}
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {:else if computedDiff}
      <!-- Unified Diff -->
      <div
        bind:this={diffScroller}
        class="code-hljs min-h-0 flex-1 overflow-auto font-mono text-code-ui leading-relaxed"
      >
        <div class="{wrapLines ? 'w-full' : 'min-w-full w-max'} py-1.5">
          {#if displayUnified.length === 0}
            <EmptyState compact description={m.sync_diff_no_line_diffs()} class="font-sans" />
          {:else}
            {#each displayUnified as row, ri (ri)}
              {#if row.type === "hunk"}
                <div
                  class="my-1 flex items-center justify-between gap-3 bg-hover px-4 py-1 font-sans text-xs text-ink-muted shadow-inset-line shadow-inset-top"
                >
                  <span class="tabular-nums">
                    ··· {row.hiddenCount === 1
                      ? m.sync_diff_unchanged_one()
                      : m.sync_diff_unchanged_other({ count: String(row.hiddenCount) })} ···
                  </span>
                  <button
                    type="button"
                    class="border-0 bg-transparent p-0 text-xs font-medium text-acc hover:underline"
                    onclick={() => (onlyChanges = false)}
                  >
                    {m.sync_diff_show_all_lines()}
                  </button>
                </div>
              {:else}
                {#if isCustomActive && row.hunkStart !== undefined && compareTarget}
                  {@const hunkObj = computedDiff.hunks[row.hunkStart]}
                  <div
                    class="mt-1 flex items-center gap-2 bg-field px-3 py-1 font-sans text-xs shadow-inset-line shadow-inset-top"
                  >
                    <div class="flex items-center gap-1">
                      <Button size="xs" onclick={() => pickHunk(row.hunkStart!, "target")}>
                        {m.sync_diff_use_name({ name: targetDisplayName(compareTarget) })}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onclick={() => pickHunk(row.hunkStart!, "both")}
                      >
                        {m.sync_diff_keep_both()}
                      </Button>
                    </div>
                    <span class="font-mono text-ink-muted tabular-nums">
                      {m.sync_diff_change_num({ num: String(row.hunkStart + 1) })}
                      {#if hunkObj}
                        (+{hunkObj.masterLines.length} / −{hunkObj.targetLines
                          .length})
                      {/if}
                    </span>
                  </div>
                {/if}
                <div
                  data-hunk={row.hunkStart !== undefined
                    ? row.hunkStart
                    : undefined}
                  class="flex min-w-0 px-2 {row.type === 'added'
                    ? 'diff-row-add'
                    : row.type === 'removed'
                      ? 'diff-row-rem'
                      : 'hover:bg-hover'}"
                >
                  <span
                    class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                  >
                    {row.oldLineNo ?? ""}
                  </span>
                  <span
                    class="w-9 shrink-0 select-none pr-2 text-right text-xs text-ink-muted tabular-nums"
                  >
                    {row.newLineNo ?? ""}
                  </span>
                  <span
                    class="w-4 shrink-0 select-none font-semibold {row.type ===
                    'added'
                      ? 'text-method-get'
                      : row.type === 'removed'
                        ? 'text-danger'
                        : 'text-ink-muted'}"
                  >
                    {row.type === "added"
                      ? "+"
                      : row.type === "removed"
                        ? "−"
                        : " "}
                  </span>
                  <span
                    class="min-w-0 flex-1 {wrapLines
                      ? 'whitespace-pre-wrap break-words'
                      : 'whitespace-pre'}"
                  >
                    {#if hasInlineSegments(row.inline)}
                      {#each row.inline as seg, si (si)}<span
                          class={seg.emphasized
                            ? row.type === "added"
                              ? "diff-emph-add"
                              : "diff-emph-rem"
                            : ""}
                        >
                          {seg.text}
                        </span>{/each}
                      {#if row.inline.every((s) => s.text === "")}&nbsp;{/if}
                    {:else}
                      {#each row.tokens as tok, ti (ti)}<span class={tok.cls}>
                          {tok.text}
                        </span>{/each}
                      {#if renderTokenText(row.tokens) === ""}&nbsp;{/if}
                    {/if}
                  </span>
                </div>
              {/if}
            {/each}
          {/if}
        </div>
      </div>
    {/if}
  </div>
</section>

{#if !isPopout && compare}
  <Modal
    open={popoutOpen}
    onClose={() => (popoutOpen = false)}
    size="full"
    showClose={false}
    ariaLabel={m.sync_diff_full_viewer_aria()}
  >
    <SyncDiffViewer
      {workspace}
      {compare}
      {loading}
      {pushing}
      {enabledTargetsCount}
      {sshConnections}
      {compareTargetId}
      {customMaster}
      isPopout={true}
      {onSelectCompareTarget}
      {onSelectMaster}
      {onSyncTargetPath}
      {onReload}
      {onEnableCustomMaster}
      {onChangeCustomMaster}
      {onToggleIncludeMaster}
      {onExitCustomMaster}
      onClosePopout={() => (popoutOpen = false)}
    />
  </Modal>
{/if}
