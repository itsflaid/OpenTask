/**
 * Child process for the race test: waits for a start time, then tries to claim one task.
 * argv: <db path> <agent name> <task id> <start epoch ms>
 * Prints a single JSON line with the outcome.
 */
import { Engine, agentActor } from '../../src/core/index.js';
import { openDb } from '../../src/db/open.js';

const [dbPath, name, taskId, startAt] = process.argv.slice(2) as [string, string, string, string];
const engine = new Engine(openDb(dbPath));
const actor = agentActor(name, 'opencode');

while (Date.now() < Number(startAt)) {
  /* spin until the shared start time so every process hits the database together */
}

try {
  const r = engine.claimTask(actor, Number(taskId), { files: [`work/${name}/**`] });
  console.log(JSON.stringify({ name, ok: true, epoch: r.claim.epoch }));
} catch (e) {
  console.log(JSON.stringify({ name, ok: false, code: (e as { code?: string }).code ?? 'UNKNOWN', message: (e as Error).message }));
}
