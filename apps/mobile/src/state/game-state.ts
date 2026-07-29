import {
  GAME_RULES,
  GeneralInviteCodeSchema,
  OfficePilotServerWebSocketMessageSchema,
  UuidSchema,
  type ParticipantState,
  type OfficePilotServerWebSocketMessage,
} from '@zombio/contracts';

import type { RoundState } from '../api';

export interface InfectionView {
  readonly attemptId: string;
  readonly deadline: string;
  readonly status: 'confirmed' | 'pending' | 'reversed';
}

export interface LiveRound {
  readonly finalStand: {
    readonly endsAt: string;
    readonly startedAt: string;
    readonly survivorPlayerId: string;
  } | null;
  readonly infection: InfectionView | null;
  readonly proximityExpiresAt: string | null;
  readonly proximityToken: string | null;
  readonly roundState: RoundState | null;
  readonly threatNearby: boolean;
}

export interface EligibilityView {
  readonly canInfect: boolean;
  readonly canReverse: boolean;
  readonly countdownEndsAt: string | null;
  readonly detail: string;
  readonly role: string;
}

export interface ParsedRoundInvite {
  readonly inviteCode: string | null;
  readonly roundId: string;
}

export interface PendingInviteLink {
  readonly inviteCode: string;
  readonly roundId: string | null;
}

export type RoundOutcome = 'infected' | 'no-winner' | 'ongoing' | 'winner';

export const EMPTY_LIVE_ROUND: LiveRound = {
  finalStand: null,
  infection: null,
  proximityExpiresAt: null,
  proximityToken: null,
  roundState: null,
  threatNearby: false,
};

function roleDescription(
  state: ParticipantState,
  live: LiveRound,
): Omit<EligibilityView, 'canInfect'> {
  switch (state) {
    case 'survivor':
      return {
        canReverse: false,
        countdownEndsAt: live.roundState?.self?.immunityEndsAt ?? null,
        detail: live.roundState?.self?.immunityEndsAt
          ? 'You reversed an infection and are temporarily immune.'
          : 'Stay aware of your surroundings. The app will warn you when a threat is nearby.',
        role: 'Survivor',
      };
    case 'infection_pending':
      return {
        canReverse: live.infection?.status === 'pending',
        countdownEndsAt: live.infection?.deadline ?? null,
        detail: 'Reverse before the server deadline or you will become a zombie.',
        role: 'Infection pending',
      };
    case 'zombie_incubating':
      return {
        canReverse: false,
        countdownEndsAt: live.roundState?.self?.incubationEndsAt ?? null,
        detail: 'Incubating zombies cannot infect anyone yet.',
        role: 'Zombie — incubating',
      };
    case 'zombie_active':
      return {
        canReverse: false,
        countdownEndsAt: null,
        detail: 'You can infect only when the server says an eligible survivor is nearby.',
        role: 'Zombie',
      };
  }
}

export function eligibilityFor(live: LiveRound, now = Date.now()): EligibilityView {
  const participant = live.roundState?.self;
  if (!participant) {
    return {
      canInfect: false,
      canReverse: false,
      countdownEndsAt: null,
      detail: 'Join this round to receive a role.',
      role: 'Observer',
    };
  }

  const role = roleDescription(participant.state, live);
  const hasCurrentTarget =
    live.proximityToken !== null &&
    live.proximityExpiresAt !== null &&
    Date.parse(live.proximityExpiresAt) > now;
  return {
    ...role,
    canInfect:
      live.roundState?.round.status === 'active' &&
      participant.state === 'zombie_active' &&
      hasCurrentTarget,
  };
}

export function roundOutcome(state: RoundState | null): RoundOutcome {
  if (!state || state.round.status !== 'completed') {
    return 'ongoing';
  }
  if (!state.winnerPlayerId) {
    return 'no-winner';
  }
  return state.self?.playerId === state.winnerPlayerId ? 'winner' : 'infected';
}

export function remainingSeconds(deadline: string | null, now = Date.now()): number | null {
  if (!deadline) {
    return null;
  }
  return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
}

export function hasRevisionGap(currentRevision: number | null, incomingRevision: number): boolean {
  return currentRevision !== null && incomingRevision > currentRevision + 1;
}

export function applyServerMessage(live: LiveRound, input: unknown): LiveRound {
  const message = OfficePilotServerWebSocketMessageSchema.parse(input);
  switch (message.type) {
    case 'connection.ready':
    case 'error':
      return live;
    case 'round.snapshot':
      if (
        live.roundState &&
        message.state.round.id === live.roundState.round.id &&
        message.state.revision < live.roundState.revision
      ) {
        return live;
      }
      return { ...live, roundState: message.state };
    case 'participant.changed': {
      if (!live.roundState || live.roundState.round.id !== message.roundId) {
        return live;
      }
      if (message.revision <= live.roundState.revision || !live.roundState.self) {
        return live;
      }
      return {
        ...live,
        roundState: {
          ...live.roundState,
          revision: message.revision,
          self: {
            ...live.roundState.self,
            state: message.state,
            immunityEndsAt: message.immunityEndsAt,
            incubationEndsAt: message.incubationEndsAt,
            revision: message.revision,
          },
        },
      };
    }
    case 'proximity.nearby':
      if (live.roundState && live.roundState.round.id !== message.roundId) {
        return live;
      }
      return {
        ...live,
        proximityExpiresAt: message.expiresAt,
        proximityToken: message.proximityToken,
        threatNearby: message.threat,
      };
    case 'infection.started':
    case 'infection.reversed':
    case 'infection.confirmed':
      if (live.roundState && live.roundState.round.id !== message.roundId) {
        return live;
      }
      return {
        ...live,
        infection: {
          attemptId: message.infectionAttemptId,
          deadline: message.reversalDeadline,
          status:
            message.type === 'infection.started'
              ? 'pending'
              : message.type === 'infection.reversed'
                ? 'reversed'
                : 'confirmed',
        },
      };
    case 'round.ended':
      if (!live.roundState || live.roundState.round.id !== message.roundId) {
        return live;
      }
      return {
        ...live,
        finalStand: null,
        proximityExpiresAt: null,
        proximityToken: null,
        threatNearby: false,
        roundState: {
          ...live.roundState,
          revision: message.revision,
          winnerPlayerId: message.winnerPlayerId,
          round: {
            ...live.roundState.round,
            endedAt: message.occurredAt,
            status: 'completed',
            winningSide: message.winningSide ?? null,
          },
        },
      };
    case 'round.final_stand_started':
      if (!live.roundState || live.roundState.round.id !== message.roundId) {
        return live;
      }
      return {
        ...live,
        finalStand: {
          endsAt: message.finalStandEndsAt,
          startedAt: message.finalStandStartedAt,
          survivorPlayerId: message.survivorPlayerId,
        },
        roundState: {
          ...live.roundState,
          revision: message.revision,
          round: {
            ...live.roundState.round,
            finalStandEndsAt: message.finalStandEndsAt,
            finalStandStartedAt: message.finalStandStartedAt,
            safetyEndsAt: message.safetyEndsAt,
          },
        },
      };
  }
}

export function expireProximityCapability(live: LiveRound, now = Date.now()): LiveRound {
  if (live.proximityExpiresAt === null || Date.parse(live.proximityExpiresAt) > now) {
    return live;
  }
  return {
    ...live,
    proximityExpiresAt: null,
    proximityToken: null,
    threatNearby: false,
  };
}

export function applyPolledProximityCapability(
  live: LiveRound,
  target: { readonly expiresAt: string; readonly proximityToken: string } | null,
): LiveRound {
  if (!target) {
    return expireProximityCapability(live);
  }
  return {
    ...live,
    proximityExpiresAt: target.expiresAt,
    proximityToken: target.proximityToken,
  };
}

export function messageRevision(message: OfficePilotServerWebSocketMessage): number | null {
  if (
    message.type === 'participant.changed' ||
    message.type === 'round.ended' ||
    message.type === 'round.snapshot' ||
    message.type === 'round.final_stand_started'
  ) {
    return message.type === 'round.snapshot' ? message.state.revision : message.revision;
  }
  return null;
}

export function parseRoundInvite(value: string): ParsedRoundInvite | null {
  const direct = UuidSchema.safeParse(value.trim());
  if (direct.success) {
    return { inviteCode: null, roundId: direct.data };
  }

  try {
    const url = new URL(value);
    const queryId = url.searchParams.get('roundId');
    const pathId = url.pathname.split('/').filter(Boolean).at(-1);
    const parsed = UuidSchema.safeParse(queryId ?? pathId);
    if (!parsed.success) {
      return null;
    }
    return {
      inviteCode: url.searchParams.get('inviteCode') ?? url.searchParams.get('code'),
      roundId: parsed.data,
    };
  } catch {
    return null;
  }
}

export function parseInviteRoundId(value: string): string | null {
  return parseRoundInvite(value)?.roundId ?? null;
}

export function parsePendingInviteLink(value: string): PendingInviteLink | null {
  const parsedRound = parseRoundInvite(value);
  if (parsedRound?.inviteCode) {
    const code = GeneralInviteCodeSchema.safeParse(parsedRound.inviteCode);
    return code.success ? { inviteCode: code.data, roundId: parsedRound.roundId } : null;
  }

  try {
    const url = new URL(value);
    const fragment = decodeURIComponent(url.hash.slice(1));
    const fragmentCode = fragment.includes('=')
      ? new URLSearchParams(fragment).get('code')
      : fragment;
    const code = GeneralInviteCodeSchema.safeParse(fragmentCode);
    if (!code.success) {
      return null;
    }
    const roundId = UuidSchema.safeParse(
      url.searchParams.get('roundId') ?? url.pathname.split('/').filter(Boolean).at(-1),
    );
    return { inviteCode: code.data, roundId: roundId.success ? roundId.data : null };
  } catch {
    return null;
  }
}

export const CLIENT_GAME_RULES = {
  incubationDurationMs: GAME_RULES.incubationDurationMs,
  immunityDurationMs: GAME_RULES.immunityDurationMs,
  reversalWindowMs: GAME_RULES.reversalWindowMs,
} as const;
