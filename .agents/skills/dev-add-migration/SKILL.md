---
name: dev-add-migration
description: Add a schema change to OpenTask's SQLite database. Use whenever a table, column, index or constraint changes.
---

# Adding a migration

The schema is a list in `src/db/migrations.ts`. Applied versions are tracked in `PRAGMA user_version`. The list is append-only.

## Steps

1. Append a new entry with the next integer `version`, a short `name`, and `sql`. Never edit an existing entry, even to fix a typo: databases already at that version will not run it again.
2. Write SQL that works on a database holding real data. Adding a `NOT NULL` column needs a `DEFAULT`. Changing a `CHECK` constraint means recreating the table (SQLite cannot alter it): create the new table, copy rows, drop the old one, rename, recreate indexes.
3. Do not put `BEGIN` or `COMMIT` in the SQL. `migrate()` already runs all pending migrations in one write transaction and bumps `user_version`.
4. If a status was added, also update `TASK_STATUSES` in `src/core/types.ts`, `TRANSITIONS` in `src/core/transitions.ts` and `docs/DOMAIN-MODEL.md`.
5. Add a test in `tests/migrations.test.ts`: build a database at the previous version with a few rows (apply the earlier migrations only), run `migrate`, and assert the rows survived and the new shape works.
6. Run `pnpm check`.

## Why strict

Two processes can start at once, and old versions of opentask may open a new database. `migrate()` re-reads `user_version` under the write lock so only one process migrates, and it refuses (`E_SCHEMA_TOO_NEW`) a database written by a newer version instead of guessing. Do not weaken either.

## Do not

- Do not drop a column that older versions read, without a release in between.
- Do not store data you can derive. `ready` is computed, not stored, and stays that way.
