import { openDb } from '../../src/db/open.js';
import { Engine, type Clock } from '../../src/core/index.js';

export class FakeClock implements Clock {
  constructor(public t = 1_000_000) {}
  now(): number {
    return this.t;
  }
  advance(sec: number): void {
    this.t += sec;
  }
}

export function makeEngine(opts: { defaultLeaseSec?: number } = {}): { engine: Engine; clock: FakeClock } {
  const clock = new FakeClock();
  const engine = new Engine(openDb(':memory:'), { clock, ...opts });
  return { engine, clock };
}
