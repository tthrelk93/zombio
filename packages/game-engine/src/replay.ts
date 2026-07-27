import { reduceRoundEvent } from './reducer';
import { assertRoundInvariants } from './state';
import type { GameEvent, RoundSnapshot } from './types';

export function replayRound(initial: RoundSnapshot, events: readonly GameEvent[]): RoundSnapshot {
  if (initial.revision !== 0 || initial.status !== 'scheduled') {
    throw new TypeError('Replay requires an untouched scheduled round snapshot');
  }
  const replayed = events.reduce(reduceRoundEvent, initial);
  assertRoundInvariants(replayed);
  return replayed;
}
