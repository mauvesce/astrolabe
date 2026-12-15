import { autocompletion } from '@codemirror/autocomplete';
import { MSSQL, MySQL, PostgreSQL, SQLite, StandardSQL, type SQLDialect } from '@codemirror/lang-sql';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { createSqlCompletionSource } from './completion-source';
import {
	computeInsertValuesHint,
	createInsertValuesTooltipExtension
} from './insert-values-tooltip';
import type { SqlDialectName, SqlSchemaCatalog } from './types';

export * from './types';
export { buildSqlSchemaCatalog, engineToSqlDialect, type BuildSqlCatalogOptions } from './catalog-builder';
export { tokenizeSql } from './tokenizer';
export { sliceActiveStatement, sliceAllStatements, type SlicedStatement } from './statement-slicer';
export { resolveStatementScope } from './scope-resolver';
export { analyzeCursorContext } from './context-analyzer';
export { computeSqlCompletions } from './completion-source';
export { computeInsertValuesHint, createInsertValuesTooltipExtension };
export { buildJoinOnCompletions } from './join-on-suggestions';

export const setSqlSchemaEffect = StateEffect.define<SqlSchemaCatalog>();

export const sqlSchemaField = StateField.define<SqlSchemaCatalog>({
	create: () => ({ dialect: 'sql', databases: {} }),
	update(value, tr) {
		for (const effect of tr.effects) {
			if (effect.is(setSqlSchemaEffect)) return effect.value;
		}
		return value;
	}
});

function resolveDialect(name: SqlDialectName): SQLDialect {
	switch (name) {
		case 'mysql':
			return MySQL;
		case 'postgresql':
			return PostgreSQL;
		case 'tsql':
			return MSSQL;
		case 'sqlite':
			return SQLite;
		default:
			return StandardSQL;
	}
}

/**
 * Plug into <CodeMirror language="text" extensions={createSqlIntelligenceExtension(catalog)} />
 * Update schema live later with: view.dispatch({ effects: setSqlSchemaEffect.of(nextCatalog) })
 */
export function createSqlIntelligenceExtension(initialCatalog: SqlSchemaCatalog): Extension {
	const dialect = resolveDialect(initialCatalog.dialect);

	return [
		sqlSchemaField.init(() => initialCatalog),
		dialect.language,
		autocompletion({
			override: [createSqlCompletionSource((ctx) => ctx.state.field(sqlSchemaField))]
		}),
		createInsertValuesTooltipExtension((state) => state.field(sqlSchemaField))
	];
}