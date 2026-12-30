import * as i18n from '$lib/paraglide/messages';
import type {
	DbExplainResult,
	ExplainRecommendation,
	ExplainSeverity,
	ExplainStep
} from '$lib/types/db-explorer';
import type { WorkspaceData } from '$lib/types/workspace';
import { withDbConnection } from '../drivers/db-session';

export interface ExplainQueryRequest {
	connectionId: string;
	database?: string;
	sql: string;
	params?: Record<string, unknown>;
	timeoutMs?: number;
}

function stripLeadingExplain(sql: string): string {
	const trimmed = sql.trim().replace(/;+\s*$/, '').trim();
	return trimmed.replace(/^EXPLAIN\s+(?:\([^)]*\)\s+|ANALYZE\s+|FORMAT\s*=\s*\w+\s+)*/i, '').trim();
}

function formatNum(n?: number): string {
	if (n === undefined || !Number.isFinite(n)) return '—';
	return Math.round(n).toLocaleString('en-US');
}

function cleanIdentifier(name: string): string {
	return name.replace(/[`"[\]]/g, '').trim();
}

function extractColumnsFromCondition(condition?: string, tableName?: string): string[] {
	if (!condition) return [];
	const cols = new Set<string>();
	const skip = new Set([
		'AND', 'OR', 'NOT', 'NULL', 'TRUE', 'FALSE', 'IS', 'IN', 'LIKE', 'ILIKE',
		'BETWEEN', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'AS', 'TEXT',
		'INTEGER', 'BIGINT', 'NUMERIC', 'VARCHAR', 'BOOLEAN', 'TIMESTAMP', 'DATE',
		'ANY', 'ALL', 'SOME', 'EXISTS', 'SELECT', 'FROM', 'WHERE'
	]);

	// Match qualified `db.table.col` or `table.col` or bare `col = ...`
	const qualifiedRe = /[`"]?([a-zA-Z_][a-zA-Z0-9_]*)[`"]?\.[`"]?([a-zA-Z_][a-zA-Z0-9_]*)[`"]?(?:\.[`"]?([a-zA-Z_][a-zA-Z0-9_]*)[`"]?)?\s*(?:=|!=|<>|<=|>=|<|>|\bIN\b|\bIS\b|\bLIKE\b|\bILIKE\b|\bBETWEEN\b)/gi;
	for (const m of condition.matchAll(qualifiedRe)) {
		const col = m[3] || m[2];
		const tbl = m[3] ? m[2] : m[1];
		if (
			col &&
			!skip.has(col.toUpperCase()) &&
			(!tableName || tbl.toLowerCase() === tableName.toLowerCase() || tbl.length <= 3)
		) {
			cols.add(col);
		}
	}

	if (cols.size === 0) {
		const bareRe = /(?<![a-zA-Z0-9_.'"])[`"]?([a-zA-Z_][a-zA-Z0-9_]*)[`"]?\s*(?:=|!=|<>|<=|>=|<|>|\bIN\b|\bIS\b|\bLIKE\b|\bILIKE\b|\bBETWEEN\b)/gi;
		for (const m of condition.matchAll(bareRe)) {
			const col = m[1];
			if (col && !skip.has(col.toUpperCase())) {
				cols.add(col);
			}
		}
	}

	return Array.from(cols).slice(0, 3);
}

function buildIndexProposal(table: string, columns: string[]): string {
	const cleanTbl = cleanIdentifier(table);
	const cleanCols = columns.map(cleanIdentifier).filter(Boolean);
	const idxName = `idx_${cleanTbl}_${cleanCols.join('_')}`.toLowerCase().slice(0, 60);
	return `CREATE INDEX ${idxName} ON ${cleanTbl} (${cleanCols.join(', ')});`;
}

function addSqlAntiPatternRecommendations(
	sql: string,
	recs: ExplainRecommendation[],
	hasFullScan: boolean
) {
	// 1. Leading wildcard LIKE '%...'
	const leadingWildcard = sql.match(/\b(?:I?LIKE)\s+'%[^']*'/i);
	if (leadingWildcard) {
		recs.push({
			id: 'rec_leading_wildcard',
			severity: 'warn',
			title: i18n.exp_an_rec_wildcard_title(),
			reason: i18n.exp_an_rec_wildcard_reason({ expr: leadingWildcard[0] })
		});
	}

	// 2. Function wrapping a column in WHERE (e.g. LOWER(email) = ..., YEAR(created_at) = ...)
	const fnWhere = sql.match(
		/\bWHERE\b[\s\S]*?\b(LOWER|UPPER|TRIM|DATE|YEAR|MONTH|COALESCE)\s*\(\s*(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*(?:=|!=|<>|<|>|<=|>=|\bIN\b)/i
	);
	if (fnWhere) {
		const fn = fnWhere[1].toUpperCase();
		const col = fnWhere[2];
		const isDateFn = fn === 'DATE' || fn === 'YEAR' || fn === 'MONTH';
		recs.push({
			id: `rec_fn_col_${col}`,
			severity: 'warn',
			title: i18n.exp_an_rec_fn_title({ col, fn }),
			reason: i18n.exp_an_rec_fn_reason({ fn, col }),
			proposedSql: isDateFn
				? `-- Rewrite as a range comparison so an index on ${col} can be used:\nWHERE ${col} >= '2025-01-01' AND ${col} < '2026-01-01'`
				: `-- Or create an expression index:\nCREATE INDEX idx_expr_${col.toLowerCase()} ON your_table (${fn}(${col}));`
		});
	}

	// 3. SELECT * combined with a full scan
	if (hasFullScan && /^\s*SELECT\s+\*\s+FROM\b/i.test(sql)) {
		recs.push({
			id: 'rec_select_star',
			severity: 'warn',
			title: i18n.exp_an_rec_select_star_title(),
			reason: i18n.exp_an_rec_select_star_reason()
		});
	}
}

function finalizeVerdict(
	steps: ExplainStep[],
	recommendations: ExplainRecommendation[],
	estimatedRows?: number
): { health: ExplainSeverity; headline: string; summary: string } {
	const hasCritical =
		steps.some((s) => s.severity === 'critical') ||
		recommendations.some((r) => r.severity === 'critical');
	const hasWarn =
		steps.some((s) => s.severity === 'warn') ||
		recommendations.some((r) => r.severity === 'warn');

	const health: ExplainSeverity = hasCritical ? 'critical' : hasWarn ? 'warn' : 'good';

	if (health === 'good') {
		return {
			health,
			headline: i18n.exp_an_verdict_good_headline(),
			summary:
				estimatedRows !== undefined
					? estimatedRows === 1
						? i18n.exp_an_verdict_good_summary_rows_one()
						: i18n.exp_an_verdict_good_summary_rows_many({ rows: formatNum(estimatedRows) })
					: i18n.exp_an_verdict_good_summary_generic()
		};
	}

	const scanCount = steps.filter(
		(s) => s.severity !== 'good' && (s.operation === 'Seq Scan' || s.operation === 'ALL')
	).length;
	const recCount = recommendations.length;
	const parts: string[] = [];
	if (scanCount > 0) {
		parts.push(
			scanCount === 1
				? i18n.exp_an_part_scans_one()
				: i18n.exp_an_part_scans_many({ count: scanCount })
		);
	}
	if (recCount > 0) {
		parts.push(
			recCount === 1
				? i18n.exp_an_part_recs_one()
				: i18n.exp_an_part_recs_many({ count: recCount })
		);
	}
	if (estimatedRows !== undefined) {
		parts.push(i18n.exp_an_part_est_rows({ rows: formatNum(estimatedRows) }));
	}

	if (health === 'critical') {
		return {
			health,
			headline: i18n.exp_an_verdict_crit_headline(),
			summary: parts.length > 0 ? parts.join(' · ') : i18n.exp_an_verdict_crit_summary()
		};
	}

	return {
		health,
		headline: i18n.exp_an_verdict_warn_headline(),
		summary: parts.length > 0 ? parts.join(' · ') : i18n.exp_an_verdict_warn_summary()
	};
}

// ---------- PostgreSQL EXPLAIN (FORMAT JSON) Parser ----------

interface PgPlanNode {
	'Node Type'?: string;
	'Relation Name'?: string;
	Alias?: string;
	'Index Name'?: string;
	'Plan Rows'?: number;
	'Actual Rows'?: number;
	'Total Cost'?: number;
	'Actual Total Time'?: number;
	Filter?: string;
	'Index Cond'?: string;
	'Hash Cond'?: string;
	'Merge Cond'?: string;
	'Join Type'?: string;
	'Sort Key'?: string[];
	'Sort Method'?: string;
	Plans?: PgPlanNode[];
}

function analyzePostgresExplain(rawRows: Record<string, unknown>[], sql: string, durationMs: number): DbExplainResult {
	let rootArray: Array<{ Plan?: PgPlanNode; 'Planning Time'?: number; 'Execution Time'?: number }> = [];
	const firstVal = rawRows[0] ? Object.values(rawRows[0])[0] : null;
	if (typeof firstVal === 'string') {
		rootArray = JSON.parse(firstVal);
	} else if (Array.isArray(firstVal)) {
		rootArray = firstVal as typeof rootArray;
	}

	const rootObj = rootArray[0] ?? {};
	const rootPlan = rootObj.Plan;
	const steps: ExplainStep[] = [];
	const recommendations: ExplainRecommendation[] = [];
	const seenRecKeys = new Set<string>();
	let stepCounter = 0;
	let hasFullScan = false;

	const pushRec = (key: string, rec: ExplainRecommendation) => {
		if (seenRecKeys.has(key)) return;
		seenRecKeys.add(key);
		recommendations.push(rec);
	};

	function walk(node: PgPlanNode, depth: number) {
		const op = node['Node Type'] || 'Operation';
		const table = node['Relation Name'];
		const index = node['Index Name'];
		const estRows = typeof node['Plan Rows'] === 'number' ? node['Plan Rows'] : undefined;
		const actRows = typeof node['Actual Rows'] === 'number' ? node['Actual Rows'] : undefined;
		const cost = typeof node['Total Cost'] === 'number' ? Math.round(node['Total Cost'] * 100) / 100 : undefined;
		const actTime = typeof node['Actual Total Time'] === 'number' ? Math.round(node['Actual Total Time'] * 100) / 100 : undefined;
		const filter = node.Filter || node['Index Cond'] || node['Hash Cond'] || node['Merge Cond'];
		const badges: string[] = [];

		let title = table ? i18n.exp_an_op_on_table({ op, table }) : op;
		let severity: ExplainSeverity = 'good';
		let explanation = i18n.exp_an_performs_step({ op });
		const tableLabel = table ?? i18n.exp_an_the_table();

		if (op === 'Seq Scan') {
			hasFullScan = true;
			title = table ? i18n.exp_an_full_scan_on({ table }) : i18n.exp_an_full_scan();
			if ((estRows ?? 0) >= 5000) {
				severity = 'critical';
				explanation = i18n.exp_an_pg_seq_crit({ rows: formatNum(estRows), table: tableLabel });
			} else if ((estRows ?? 0) >= 500 || node.Filter) {
				severity = 'warn';
				explanation = node.Filter
					? i18n.exp_an_pg_seq_warn_filter({ table: tableLabel, rows: formatNum(estRows) })
					: i18n.exp_an_pg_seq_warn({ rows: formatNum(estRows), table: tableLabel });
			} else {
				explanation = i18n.exp_an_pg_seq_small({ table: tableLabel, rows: formatNum(estRows) });
			}

			if (table && node.Filter && ((estRows ?? 0) >= 200 || severity !== 'good')) {
				const cols = extractColumnsFromCondition(node.Filter, table);
				if (cols.length > 0) {
					const recKey = `pg_idx:${table}:${cols.join(',')}`;
					pushRec(recKey, {
						id: recKey,
						severity: (estRows ?? 0) >= 5000 ? 'critical' : 'warn',
						title: i18n.exp_an_rec_add_idx_title({ table, cols: cols.join(', ') }),
						reason: i18n.exp_an_rec_pg_idx_reason({ table, filter: node.Filter }),
						proposedSql: buildIndexProposal(table, cols)
					});
				}
			}
		} else if (op === 'Index Only Scan') {
			title = table ? i18n.exp_an_idx_only_on({ table }) : i18n.exp_an_idx_only();
			badges.push(i18n.exp_an_badge_covering());
			explanation = i18n.exp_an_pg_idx_only_expl({ index: index ?? 'index' });
		} else if (op === 'Index Scan' || op === 'Bitmap Index Scan' || op === 'Bitmap Heap Scan') {
			title = table ? i18n.exp_an_idx_lookup_on({ table }) : op;
			explanation = index
				? i18n.exp_an_pg_idx_named_expl({ index, table: tableLabel })
				: i18n.exp_an_pg_idx_unnamed_expl({ table: tableLabel });
		} else if (op === 'Nested Loop') {
			title = i18n.exp_an_nested_loop_title();
			const hasInnerSeqScan = (node.Plans ?? []).slice(1).some((p) => p['Node Type'] === 'Seq Scan');
			if (hasInnerSeqScan && (estRows ?? 0) >= 1000) {
				severity = 'critical';
				explanation = i18n.exp_an_nested_loop_crit();
			} else {
				explanation = i18n.exp_an_nested_loop_expl();
			}
		} else if (op === 'Hash Join') {
			title = node['Join Type']
				? i18n.exp_an_hash_join_typed({ joinType: node['Join Type'] })
				: i18n.exp_an_hash_join();
			explanation = i18n.exp_an_hash_join_expl();
		} else if (op === 'Merge Join') {
			title = i18n.exp_an_merge_join_title();
			explanation = i18n.exp_an_merge_join_expl();
		} else if (op === 'Sort') {
			const keys = (node['Sort Key'] ?? []).join(', ');
			title = keys ? i18n.exp_an_sort_by({ keys }) : i18n.exp_an_sort_results();
			const spilled = node['Sort Method']?.toLowerCase().includes('external');
			if (spilled) {
				severity = 'critical';
				badges.push(i18n.exp_an_badge_spilled());
				explanation = i18n.exp_an_sort_spilled_expl({ method: node['Sort Method'] ?? '' });
			} else if ((estRows ?? 0) >= 5000) {
				severity = 'warn';
				explanation = i18n.exp_an_sort_warn_expl({ rows: formatNum(estRows) });
			} else {
				explanation = i18n.exp_an_sort_expl({ rows: formatNum(estRows) });
			}
		} else if (op.includes('Aggregate')) {
			title = i18n.exp_an_agg_title();
			explanation = i18n.exp_an_agg_expl();
		} else if (op === 'Limit') {
			title = i18n.exp_an_limit_title({ rows: formatNum(estRows) });
			explanation = i18n.exp_an_limit_expl();
		}

		steps.push({
			id: `pg_step_${++stepCounter}`,
			depth,
			title,
			operation: op,
			table,
			index,
			estimatedRows: estRows,
			actualRows: actRows,
			actualTimeMs: actTime,
			cost,
			filter,
			severity,
			explanation,
			...(badges.length > 0 ? { badges } : {})
		});

		for (const child of node.Plans ?? []) {
			walk(child, depth + 1);
		}
	}

	if (rootPlan) {
		walk(rootPlan, 0);
	}

	addSqlAntiPatternRecommendations(sql, recommendations, hasFullScan);

	const totalCost = typeof rootPlan?.['Total Cost'] === 'number' ? Math.round(rootPlan['Total Cost'] * 100) / 100 : undefined;
	const estimatedRows = typeof rootPlan?.['Plan Rows'] === 'number' ? rootPlan['Plan Rows'] : undefined;
	const verdict = finalizeVerdict(steps, recommendations, estimatedRows);

	return {
		engine: 'postgres',
		sql,
		analyzed: typeof rootObj['Execution Time'] === 'number',
		...verdict,
		totalCost,
		executionTimeMs: typeof rootObj['Execution Time'] === 'number' ? rootObj['Execution Time'] : undefined,
		planningTimeMs: typeof rootObj['Planning Time'] === 'number' ? rootObj['Planning Time'] : undefined,
		estimatedRows,
		steps,
		recommendations,
		rawPlan: rootArray,
		durationMs
	};
}

// ---------- MySQL EXPLAIN FORMAT=JSON Parser ----------

interface MysqlTableNode {
	table_name?: string;
	access_type?: string;
	key?: string;
	possible_keys?: string[];
	rows_examined_per_scan?: number;
	rows_produced_per_join?: number;
	filtered?: string;
	using_index?: boolean;
	using_temporary_table?: boolean;
	using_filesort?: boolean;
	attached_condition?: string;
	cost_info?: {
		read_cost?: string;
		eval_cost?: string;
		prefix_cost?: string;
	};
}

function analyzeMysqlExplainJson(rawJson: Record<string, unknown>, sql: string, durationMs: number): DbExplainResult {
	const steps: ExplainStep[] = [];
	const recommendations: ExplainRecommendation[] = [];
	const seenRecKeys = new Set<string>();
	let stepCounter = 0;
	let hasFullScan = false;

	const pushRec = (key: string, rec: ExplainRecommendation) => {
		if (seenRecKeys.has(key)) return;
		seenRecKeys.add(key);
		recommendations.push(rec);
	};

	const qb = (rawJson.query_block ?? rawJson) as Record<string, unknown>;
	const queryCostStr = (qb.cost_info as { query_cost?: string } | undefined)?.query_cost;
	const totalCost = queryCostStr ? Number(queryCostStr) : undefined;

	function visitTable(t: MysqlTableNode, depth: number) {
		const table = t.table_name || 'table';
		const access = (t.access_type || 'UNKNOWN').toUpperCase();
		const estRows = typeof t.rows_examined_per_scan === 'number' ? t.rows_examined_per_scan : undefined;
		const cost = t.cost_info?.prefix_cost ? Number(t.cost_info.prefix_cost) : undefined;
		const badges: string[] = [];

		let title = i18n.exp_an_op_on_table({ op: access, table });
		let severity: ExplainSeverity = 'good';
		let explanation = i18n.exp_an_my_reads_using({ table, access });

		if (access === 'ALL') {
			hasFullScan = true;
			title = i18n.exp_an_full_scan_on({ table });
			if ((estRows ?? 0) >= 5000) {
				severity = 'critical';
				explanation = i18n.exp_an_my_all_crit({ rows: formatNum(estRows), table });
			} else if ((estRows ?? 0) >= 500 || t.attached_condition) {
				severity = 'warn';
				explanation = i18n.exp_an_my_all_warn({ rows: formatNum(estRows), table });
			} else {
				explanation = i18n.exp_an_my_all_small({ table, rows: formatNum(estRows) });
			}

			if (t.attached_condition && ((estRows ?? 0) >= 200 || severity !== 'good')) {
				const cols = extractColumnsFromCondition(t.attached_condition, table);
				if (cols.length > 0) {
					const recKey = `my_idx:${table}:${cols.join(',')}`;
					pushRec(recKey, {
						id: recKey,
						severity: (estRows ?? 0) >= 5000 ? 'critical' : 'warn',
						title: i18n.exp_an_rec_add_idx_title({ table, cols: cols.join(', ') }),
						reason: i18n.exp_an_rec_my_idx_reason({ table, filter: t.attached_condition }),
						proposedSql: buildIndexProposal(table, cols)
					});
				}
			}
		} else if (access === 'INDEX') {
			title = i18n.exp_an_my_full_idx_title({ table });
			severity = (estRows ?? 0) >= 5000 ? 'warn' : 'good';
			explanation = i18n.exp_an_my_full_idx_expl({
				index: t.key ?? 'index',
				table,
				rows: formatNum(estRows)
			});
		} else if (access === 'RANGE') {
			title = i18n.exp_an_my_range_title({ table });
			explanation = i18n.exp_an_my_range_expl({
				index: t.key ?? 'index',
				rows: formatNum(estRows)
			});
		} else if (access === 'REF' || access === 'EQ_REF' || access === 'CONST' || access === 'SYSTEM') {
			title = i18n.exp_an_my_fast_idx_title({ table });
			explanation = t.key
				? i18n.exp_an_my_fast_idx_named_expl({ table, index: t.key })
				: i18n.exp_an_my_fast_idx_unnamed_expl({ table });
		}

		if (t.using_index) badges.push(i18n.exp_an_badge_covering());
		if (t.using_filesort) badges.push(i18n.exp_an_badge_extra_sort());
		if (t.using_temporary_table) badges.push(i18n.exp_an_badge_temp_table());

		steps.push({
			id: `my_step_${++stepCounter}`,
			depth,
			title,
			operation: access,
			table,
			index: t.key,
			estimatedRows: estRows,
			cost: Number.isFinite(cost) ? Math.round((cost as number) * 100) / 100 : undefined,
			filter: t.attached_condition,
			severity,
			explanation,
			...(badges.length > 0 ? { badges } : {})
		});
	}

	function walkBlock(block: Record<string, unknown>, depth: number) {
		if (block.ordering_operation && typeof block.ordering_operation === 'object') {
			const ord = block.ordering_operation as Record<string, unknown>;
			const usingFilesort = Boolean(ord.using_filesort);
			const usingTemp = Boolean(ord.using_temporary_table);
			if (usingFilesort || usingTemp) {
				const badges: string[] = [];
				if (usingFilesort) badges.push(i18n.exp_an_badge_filesort());
				if (usingTemp) badges.push(i18n.exp_an_badge_temp_table());
				steps.push({
					id: `my_step_${++stepCounter}`,
					depth,
					title: usingTemp ? i18n.exp_an_my_sort_temp_title() : i18n.exp_an_my_filesort_title(),
					operation: 'SORT',
					severity: usingTemp ? 'warn' : 'good',
					explanation: usingTemp
						? i18n.exp_an_my_sort_temp_expl()
						: i18n.exp_an_my_filesort_expl(),
					badges
				});
				if (usingFilesort) {
					const orderMatch = sql.match(/\bORDER\s+BY\s+([a-zA-Z0-9_.,\s`"]+?)(?:\bLIMIT\b|\bOFFSET\b|$)/i);
					if (orderMatch) {
						const orderCols = orderMatch[1]
							.split(',')
							.map((s) => s.trim().split(/\s+/)[0])
							.map((s) => s.includes('.') ? s.split('.').pop()! : s)
							.map(cleanIdentifier)
							.filter(Boolean)
							.slice(0, 3);
						const firstTable = steps.find((s) => s.table)?.table;
						if (orderCols.length > 0 && firstTable) {
							pushRec(`my_sort:${firstTable}:${orderCols.join(',')}`, {
								id: `my_sort_${firstTable}`,
								severity: 'warn',
								title: i18n.exp_an_rec_order_idx_title({ cols: orderCols.join(', ') }),
								reason: i18n.exp_an_rec_order_idx_reason(),
								proposedSql: buildIndexProposal(firstTable, orderCols)
							});
						}
					}
				}
			}
			walkBlock(ord, depth + 1);
			return;
		}

		if (block.grouping_operation && typeof block.grouping_operation === 'object') {
			const grp = block.grouping_operation as Record<string, unknown>;
			const usingTemp = Boolean(grp.using_temporary_table);
			steps.push({
				id: `my_step_${++stepCounter}`,
				depth,
				title: usingTemp ? i18n.exp_an_my_group_temp_title() : i18n.exp_an_my_group_title(),
				operation: 'GROUP',
				severity: usingTemp ? 'warn' : 'good',
				explanation: usingTemp
					? i18n.exp_an_my_group_temp_expl()
					: i18n.exp_an_my_group_expl(),
				...(usingTemp ? { badges: [i18n.exp_an_badge_temp_table()] } : {})
			});
			walkBlock(grp, depth + 1);
			return;
		}

		if (Array.isArray(block.nested_loop)) {
			for (const entry of block.nested_loop) {
				if (entry && typeof entry === 'object' && (entry as Record<string, unknown>).table) {
					visitTable((entry as { table: MysqlTableNode }).table, depth);
				}
			}
		}

		if (block.table && typeof block.table === 'object') {
			visitTable(block.table as MysqlTableNode, depth);
		}

		if (block.union_result && typeof block.union_result === 'object') {
			const ur = block.union_result as Record<string, unknown>;
			steps.push({
				id: `my_step_${++stepCounter}`,
				depth,
				title: i18n.exp_an_union_title(),
				operation: 'UNION',
				severity: 'good',
				explanation: i18n.exp_an_union_expl()
			});
			if (Array.isArray(ur.query_specifications)) {
				for (const spec of ur.query_specifications) {
					if (spec && typeof spec === 'object' && (spec as Record<string, unknown>).query_block) {
						walkBlock((spec as { query_block: Record<string, unknown> }).query_block, depth + 1);
					}
				}
			}
		}
	}

	walkBlock(qb, 0);
	addSqlAntiPatternRecommendations(sql, recommendations, hasFullScan);

	const estimatedRows = steps.reduce((max, s) => Math.max(max, s.estimatedRows ?? 0), 0) || undefined;
	const verdict = finalizeVerdict(steps, recommendations, estimatedRows);

	return {
		engine: 'mysql',
		sql,
		analyzed: false,
		...verdict,
		totalCost: Number.isFinite(totalCost) ? Math.round((totalCost as number) * 100) / 100 : undefined,
		estimatedRows,
		steps,
		recommendations,
		rawPlan: rawJson,
		durationMs
	};
}

function analyzeSqliteExplainPlan(
	rows: Record<string, unknown>[],
	sql: string,
	durationMs: number
): DbExplainResult {
	const steps: ExplainStep[] = [];
	const recommendations: ExplainRecommendation[] = [];
	let hasFullScan = false;

	// Build parent -> depth map from SQLite EXPLAIN QUERY PLAN rows
	const depthById = new Map<number, number>();
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i];
		const id = Number(r.id ?? r.selectid ?? i);
		const parent = Number(r.parent ?? 0);
		const depth = parent > 0 && depthById.has(parent) ? (depthById.get(parent) ?? 0) + 1 : 0;
		depthById.set(id, depth);

		const detail = String(r.detail ?? '').trim();
		const badges: string[] = [];
		let operation = 'STEP';
		let title = detail || 'SQLite step';
		let severity: ExplainSeverity = 'good';
		let explanation = detail;
		let table: string | undefined;
		let index: string | undefined;

		const scanMatch = /^SCAN\s+(?:TABLE\s+)?([A-Za-z0-9_"]+)/i.exec(detail);
		const searchMatch = /^SEARCH\s+(?:TABLE\s+)?([A-Za-z0-9_"]+)/i.exec(detail);
		const idxMatch = /USING\s+(?:COVERING\s+)?INDEX\s+([A-Za-z0-9_"]+)/i.exec(detail);

		if (scanMatch) {
			hasFullScan = true;
			operation = 'ALL';
			table = cleanIdentifier(scanMatch[1]);
			title = i18n.exp_an_full_scan_on({ table });
			severity = /\bWHERE\b/i.test(sql) ? 'warn' : 'good';
		} else if (searchMatch) {
			operation = 'INDEX';
			table = cleanIdentifier(searchMatch[1]);
			title = i18n.exp_an_idx_lookup_on({ table });
			if (idxMatch) {
				index = cleanIdentifier(idxMatch[1]);
			}
			if (/COVERING\s+INDEX/i.test(detail)) {
				badges.push(i18n.exp_an_badge_covering());
			}
		} else if (/USE\s+TEMP\s+B-TREE/i.test(detail)) {
			operation = 'SORT';
			title = i18n.exp_an_sort_results();
			severity = 'warn';
			badges.push(i18n.exp_an_badge_temp_table());
		}

		steps.push({
			id: `sqlite_step_${i + 1}`,
			depth,
			title,
			operation,
			table,
			index,
			severity,
			explanation,
			...(badges.length > 0 ? { badges } : {})
		});
	}

	addSqlAntiPatternRecommendations(sql, recommendations, hasFullScan);
	const verdict = finalizeVerdict(steps, recommendations);

	return {
		engine: 'sqlite',
		sql,
		analyzed: false,
		...verdict,
		steps,
		recommendations,
		rawPlan: rows,
		durationMs
	};
}

export async function explainQuery(
	workspace: WorkspaceData,
	req: ExplainQueryRequest
): Promise<DbExplainResult> {
	const startedAt = Date.now();
	const cleanSql = stripLeadingExplain(req.sql);
	if (!cleanSql) {
		throw new Error(i18n.api_err_query_sql_empty());
	}

	return withDbConnection(
		workspace,
		req.connectionId,
		async (session) => {
			const params = req.params ?? {};
			if (session.driver.engine === 'sqlite') {
				const res = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`EXPLAIN QUERY PLAN ${cleanSql}`,
					params,
					{ timeoutMs: req.timeoutMs }
				);
				return analyzeSqliteExplainPlan(res.rows, cleanSql, Date.now() - startedAt);
			}

			if (session.driver.engine === 'mysql') {
				const res = await session.driver.query<Record<string, unknown>>(
					session.handle,
					`EXPLAIN FORMAT=JSON ${cleanSql}`,
					params,
					{ timeoutMs: req.timeoutMs }
				);
				const firstVal = res.rows[0] ? Object.values(res.rows[0])[0] : null;
				const parsed =
					typeof firstVal === 'string'
						? (JSON.parse(firstVal) as Record<string, unknown>)
						: ((firstVal ?? {}) as Record<string, unknown>);
				return analyzeMysqlExplainJson(parsed, cleanSql, Date.now() - startedAt);
			}

			// PostgreSQL
			const res = await session.driver.query<Record<string, unknown>>(
				session.handle,
				`EXPLAIN (FORMAT JSON) ${cleanSql}`,
				params,
				{ timeoutMs: req.timeoutMs }
			);
			return analyzePostgresExplain(res.rows, cleanSql, Date.now() - startedAt);
		},
		req.database
	);
}
