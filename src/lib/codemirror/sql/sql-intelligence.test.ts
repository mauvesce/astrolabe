import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import {
  computeSqlCompletions,
  createSqlIntelligenceExtension,
  resolveStatementScope,
  setSqlSchemaEffect,
  sliceActiveStatement,
  sqlSchemaField,
  tokenizeSql,
  computeInsertValuesHint,
  type SqlSchemaCatalog,
} from "./index";

const MOCK_CATALOG: SqlSchemaCatalog = {
  dialect: "mysql",
  defaultDatabase: "app_db",
  databases: {
    app_db: {
      users: {
        columns: [
          { name: "id", type: "bigint", isPrimaryKey: true, nullable: false },
          { name: "email", type: "varchar(255)", nullable: false },
          { name: "created_at", type: "timestamp", hasDefault: true },
        ],
      },
      orders: {
        columns: [
          { name: "id", type: "bigint", isPrimaryKey: true, nullable: false },
          {
            name: "user_id",
            type: "bigint",
            nullable: false,
            foreignKey: { table: "users", column: "id" },
          },
          { name: "total_cents", type: "int", nullable: false },
        ],
      },
    },
    analytics: {
      events: {
        columns: [
          { name: "event_id", type: "uuid", isPrimaryKey: true },
          { name: "payload", type: "jsonb" },
        ],
      },
    },
  },
};

/** Helper: marks cursor position with `|` inside the SQL string */
function completeAtCursor(sqlWithCursor: string, explicit = true) {
  const pos = sqlWithCursor.indexOf("|");
  if (pos === -1) throw new Error("Test SQL must contain a `|` cursor marker");
  const doc = sqlWithCursor.slice(0, pos) + sqlWithCursor.slice(pos + 1);
  return computeSqlCompletions(doc, pos, MOCK_CATALOG, explicit);
}

describe("Phase 1: SQL Intelligence Engine", () => {
  describe("statement slicing & tokenization", () => {
    it("ignores semicolons inside string literals and comments", () => {
      const doc = "SELECT 'a;b' FROM users; -- ; comment\nSELECT * FROM orders";
      const stmt = sliceActiveStatement(doc, doc.length);
      expect(stmt.text.trim()).toContain("SELECT * FROM orders");
      expect(stmt.text).not.toContain("'a;b'");
    });

    it("handles backtick and double-quoted identifiers without crashing on unclosed quotes", () => {
      const { tokens } = tokenizeSql(
        'SELECT `u`.`email` FROM `app_db`.`users` u WHERE "x',
      );
      expect(
        tokens.some((t) => t.type === "quoted" && t.value === "email"),
      ).toBe(true);
      expect(
        tokens.some((t) => t.type === "quoted" && t.value === "app_db"),
      ).toBe(true);
    });
  });

  describe("scope resolution (including broken mid-edit SQL)", () => {
    it("resolves FROM, JOIN, aliases, and db.table even when SELECT is incomplete", () => {
      const sql = "SELECT u. FROM app_db.users u INNER JOIN orders AS o ON ";
      const { tokens } = tokenizeSql(sql);
      const scope = resolveStatementScope(tokens);

      expect(scope.tables).toHaveLength(2);
      expect(scope.byAlias.get("u")).toMatchObject({
        database: "app_db",
        table: "users",
        alias: "u",
      });
      expect(scope.byAlias.get("o")).toMatchObject({
        table: "orders",
        alias: "o",
      });
    });

    it("does not treat SQL keywords as table aliases", () => {
      const sql = "SELECT * FROM users WHERE id = 1";
      const { tokens } = tokenizeSql(sql);
      const scope = resolveStatementScope(tokens);

      expect(scope.tables).toHaveLength(1);
      expect(scope.tables[0].alias).toBeUndefined();
      expect(scope.byAlias.has("where")).toBe(false);
    });

    it("resolves comma-separated tables in FROM", () => {
      const sql = "SELECT * FROM users u, orders o WHERE ";
      const { tokens } = tokenizeSql(sql);
      const scope = resolveStatementScope(tokens);

      expect(scope.byAlias.get("u")?.table).toBe("users");
      expect(scope.byAlias.get("o")?.table).toBe("orders");
    });
  });

  describe("completions", () => {
    it("suggests defaultDatabase tables, databases, and cross-db tables after FROM", () => {
      const res = completeAtCursor("SELECT * FROM |");
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels).toContain("users");
      expect(labels).toContain("orders");
      expect(labels).toContain("app_db");
      expect(labels).toContain("analytics");
      expect(labels).toContain("analytics.events");
    });

    it("suggests tables of a database after `db.`", () => {
      const res = completeAtCursor("SELECT * FROM analytics.|", false);
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels).toEqual(["events"]);
    });

    it("suggests only the aliased table columns after `u.` even when query is incomplete", () => {
      const res = completeAtCursor(
        "SELECT u.| FROM users u JOIN orders o ON u.id = o.user_id",
        false,
      );
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels).toEqual(["id", "email", "created_at"]);
    });

    it("suggests columns after `db.table.`", () => {
      const res = completeAtCursor(
        "SELECT analytics.events.| FROM analytics.events",
        false,
      );
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels).toEqual(["event_id", "payload"]);
    });

    it("suggests columns from all in-scope tables in WHERE / SELECT / ORDER BY", () => {
      const res = completeAtCursor(
        "SELECT * FROM users u JOIN orders o ON u.id = o.user_id WHERE |",
      );
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels).toContain("email");
      expect(labels).toContain("total_cents");
      expect(labels).toContain("u");
      expect(labels).toContain("o");
    });

    it("passively triggers zero-prefix suggestions after FROM, SELECT, WHERE, ON, AND, and commas", () => {
      const fromRes = completeAtCursor("SELECT * FROM |", false);
      expect(fromRes?.options.map((o) => o.label)).toContain("users");

      const whereRes = completeAtCursor(
        "SELECT * FROM users u JOIN orders o ON u.id = o.user_id WHERE |",
        false,
      );
      const whereLabels = whereRes?.options.map((o) => o.label) ?? [];
      expect(whereLabels).toContain("email");
      expect(whereLabels).toContain("total_cents");

      const selectRes = completeAtCursor(
        "SELECT | FROM users u JOIN orders o ON u.id = o.user_id",
        false,
      );
      expect(selectRes?.options.map((o) => o.label)).toContain("email");

      const andRes = completeAtCursor(
        "SELECT * FROM users u WHERE u.id = 1 AND |",
        false,
      );
      expect(andRes?.options.map((o) => o.label)).toContain("email");

      // Does not passively pop up at the end of a completed expression
      expect(
        completeAtCursor("SELECT * FROM users u WHERE u.id = 1 |", false),
      ).toBeNull();
    });

    it("prepends alias or table name on column apply when multiple tables are in scope", () => {
      const multiAliased = completeAtCursor(
        "SELECT * FROM users u JOIN orders o ON u.id = o.user_id WHERE |",
        false,
      );
      expect(
        multiAliased?.options.find((o) => o.label === "email")?.apply,
      ).toBe("u.email");
      expect(
        multiAliased?.options.find((o) => o.label === "total_cents")?.apply,
      ).toBe("o.total_cents");

      const multiUnaliased = completeAtCursor(
        "SELECT * FROM users JOIN orders ON users.id = orders.user_id WHERE |",
        false,
      );
      expect(
        multiUnaliased?.options.find((o) => o.label === "email")?.apply,
      ).toBe("users.email");
      expect(
        multiUnaliased?.options.find((o) => o.label === "total_cents")?.apply,
      ).toBe("orders.total_cents");

      // Single table should not qualify
      const single = completeAtCursor("SELECT * FROM users WHERE |", false);
      expect(
        single?.options.find((o) => o.label === "email")?.apply,
      ).toBeUndefined();

      // Dot-qualified should not double-qualify
      const dot = completeAtCursor(
        "SELECT u.| FROM users u JOIN orders o ON u.id = o.user_id",
        false,
      );
      expect(
        dot?.options.find((o) => o.label === "email")?.apply,
      ).toBeUndefined();
    });

    it("suppresses completions inside string literals and comments", () => {
      expect(completeAtCursor("SELECT 'u.|' FROM users u")).toBeNull();
      expect(completeAtCursor("SELECT * FROM users u -- u.|")).toBeNull();
    });
  });

  describe("CodeMirror EditorState integration", () => {
    it("updates schema catalog live via setSqlSchemaEffect without reconfiguring", () => {
      const state = EditorState.create({
        doc: "SELECT * FROM ",
        extensions: [createSqlIntelligenceExtension(MOCK_CATALOG)],
      });

      expect(state.field(sqlSchemaField).defaultDatabase).toBe("app_db");

      const nextCatalog: SqlSchemaCatalog = {
        dialect: "postgresql",
        defaultDatabase: "public",
        databases: {
          public: { accounts: { columns: [{ name: "id", type: "int" }] } },
        },
      };
      const nextState = state.update({
        effects: setSqlSchemaEffect.of(nextCatalog),
      }).state;

      expect(nextState.field(sqlSchemaField).defaultDatabase).toBe("public");
      expect(
        Object.keys(nextState.field(sqlSchemaField).databases.public),
      ).toEqual(["accounts"]);
    });
  });
});

describe("Phase 2: Subqueries & CTEs", () => {
  describe("derived tables (FROM / JOIN subqueries)", () => {
    it("completes aliased and unaliased projected columns from a FROM subquery", () => {
      const res = completeAtCursor(
        "SELECT sub.| FROM (SELECT id, total_cents AS total, COUNT(*) order_count FROM orders) sub",
        false,
      );
      const labels = res?.options.map((o) => o.label) ?? [];
      const totalOpt = res?.options.find((o) => o.label === "total");

      expect(labels).toEqual(["id", "total", "order_count"]);
      expect(totalOpt?.detail).toContain("int");
    });

    it("expands SELECT * and alias.* inside derived subqueries", () => {
      const resStar = completeAtCursor(
        "SELECT s.| FROM (SELECT * FROM users) s",
        false,
      );
      expect(resStar?.options.map((o) => o.label)).toEqual([
        "id",
        "email",
        "created_at",
      ]);

      const resQualStar = completeAtCursor(
        "SELECT s.| FROM (SELECT o.*, u.email AS buyer_email FROM orders o JOIN users u ON o.user_id = u.id) s",
        false,
      );
      expect(resQualStar?.options.map((o) => o.label)).toEqual([
        "id",
        "user_id",
        "total_cents",
        "buyer_email",
      ]);
    });

    it("resolves JOINed derived tables alongside regular tables", () => {
      const res = completeAtCursor(
        "SELECT u.email, agg.| FROM users u JOIN (SELECT user_id, SUM(total_cents) AS lifetime_spend FROM orders GROUP BY user_id) agg ON agg.user_id = u.id",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual([
        "user_id",
        "lifetime_spend",
      ]);
    });

    it("resolves nested subqueries", () => {
      const res = completeAtCursor(
        "SELECT outer_s.| FROM (SELECT inner_s.total FROM (SELECT total_cents AS total FROM orders) inner_s) outer_s",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual(["total"]);
    });
  });

  describe("CTEs (WITH ... AS)", () => {
    it("suggests CTE names in FROM/JOIN table positions", () => {
      const res = completeAtCursor(
        "WITH active_users AS (SELECT id, email FROM users) SELECT * FROM |",
      );
      const labels = res?.options.map((o) => o.label) ?? [];

      expect(labels[0]).toBe("active_users");
      expect(res?.options[0].detail).toBe("CTE");
    });

    it("completes CTE columns via CTE name or alias", () => {
      const res = completeAtCursor(
        "WITH active_users AS (SELECT id, email AS contact FROM users) SELECT au.| FROM active_users au",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual(["id", "contact"]);
    });

    it("resolves chained CTEs where cte2 selects from cte1", () => {
      const res = completeAtCursor(
        "WITH base AS (SELECT id, email FROM users), enriched AS (SELECT b.email AS user_email FROM base b) SELECT e.| FROM enriched e",
        false,
      );
      const opt = res?.options.find((o) => o.label === "user_email");
      expect(res?.options.map((o) => o.label)).toEqual(["user_email"]);
      expect(opt?.detail).toContain("varchar(255)");
    });

    it("respects explicit CTE column lists", () => {
      const res = completeAtCursor(
        "WITH summary (uid, spend) AS (SELECT user_id, SUM(total_cents) FROM orders GROUP BY user_id) SELECT s.| FROM summary s",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual(["uid", "spend"]);
    });
  });

  describe("cursor-aware inner & correlated subqueries", () => {
    it("uses inner scope when cursor is inside a derived subquery (even if unclosed)", () => {
      const res = completeAtCursor(
        "SELECT * FROM (SELECT o.| FROM orders o",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual([
        "id",
        "user_id",
        "total_cents",
      ]);
    });

    it("uses CTE body scope and prior CTEs when cursor is inside a CTE", () => {
      const res = completeAtCursor(
        "WITH first_cte AS (SELECT id FROM users), second_cte AS (SELECT fc.| FROM first_cte fc) SELECT * FROM second_cte",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual(["id"]);
    });

    it("supports outer table aliases inside correlated WHERE subqueries", () => {
      const res = completeAtCursor(
        "SELECT * FROM users u WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.|)",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual([
        "id",
        "email",
        "created_at",
      ]);
    });
  });
});

function hintAtCursor(sqlWithCursor: string) {
  const pos = sqlWithCursor.indexOf("|");
  if (pos === -1) throw new Error("Test SQL must contain a `|` cursor marker");
  const doc = sqlWithCursor.slice(0, pos) + sqlWithCursor.slice(pos + 1);
  return computeInsertValuesHint(doc, pos, MOCK_CATALOG);
}

describe("Phase 3: INSERT & UPDATE Intelligence", () => {
  describe("INSERT column tracking", () => {
    it("marks already-populated columns and boosts unpopulated required columns", () => {
      const res = completeAtCursor("INSERT INTO users (created_at, |)");
      const opts = res?.options ?? [];

      const emailOpt = opts.find((o) => o.label === "email");
      const createdOpt = opts.find((o) => o.label === "created_at");
      const idOpt = opts.find((o) => o.label === "id");

      expect(emailOpt?.detail).toContain("required");
      expect(emailOpt?.boost).toBeGreaterThan(idOpt?.boost ?? 0);
      expect(createdOpt?.detail).toContain("populated");
      expect(createdOpt?.boost).toBeLessThan(0);
    });

    it("does not treat the partially typed column under the cursor as already populated", () => {
      const res = completeAtCursor("INSERT INTO users (id, em|)");
      const emailOpt = res?.options.find((o) => o.label === "email");
      const idOpt = res?.options.find((o) => o.label === "id");

      expect(emailOpt?.detail).not.toContain("populated");
      expect(idOpt?.detail).toContain("populated");
    });

    it("supports database-qualified INSERT targets", () => {
      const res = completeAtCursor(
        "INSERT INTO analytics.events (event_id, |)",
      );
      const eventIdOpt = res?.options.find((o) => o.label === "event_id");
      const payloadOpt = res?.options.find((o) => o.label === "payload");

      expect(eventIdOpt?.detail).toContain("populated");
      expect(payloadOpt?.detail).not.toContain("populated");
    });
  });

  describe("INSERT VALUES positional hints & completions", () => {
    it("tracks active column by comma position for explicit column lists", () => {
      const hint = hintAtCursor(
        "INSERT INTO users (email, created_at) VALUES ('a@b.com', |)",
      );

      expect(hint).not.toBeNull();
      expect(hint?.activeIndex).toBe(1);
      expect(hint?.columns[1].name).toBe("created_at");
      expect(hint?.columns[1].meta?.hasDefault).toBe(true);
      expect(hint?.overflow).toBe(false);
    });

    it("handles multi-row VALUES and ignores commas inside nested function calls", () => {
      const hint = hintAtCursor(
        "INSERT INTO orders (user_id, total_cents) VALUES (1, 500), (COALESCE(NULL, 2), |)",
      );

      expect(hint?.activeIndex).toBe(1);
      expect(hint?.columns[1].name).toBe("total_cents");
      expect(hint?.columns[1].meta?.type).toBe("int");
    });

    it("falls back to schema column order when INSERT omits the column list", () => {
      const hint = hintAtCursor("INSERT INTO users VALUES (1, 'a@b.com', |)");

      expect(hint?.activeIndex).toBe(2);
      expect(hint?.columns[2].name).toBe("created_at");
    });

    it("flags overflow when more values are typed than target columns", () => {
      const hint = hintAtCursor(
        "INSERT INTO users (email) VALUES ('a@b.com', |)",
      );

      expect(hint?.overflow).toBe(true);
      expect(hint?.activeIndex).toBe(1);
    });

    it("boosts DEFAULT for columns with a default inside VALUES", () => {
      const res = completeAtCursor(
        "INSERT INTO users (email, created_at) VALUES ('a@b.com', |)",
      );
      const defaultOpt = res?.options.find((o) => o.label === "DEFAULT");

      expect(defaultOpt?.boost).toBe(95);
      expect(defaultOpt?.detail).toContain("created_at");
    });

    it("defers to subquery completion for nested SELECT inside VALUES", () => {
      const res = completeAtCursor(
        "INSERT INTO orders (user_id) VALUES ((SELECT u.| FROM users u))",
        false,
      );
      expect(res?.options.map((o) => o.label)).toEqual([
        "id",
        "email",
        "created_at",
      ]);
    });
  });

  describe("UPDATE ... SET tracking", () => {
    it("marks already-assigned columns in SET and keeps remaining columns boosted", () => {
      const res = completeAtCursor(
        "UPDATE users SET email = 'new@test.com', |",
      );
      const emailOpt = res?.options.find((o) => o.label === "email");
      const createdOpt = res?.options.find((o) => o.label === "created_at");

      expect(emailOpt?.detail).toContain("populated");
      expect(emailOpt?.boost).toBeLessThan(0);
      expect(createdOpt?.detail).not.toContain("populated");
      expect(createdOpt?.boost).toBeGreaterThan(0);
    });

    it("switches back to normal column/expression completion on RHS of `=` and in WHERE", () => {
      const rhs = completeAtCursor("UPDATE users SET email = |");
      expect(
        rhs?.options.some((o) => o.label === "SELECT" || o.label === "CASE"),
      ).toBe(true);

      const whereRes = completeAtCursor("UPDATE users SET email = 'a' WHERE |");
      expect(whereRes?.options.map((o) => o.label)).toContain("id");
    });
  });
});

it("updates active column while cursor is inside or right after string literals", () => {
  const first = hintAtCursor(
    "INSERT INTO users (email, created_at) VALUES ('a@b|', '2026-01-01')",
  );
  const afterFirst = hintAtCursor(
    "INSERT INTO users (email, created_at) VALUES ('a@b'|, '2026-01-01')",
  );
  const second = hintAtCursor(
    "INSERT INTO users (email, created_at) VALUES ('a@b', '2026-01|')",
  );
  const unclosedSecond = hintAtCursor(
    "INSERT INTO users (email, created_at) VALUES ('a@b', '2026-01|",
  );

  expect(first?.activeIndex).toBe(0);
  expect(afterFirst?.activeIndex).toBe(0);
  expect(second?.activeIndex).toBe(1);
  expect(unclosedSecond?.activeIndex).toBe(1);
});

describe("Phase 4: Foreign-Key JOIN ... ON Smarts", () => {
  const FK_CATALOG: SqlSchemaCatalog = {
    dialect: "mysql",
    defaultDatabase: "app_db",
    databases: {
      app_db: {
        ...MOCK_CATALOG.databases.app_db,
        order_items: {
          columns: [
            { name: "id", type: "bigint", isPrimaryKey: true },
            {
              name: "order_id",
              type: "bigint",
              foreignKey: { table: "orders", column: "id" },
            },
            { name: "sku", type: "varchar(64)" },
          ],
        },
        employees: {
          columns: [
            { name: "id", type: "bigint", isPrimaryKey: true },
            {
              name: "manager_id",
              type: "bigint",
              foreignKey: { table: "employees", column: "id" },
            },
          ],
        },
      },
      analytics: MOCK_CATALOG.databases.analytics,
    },
  };

  function completeFkAtCursor(sqlWithCursor: string, explicit = true) {
    const pos = sqlWithCursor.indexOf("|");
    if (pos === -1)
      throw new Error("Test SQL must contain a `|` cursor marker");
    const doc = sqlWithCursor.slice(0, pos) + sqlWithCursor.slice(pos + 1);
    return computeSqlCompletions(doc, pos, FK_CATALOG, explicit);
  }

  it("suggests child -> parent FK predicate on JOIN ... ON", () => {
    const res = completeFkAtCursor("SELECT * FROM users u JOIN orders o ON |");
    const top = res?.options[0];

    expect(top?.label).toBe("o.user_id = u.id");
    expect(top?.boost).toBe(99);
  });

  it("suggests parent -> child FK predicate when parent is joined second", () => {
    const res = completeFkAtCursor("SELECT * FROM orders o JOIN users u ON |");
    const top = res?.options[0];

    expect(top?.label).toBe("u.id = o.user_id");
    expect(top?.boost).toBe(98);
  });

  it("prioritizes the most recently joined table in multi-join chains", () => {
    const res = completeFkAtCursor(
      "SELECT * FROM users u JOIN orders o ON u.id = o.user_id JOIN order_items oi ON |",
    );
    const fkLabels = (res?.options ?? [])
      .filter((o) => o.type === "interface")
      .map((o) => o.label);

    expect(fkLabels).toEqual(["oi.order_id = o.id"]);
  });

  it("scopes to tables before the cursor when later JOINs exist", () => {
    const res = completeFkAtCursor(
      "SELECT * FROM users u JOIN orders o ON | JOIN order_items oi ON oi.order_id = o.id",
    );
    const fkLabels = (res?.options ?? [])
      .filter((o) => o.type === "interface")
      .map((o) => o.label);

    expect(fkLabels).toEqual(["o.user_id = u.id"]);
  });

  it("suggests matching FK counterpart on the RHS of `=` inside ON", () => {
    const forward = completeFkAtCursor(
      "SELECT * FROM users u JOIN orders o ON o.user_id = |",
    );
    expect(forward?.options[0]?.label).toBe("u.id");
    expect(forward?.options[0]?.boost).toBe(99);

    const reverse = completeFkAtCursor(
      "SELECT * FROM users u JOIN orders o ON u.id = |",
    );
    expect(reverse?.options[0]?.label).toBe("o.user_id");
    expect(reverse?.options[0]?.boost).toBe(99);
  });

  it("handles self-joins using distinct aliases", () => {
    const res = completeFkAtCursor(
      "SELECT * FROM employees e JOIN employees mgr ON |",
    );
    const fkLabels = (res?.options ?? [])
      .filter((o) => o.type === "interface")
      .map((o) => o.label);

    expect(fkLabels).toContain("mgr.manager_id = e.id");
    expect(fkLabels).toContain("mgr.id = e.manager_id");
  });
});
