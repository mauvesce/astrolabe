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
			title: 'Leading wildcard prevents standard index lookups',
			reason: `Using ${leadingWildcard[0]} forces the database to check every row because a normal B-Tree index can only search from the start of a string. Use a prefix search ('term%') or a full-text/trigram index if this runs often.`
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
			title: `Avoid wrapping "${col}" in ${fn}() inside WHERE`,
			reason: `Applying ${fn}(${col}) to every row stops the database from using a regular index on "${col}".`,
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
			title: 'Select only the columns you need instead of SELECT *',
			reason:
				'Fetching every column transfers extra data and prevents the database from answering the query using an index alone (covering index).'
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
			headline: 'Looks fast — no bottlenecks detected',
			summary:
				estimatedRows !== undefined
					? `Estimated ~${formatNum(estimatedRows)} row${estimatedRows === 1 ? '' : 's'} using efficient lookups.`
					: 'Uses efficient lookups with no expensive full-table scans.'
		};
	}

	const scanCount = steps.filter(
		(s) => s.severity !== 'good' && s.title.toLowerCase().includes('full table scan')
	).length;
	const recCount = recommendations.length;
	const parts: string[] = [];
	if (scanCount > 0) parts.push(`${scanCount} full table scan${scanCount === 1 ? '' : 's'}`);
	if (recCount > 0) parts.push(`${recCount} suggested change${recCount === 1 ? '' : 's'}`);
	if (estimatedRows !== undefined) parts.push(`~${formatNum(estimatedRows)} est. rows`);

	if (health === 'critical') {
		return {
			health,
			headline: 'Slow plan — likely to degrade as data grows',
			summary: parts.length > 0 ? parts.join(' · ') : 'Expensive scan detected without an index.'
		};
	}

	return {
		health,
		headline: 'Room to optimize',
		summary: parts.length > 0 ? parts.join(' · ') : 'Minor bottlenecks found in the execution plan.'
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

		let title = table ? `${op} on ${table}` : op;
		let severity: ExplainSeverity = 'good';
		let explanation = `Performs a ${op} step.`;

		if (op === 'Seq Scan') {
			hasFullScan = true;
			title = table ? `Full table scan on ${table}` : 'Full table scan';
			if ((estRows ?? 0) >= 5000) {
				severity = 'critical';
				explanation = `Reads all ~${formatNum(estRows)} rows in ${table ?? 'the table'} one by one without using an index.`;
			} else if ((estRows ?? 0) >= 500 || node.Filter) {
				severity = 'warn';
				explanation = node.Filter
					? `Scans ${table ?? 'the table'} row by row and filters them afterward (~${formatNum(estRows)} rows).`
					: `Reads all ~${formatNum(estRows)} rows in ${table ?? 'the table'}.`;
			} else {
				explanation = `Reads ${table ?? 'the table'} directly (small table, ~${formatNum(estRows)} rows — fine as-is).`;
			}

			if (table && node.Filter && ((estRows ?? 0) >= 200 || severity !== 'good')) {
				const cols = extractColumnsFromCondition(node.Filter, table);
				if (cols.length > 0) {
					const recKey = `pg_idx:${table}:${cols.join(',')}`;
					pushRec(recKey, {
						id: recKey,
						severity: (estRows ?? 0) >= 5000 ? 'critical' : 'warn',
						title: `Add an index on ${table}(${cols.join(', ')})`,
						reason: `PostgreSQL is scanning ${table} row by row to check ${node.Filter}. An index lets it jump straight to matching rows.`,
						proposedSql: buildIndexProposal(table, cols)
					});
				}
			}
		} else if (op === 'Index Only Scan') {
			title = table ? `Index-only lookup on ${table}` : 'Index-only lookup';
			badges.push('Covering index');
			explanation = `Answers directly from index "${index ?? 'index'}" without even reading the main table — fastest possible lookup.`;
		} else if (op === 'Index Scan' || op === 'Bitmap Index Scan' || op === 'Bitmap Heap Scan') {
			title = table ? `Index lookup on ${table}` : op;
			explanation = index
				? `Uses index "${index}" to quickly locate matching rows in ${table ?? 'the table'}.`
				: `Uses an index to locate matching rows in ${table ?? 'the table'}.`;
		} else if (op === 'Nested Loop') {
			title = 'Row-by-row join';
			const hasInnerSeqScan = (node.Plans ?? []).slice(1).some((p) => p['Node Type'] === 'Seq Scan');
			if (hasInnerSeqScan && (estRows ?? 0) >= 1000) {
				severity = 'critical';
				explanation = 'Loops over rows from the first table and does a full scan of the second table for each one.';
			} else {
				explanation = 'Matches rows from the first input against the second input one by one.';
			}
		} else if (op === 'Hash Join') {
			title = node['Join Type'] ? `${node['Join Type']} hash join` : 'Hash join';
			explanation = 'Builds a fast in-memory lookup table from one side to match rows with the other.';
		} else if (op === 'Merge Join') {
			title = 'Sorted merge join';
			explanation = 'Combines two already-sorted inputs in a single pass.';
		} else if (op === 'Sort') {
			const keys = (node['Sort Key'] ?? []).join(', ');
			title = keys ? `Sort by ${keys}` : 'Sort results';
			const spilled = node['Sort Method']?.toLowerCase().includes('external');
			if (spilled) {
				severity = 'critical';
				badges.push('Spilled to disk');
				explanation = `Sorting overflowed memory and spilled to disk (${node['Sort Method']}).`;
			} else if ((estRows ?? 0) >= 5000) {
				severity = 'warn';
				explanation = `Sorts ~${formatNum(estRows)} rows in memory. An index matching the ORDER BY can skip this step.`;
			} else {
				explanation = `Sorts ~${formatNum(estRows)} rows in memory.`;
			}
		} else if (op.includes('Aggregate')) {
			title = 'Group & summarize rows';
			explanation = 'Combines matching rows to compute aggregates like COUNT, SUM, or GROUP BY.';
		} else if (op === 'Limit') {
			title = `Limit to ${formatNum(estRows)} rows`;
			explanation = 'Stops reading as soon as enough rows have been collected.';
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

		let title = `${access} on ${table}`;
		let severity: ExplainSeverity = 'good';
		let explanation = `Reads rows from ${table} using ${access}.`;

		if (access === 'ALL') {
			hasFullScan = true;
			title = `Full table scan on ${table}`;
			if ((estRows ?? 0) >= 5000) {
				severity = 'critical';
				explanation = `Scans all ~${formatNum(estRows)} rows in ${table} from start to finish without an index.`;
			} else if ((estRows ?? 0) >= 500 || t.attached_condition) {
				severity = 'warn';
				explanation = `Scans ~${formatNum(estRows)} rows in ${table} without an index.`;
			} else {
				explanation = `Reads ${table} directly (~${formatNum(estRows)} rows — small table, fast as-is).`;
			}

			if (t.attached_condition && ((estRows ?? 0) >= 200 || severity !== 'good')) {
				const cols = extractColumnsFromCondition(t.attached_condition, table);
				if (cols.length > 0) {
					const recKey = `my_idx:${table}:${cols.join(',')}`;
					pushRec(recKey, {
						id: recKey,
						severity: (estRows ?? 0) >= 5000 ? 'critical' : 'warn',
						title: `Add an index on ${table}(${cols.join(', ')})`,
						reason: `MySQL is scanning ${table} row by row to filter ${t.attached_condition}. An index lets it jump straight to matching rows.`,
						proposedSql: buildIndexProposal(table, cols)
					});
				}
			}
		} else if (access === 'INDEX') {
			title = `Full index scan on ${table}`;
			severity = (estRows ?? 0) >= 5000 ? 'warn' : 'good';
			explanation = `Walks the entire "${t.key ?? 'index'}" index on ${table} (~${formatNum(estRows)} entries).`;
		} else if (access === 'RANGE') {
			title = `Index range scan on ${table}`;
			explanation = `Uses index "${t.key ?? 'index'}" to read only the matching range of rows (~${formatNum(estRows)} rows).`;
		} else if (access === 'REF' || access === 'EQ_REF' || access === 'CONST' || access === 'SYSTEM') {
			title = `Fast index lookup on ${table}`;
			explanation = t.key
				? `Jumps directly to matching rows in ${table} via index "${t.key}".`
				: `Looks up matching rows in ${table} directly.`;
		}

		if (t.using_index) badges.push('Covering index');
		if (t.using_filesort) badges.push('Extra sort');
		if (t.using_temporary_table) badges.push('Temp table');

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
				if (usingFilesort) badges.push('Filesort');
				if (usingTemp) badges.push('Temp table');
				steps.push({
					id: `my_step_${++stepCounter}`,
					depth,
					title: usingTemp ? 'Sort results using a temporary table' : 'Extra sort pass (filesort)',
					operation: 'SORT',
					severity: usingTemp ? 'warn' : 'good',
					explanation: usingTemp
						? 'MySQL has to copy intermediate results into a temporary table before sorting them.'
						: 'MySQL sorts the matched rows after fetching them because no index matches the ORDER BY order.',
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
								title: `Add an index covering ORDER BY (${orderCols.join(', ')})`,
								reason: 'An index matching your WHERE and ORDER BY columns avoids an extra sort pass.',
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
				title: usingTemp ? 'Group rows using a temporary table' : 'Group & aggregate rows',
				operation: 'GROUP',
				severity: usingTemp ? 'warn' : 'good',
				explanation: usingTemp
					? 'Creates a temporary table to group rows together.'
					: 'Groups rows in order without needing a temporary table.',
				...(usingTemp ? { badges: ['Temp table'] } : {})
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
				title: 'Combine UNION results',
				operation: 'UNION',
				severity: 'good',
				explanation: 'Combines rows from each branch of the UNION.'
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

export async function explainQuery(
	workspace: WorkspaceData,
	req: ExplainQueryRequest
): Promise<DbExplainResult> {
	const startedAt = Date.now();
	const cleanSql = stripLeadingExplain(req.sql);
	if (!cleanSql) {
		throw new Error('SQL query cannot be empty.');
	}

	return withDbConnection(
		workspace,
		req.connectionId,
		async (session) => {
			const params = req.params ?? {};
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
