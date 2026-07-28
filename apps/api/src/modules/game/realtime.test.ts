import { applyGameCommand, createRound } from '@zombio/game-engine';
import { describe, expect, it, vi } from 'vitest';

import { GameRealtimeHub } from './realtime';

const roundId = '10000000-0000-4000-8000-000000000001';
const participantA = '20000000-0000-4000-8000-000000000001';
const participantB = '20000000-0000-4000-8000-000000000002';
const participantC = '20000000-0000-4000-8000-000000000003';

describe('GameRealtimeHub', () => {
  it('broadcasts targetless infection state and scopes participant state to its owner', async () => {
    const initial = createRound({
      roundId,
      participants: [
        { participantId: participantA, playerId: '30000000-0000-4000-8000-000000000001' },
        { participantId: participantB, playerId: '30000000-0000-4000-8000-000000000002' },
        { participantId: participantC, playerId: '30000000-0000-4000-8000-000000000003' },
      ],
    });
    const started = applyGameCommand(initial, {
      type: 'round.start',
      at: 1_000,
      commandId: 'start',
      seed: 0,
    });
    const zombie = started.state.initialZombieParticipantId;
    const survivor = started.state.participants.find(
      ({ participantId }) => participantId !== zombie,
    )?.participantId;
    if (zombie === null || survivor === undefined) throw new Error('Round did not start');
    const infected = applyGameCommand(started.state, {
      type: 'infection.start',
      at: 2_000,
      commandId: 'infection',
      attemptId: '40000000-0000-4000-8000-000000000001',
      attackerParticipantId: zombie,
      targetParticipantId: survivor,
      proximityEvidenceId: '50000000-0000-4000-8000-000000000001',
    });
    const event = infected.events[0];
    if (event === undefined) throw new Error('Infection event was not emitted');

    const zombieSend = vi.fn();
    const survivorSend = vi.fn();
    const hub = new GameRealtimeHub();
    hub.subscribe(roundId, { participantId: zombie, send: zombieSend });
    hub.subscribe(roundId, { participantId: survivor, send: survivorSend });
    await hub.publish({
      kind: 'applied',
      rejectionReason: null,
      state: infected.state,
      events: [{ ...event, eventId: '60000000-0000-4000-8000-000000000001' }],
    });

    expect(zombieSend).toHaveBeenCalledTimes(1);
    expect(survivorSend).toHaveBeenCalledTimes(2);
    const broadcast = zombieSend.mock.calls[0]?.[0];
    expect(broadcast).toMatchObject({
      type: 'infection.started',
      infectionAttemptId: '40000000-0000-4000-8000-000000000001',
    });
    expect(broadcast).not.toHaveProperty('targetParticipantId');
    expect(survivorSend.mock.calls[1]?.[0]).toMatchObject({
      type: 'participant.changed',
      state: 'infection_pending',
    });
  });
});
