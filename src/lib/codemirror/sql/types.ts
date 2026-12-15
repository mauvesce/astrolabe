export type SqlDialectName = 'mysql' | 'postgresql' | 'sqlite' | 'tsql' | 'sql';

export interface SqlForeignKeyMeta {
	database?: string;
	table: string;
	column: string;
}

export interface SqlColumnMeta {
	name: string;
	type: string;
	nullable?: boolean;
	hasDefault?: boolean;
	isPrimaryKey?: boolean;
	foreignKey?: SqlForeignKeyMeta;
}

export interface SqlTableMeta {
	columns: SqlColumnMeta[];
}

export interface SqlSchemaCatalog {
	dialect: SqlDialectName;
	defaultDatabase?: string;
	/** Map of database/schema name -> table name -> metadata */
	databases: Record<string, Record<string, SqlTableMeta>>;
}

export type SqlTokenType =
	| 'word'
	| 'quoted'
	| 'number'
	| 'string'
	| 'dot'
	| 'comma'
	| 'semicolon'
	| 'lparen'
	| 'rparen'
	| 'operator';

export interface SqlToken {
	type: SqlTokenType;
	/** Unquoted value for identifiers/words, raw text otherwise */
	value: string;
	/** Exact slice from the source SQL */
	raw: string;
	from: number;
	to: number;
}

export interface CteDefinition {
	name: string;
	columns: SqlColumnMeta[];
}

export interface TableRef {
	kind: 'table' | 'cte' | 'subquery';
	database?: string;
	table: string;
	alias?: string;
	/** Synthesized columns for CTEs and derived subqueries */
	virtualColumns?: SqlColumnMeta[];
	from: number;
	to: number;
}

export interface ResolvedScope {
	tables: TableRef[];
	/** Lowercased alias or table name -> TableRef */
	byAlias: Map<string, TableRef>;
	/** Lowercased CTE name -> CteDefinition visible at the cursor */
	ctes: Map<string, CteDefinition>;
}

export type SqlClause =
	| 'SELECT'
	| 'WHERE'
	| 'ON'
	| 'GROUP_BY'
	| 'ORDER_BY'
	| 'HAVING'
	| 'SET'
	| 'UNKNOWN';

export type CursorContext =
	| {
			kind: 'DOT_QUALIFIED';
			/** e.g. ['u'] for `u.`, or ['mydb', 'users'] for `mydb.users.` */
			qualifiers: string[];
			from: number;
			prefix: string;
	  }
	| {
			kind: 'TABLE_POSITION';
			from: number;
			prefix: string;
	  }
	| {
			kind: 'INSERT_COLUMNS';
			database?: string;
			table: string;
			/** Column names already present inside `INSERT INTO tbl (...)` */
			usedColumns: string[];
			from: number;
			prefix: string;
	  }
	| {
			kind: 'INSERT_VALUES';
			database?: string;
			table: string;
			/** Explicit column list if provided, otherwise undefined (uses table schema order) */
			listedColumns?: string[];
			/** 0-based index of the current value slot inside `VALUES (...)` */
			valueIndex: number;
			from: number;
			prefix: string;
	  }
	| {
			kind: 'UPDATE_SET';
			database?: string;
			table: string;
			/** Column names already assigned in `SET col = ...` */
			usedColumns: string[];
			from: number;
			prefix: string;
	  }
	| {
			kind: 'COLUMN_POSITION';
			clause: SqlClause;
			from: number;
			prefix: string;
	  }
	| {
			kind: 'GENERAL';
			from: number;
			prefix: string;
	  };

export interface InsertValuesHint {
	table: string;
	database?: string;
	/** 0-based active parameter slot */
	activeIndex: number;
	columns: Array<{
		name: string;
		meta?: SqlColumnMeta;
	}>;
	/** True when the user has typed more values than target columns */
	overflow: boolean;
}