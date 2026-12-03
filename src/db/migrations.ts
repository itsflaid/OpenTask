/**
 * Ordered, append-only list of schema migrations. Never edit a released migration:
 * add a new one. Applied versions are tracked in PRAGMA user_version.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE agent (
  id         TEXT PRIMARY KEY,
  provider   TEXT NOT NULL,
  worktree   TEXT,
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);

CREATE TABLE task (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id        INTEGER REFERENCES task(id),
  title            TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL CHECK (status IN
                     ('draft','todo','in_progress','blocked','review','done','cancelled')),
  priority         INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 3),
  assignee_hint    TEXT,
  contract         TEXT NOT NULL DEFAULT '{}',
  verify_cmd       TEXT,
  blocked_reason   TEXT,
  contract_version INTEGER NOT NULL DEFAULT 1,
  created_by       TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX task_parent ON task(parent_id);
CREATE INDEX task_status ON task(status);

CREATE TABLE dependency (
  task_id       INTEGER NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  depends_on_id INTEGER NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on_id),
  CHECK (task_id <> depends_on_id)
);

CREATE TABLE claim (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id               INTEGER NOT NULL REFERENCES task(id),
  agent_id              TEXT NOT NULL REFERENCES agent(id),
  epoch                 INTEGER NOT NULL,
  acquired_at           INTEGER NOT NULL,
  lease_sec             INTEGER NOT NULL,
  lease_expires_at      INTEGER NOT NULL,
  last_touch_at         INTEGER NOT NULL,
  seen_contract_version INTEGER NOT NULL,
  worktree              TEXT,
  released_at           INTEGER,
  release_reason        TEXT CHECK (release_reason IN
                          ('released','handoff','expired','submitted','blocked','reassigned','cancelled'))
);
-- The database itself refuses a second active claim on the same task.
CREATE UNIQUE INDEX one_active_claim_per_task ON claim(task_id) WHERE released_at IS NULL;

CREATE TABLE claim_scope (
  claim_id INTEGER NOT NULL REFERENCES claim(id) ON DELETE CASCADE,
  pattern  TEXT NOT NULL,
  PRIMARY KEY (claim_id, pattern)
);

CREATE TABLE event (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL,
  task_id INTEGER,
  actor   TEXT NOT NULL,
  type    TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX event_task ON event(task_id, id);

INSERT INTO meta(key, value) VALUES ('created_with', '0.0.1');
`,
  },
  {
    version: 2,
    name: 'handoff',
    sql: `
ALTER TABLE claim ADD COLUMN contract_snapshot TEXT;

CREATE TABLE handoff (
  claim_id   INTEGER PRIMARY KEY REFERENCES claim(id) ON DELETE CASCADE,
  task_id    INTEGER NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  epoch      INTEGER NOT NULL,
  done       TEXT NOT NULL DEFAULT '',
  remaining  TEXT NOT NULL DEFAULT '',
  decisions  TEXT NOT NULL DEFAULT '[]',
  watch_out  TEXT NOT NULL DEFAULT '',
  files      TEXT NOT NULL DEFAULT '[]',
  verify     TEXT,
  branch     TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX handoff_task ON handoff(task_id);
`,
  },
  {
    version: 3,
    name: 'verify_evidence',
    sql: `
ALTER TABLE task ADD COLUMN evidence TEXT;
`,
  },
];
