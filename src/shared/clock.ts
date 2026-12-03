/** Time source for the engine. Whole seconds since the Unix epoch. Tests inject a fake one. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = {
  now: () => Math.floor(Date.now() / 1000),
};
