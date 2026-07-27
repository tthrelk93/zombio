import { GAME_RULES } from '@zombio/contracts';

import type { InvariantCollector } from './invariants';

type OracleState = 'survivor' | 'infection_pending' | 'zombie_incubating' | 'zombie_active';

interface InfectionAttempt {
  readonly attemptedAtMs: number;
  readonly reversalDeadlineMs: number;
  reversedAtMs: number | null;
  confirmedAtMs: number | null;
}

export class RuleOracle {
  state: OracleState = 'survivor';
  immunityEndsAtMs: number | null = null;
  incubationEndsAtMs: number | null = null;
  attempt: InfectionAttempt | null = null;

  startInfection(nowMs: number): boolean {
    if (
      this.state !== 'survivor' ||
      (this.immunityEndsAtMs !== null && nowMs < this.immunityEndsAtMs)
    ) {
      return false;
    }
    this.state = 'infection_pending';
    this.attempt = {
      attemptedAtMs: nowMs,
      reversalDeadlineMs: nowMs + GAME_RULES.reversalWindowMs,
      reversedAtMs: null,
      confirmedAtMs: null,
    };
    return true;
  }

  reverse(nowMs: number): boolean {
    if (
      this.state !== 'infection_pending' ||
      this.attempt === null ||
      nowMs > this.attempt.reversalDeadlineMs
    ) {
      return false;
    }
    this.attempt.reversedAtMs = nowMs;
    this.state = 'survivor';
    this.immunityEndsAtMs = nowMs + GAME_RULES.immunityDurationMs;
    return true;
  }

  advanceTo(nowMs: number): void {
    if (
      this.state === 'infection_pending' &&
      this.attempt !== null &&
      nowMs > this.attempt.reversalDeadlineMs
    ) {
      this.attempt.confirmedAtMs = this.attempt.reversalDeadlineMs;
      this.state = 'zombie_incubating';
      this.incubationEndsAtMs = this.attempt.reversalDeadlineMs + GAME_RULES.incubationDurationMs;
    }
    if (
      this.state === 'zombie_incubating' &&
      this.incubationEndsAtMs !== null &&
      nowMs >= this.incubationEndsAtMs
    ) {
      this.state = 'zombie_active';
    }
  }
}

export function assertTimerBoundaries(invariants: InvariantCollector): number {
  const startMs = Date.parse('2026-01-01T00:00:00.000Z');
  const reversed = new RuleOracle();
  invariants.check(
    reversed.startInfection(startMs),
    'rule-start-eligible',
    'An eligible survivor must enter a pending infection',
  );
  invariants.check(
    reversed.attempt?.reversalDeadlineMs === startMs + GAME_RULES.reversalWindowMs,
    'rule-reversal-deadline',
    'The reversal deadline must use the contract duration',
  );
  const acceptedAtMs = startMs + GAME_RULES.reversalWindowMs;
  invariants.check(
    reversed.reverse(acceptedAtMs),
    'rule-reversal-boundary',
    'A reversal at the deadline must be accepted',
  );
  invariants.check(
    reversed.immunityEndsAtMs === acceptedAtMs + GAME_RULES.immunityDurationMs,
    'rule-immunity-origin',
    'Immunity must begin when reversal is accepted',
  );
  invariants.check(
    !reversed.startInfection((reversed.immunityEndsAtMs as number) - 1),
    'rule-immunity-enforced',
    'A survivor must remain immune until the immunity deadline',
  );
  invariants.check(
    reversed.startInfection(reversed.immunityEndsAtMs as number),
    'rule-immunity-expiry',
    'A survivor must become eligible when immunity expires',
  );

  const confirmed = new RuleOracle();
  confirmed.startInfection(startMs);
  confirmed.advanceTo(startMs + GAME_RULES.reversalWindowMs + 1);
  invariants.check(
    confirmed.state === 'zombie_incubating',
    'rule-confirmation-timer',
    'An unreversed infection must become incubating after the deadline',
  );
  invariants.check(
    confirmed.incubationEndsAtMs ===
      startMs + GAME_RULES.reversalWindowMs + GAME_RULES.incubationDurationMs,
    'rule-incubation-origin',
    'Incubation must begin when infection is confirmed',
  );
  confirmed.advanceTo(confirmed.incubationEndsAtMs as number);
  invariants.check(
    confirmed.state === 'zombie_active',
    'rule-incubation-expiry',
    'An incubating zombie must activate at the incubation deadline',
  );
  invariants.check(
    !confirmed.reverse(startMs + GAME_RULES.reversalWindowMs + 1),
    'rule-late-reversal',
    'A reversal after confirmation must be rejected',
  );
  return 10;
}
