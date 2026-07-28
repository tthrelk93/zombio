import { GAME_RULES } from '@zombio/contracts';

import { INITIAL_ZOMBIE_ALGORITHM, type ParticipantSnapshot, type RoundSnapshot } from './types';

export { GAME_RULES, INITIAL_ZOMBIE_ALGORITHM };

function compareStableParticipant(
  left: Pick<ParticipantSnapshot, 'participantId' | 'playerId'>,
  right: Pick<ParticipantSnapshot, 'participantId' | 'playerId'>,
): number {
  return (
    left.playerId.localeCompare(right.playerId) ||
    left.participantId.localeCompare(right.participantId)
  );
}

function seededFraction(seed: number): number {
  let value = (seed + 0x6d2b79f5) >>> 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
}

export function selectInitialZombie(
  participants: readonly Pick<ParticipantSnapshot, 'participantId' | 'playerId'>[],
  seed: number,
): string {
  assertSeed(seed);
  if (participants.length < GAME_RULES.minimumEligibleParticipants) {
    throw new RangeError(
      `Initial zombie selection requires at least ${GAME_RULES.minimumEligibleParticipants} participants`,
    );
  }
  const ordered = [...participants].sort(compareStableParticipant);
  const selected = ordered[Math.floor(seededFraction(seed) * ordered.length)];
  if (selected === undefined) {
    throw new Error('Initial zombie selection failed');
  }
  return selected.participantId;
}

export function activeSurvivorCount(state: RoundSnapshot): number {
  return state.participants.filter(
    (participant) =>
      participant.forfeitedAt === null &&
      (participant.state === 'survivor' || participant.state === 'infection_pending'),
  ).length;
}

export function chooseWinner(state: RoundSnapshot): ParticipantSnapshot | null {
  let winner: ParticipantSnapshot | null = null;
  for (const participant of state.participants) {
    if (participant.forfeitedAt !== null || participant.conversionSequence === null) {
      continue;
    }
    if (winner === null || participant.conversionSequence > (winner.conversionSequence ?? -1)) {
      winner = participant;
    }
  }
  return winner;
}

export function assertInstant(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative safe integer millisecond instant`);
  }
}

export function assertSeed(seed: number): void {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new TypeError('Selection seed must be a 32-bit unsigned integer');
  }
}

export function assertIdentifier(value: string, label: string): void {
  if (value.length === 0 || value.includes('\0')) {
    throw new TypeError(`${label} must be a non-empty string without NUL`);
  }
}
