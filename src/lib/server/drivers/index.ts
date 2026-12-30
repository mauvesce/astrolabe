import * as i18n from '$lib/paraglide/messages';
import type { SqlEngine } from '$lib/types/workspace';
import { MysqlDriver } from './mysql';
import { PostgresDriver } from './postgres';
import { SqliteDriver } from './sqlite';
import type { SqlDriver } from './types';

const registry = new Map<SqlEngine, SqlDriver>();

export function registerSqlDriver(driver: SqlDriver): void {
	registry.set(driver.engine, driver);
}

export function hasSqlDriver(engine: SqlEngine): boolean {
	return registry.has(engine);
}

export function getSqlDriver(engine: SqlEngine): SqlDriver {
	const driver = registry.get(engine);
	if (!driver) {
		throw new Error(i18n.srv_db_no_driver({ engine }));
	}
	return driver;
}

export function assertSqlDriverAvailable(engine: SqlEngine): SqlDriver {
	return getSqlDriver(engine);
}

export function listSupportedEngines(): SqlEngine[] {
	return Array.from(registry.keys());
}

registerSqlDriver(new PostgresDriver());
registerSqlDriver(new MysqlDriver());
registerSqlDriver(new SqliteDriver());
