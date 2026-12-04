import type { AgentView, Engine, EventView, Summary, TaskView } from '../core/index.js';

/** Everything the board draws, read in one go. Reads only: the board never writes unless a person asks. */
export interface Snapshot {
  tasks: TaskView[];
  agents: AgentView[];
  events: EventView[];
  summary: Summary;
  /** Seconds, from the engine clock. */
  now: number;
}

const ACTIVITY_LIMIT = 80;

export function loadSnapshot(engine: Engine): Snapshot {
  return {
    tasks: engine.listTasks(),
    agents: engine.agents(),
    events: engine.events({ limit: ACTIVITY_LIMIT }),
    summary: engine.summary(),
    now: engine.clock.now(),
  };
}

/** "12", "OT-12" or "#12" to a task id. */
export function parseTaskRef(raw: string): number | null {
  const m = /^\s*(?:ot-|#)?(\d+)\s*$/i.exec(raw);
  return m ? Number(m[1]) : null;
}
