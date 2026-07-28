import { GAME_RULES } from '@zombio/contracts';
import { applyGameCommand, createRound } from '@zombio/game-engine';
import type { ProximityVerifier, TransientLocationStore } from '@zombio/location';
import { describe, expect, it, vi } from 'vitest';

import { GameRealtimeHub, gameStateDeadlines } from '../../../../src/modules/game';
import {
  PrivacySafeNearbyAlertSink,
  ProximityApplicationService,
} from '../../../../src/modules/location';
import {
  AesGcmPushTokenProtector,
  DeviceTokenService,
  InvalidExpoPushTokenError,
} from '../../../../src/modules/notifications';

const START = Date.parse('2026-07-28T16:00:00.000Z');
const roundId = '10000000-0000-4000-8000-000000000001';
const attackerParticipantId = '20000000-0000-4000-8000-000000000001';
const targetParticipantId = '20000000-0000-4000-8000-000000000002';

describe('office pilot game runtime integration', () => {
  it('derives every recoverable deadline from authoritative state', () => {
    let state = applyGameCommand(
      createRound({
        roundId,
        safetyEndsAt: START + GAME_RULES.maximumRoundDurationMs,
        participants: [
          {
            participantId: attackerParticipantId,
            playerId: '30000000-0000-4000-8000-000000000001',
          },
          { participantId: targetParticipantId, playerId: '30000000-0000-4000-8000-000000000002' },
          {
            participantId: '20000000-0000-4000-8000-000000000003',
            playerId: '30000000-0000-4000-8000-000000000003',
          },
        ],
      }),
      { type: 'round.start', commandId: 'start', at: START, seed: 0 },
    ).state;
    const zombie = state.initialZombieParticipantId!;
    const survivor = state.participants.find(({ participantId }) => participantId !== zombie)!;
    state = applyGameCommand(state, {
      type: 'infection.start',
      commandId: 'infection',
      at: START + 1,
      attemptId: '40000000-0000-4000-8000-000000000001',
      attackerParticipantId: zombie,
      targetParticipantId: survivor.participantId,
      proximityEvidenceId: '50000000-0000-4000-8000-000000000001',
    }).state;
    state = applyGameCommand(state, {
      type: 'time.advance',
      commandId: 'confirm',
      at: START + 1 + GAME_RULES.reversalWindowMs,
    }).state;

    const dueTimes = gameStateDeadlines(state).map(({ dueAt }) => dueAt.getTime());
    expect(dueTimes).toContain(START + GAME_RULES.maximumRoundDurationMs);
    expect(dueTimes).toContain(
      START + 1 + GAME_RULES.reversalWindowMs + GAME_RULES.incubationDurationMs,
    );
    expect(dueTimes).toContain(state.finalStandEndsAt);
  });

  it('delivers a nearby threat to only the target websocket and privacy-safe push port', async () => {
    const targetSend = vi.fn();
    const attackerSend = vi.fn();
    const realtime = new GameRealtimeHub();
    realtime.subscribe(roundId, { participantId: targetParticipantId, send: targetSend });
    realtime.subscribe(roundId, { participantId: attackerParticipantId, send: attackerSend });
    const enqueueNearbyAlert = vi.fn(async () => 1);
    const alerts = new PrivacySafeNearbyAlertSink(
      realtime,
      { enqueueNearbyAlert },
      () => '60000000-0000-4000-8000-000000000001',
    );
    const locations = {
      getRecent: async () => [],
    } as unknown as TransientLocationStore;
    const verifier: ProximityVerifier = {
      verify: () => ({
        verifiedWithinThreshold: true,
        reason: 'within_threshold',
        source: 'device_gps',
        observedAt: new Date(START),
        expiresAt: new Date(START + 60_000),
      }),
    };
    const recordCapability = vi.fn(async () => undefined);
    const proximity = new ProximityApplicationService(
      locations,
      verifier,
      { recordCapability, consumeCapability: async () => null },
      { claim: async () => true },
      alerts,
      { now: () => new Date(START) },
    );
    const capability = await proximity.issueCapability({
      roundId,
      attackerParticipantId,
      attackerPlayerId: '30000000-0000-4000-8000-000000000001',
      targetParticipantId,
      targetPlayerId: '30000000-0000-4000-8000-000000000002',
    });

    expect(Object.keys(capability).sort()).toEqual(['expiresAt', 'proximityToken']);
    expect(capability.proximityToken).toHaveLength(43);
    expect(attackerSend).not.toHaveBeenCalled();
    expect(targetSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'proximity.nearby',
        proximityToken: null,
        threat: true,
      }),
    );
    expect(targetSend.mock.calls[0]?.[0]).not.toHaveProperty('distance');
    expect(targetSend.mock.calls[0]?.[0]).not.toHaveProperty('playerId');
    expect(enqueueNearbyAlert).toHaveBeenCalledWith(
      expect.not.objectContaining({
        distance: expect.anything(),
        targetPlayerId: expect.anything(),
      }),
    );
  });

  it('rejects native provider tokens before persistence', async () => {
    const registerDeviceToken = vi.fn();
    const service = new DeviceTokenService(
      {
        hasActiveDeviceSession: async () => true,
        registerDeviceToken,
        removeDeviceToken: async () => false,
        removeAccountTokens: async () => 0,
        purgeTokensWithoutActiveSessions: async () => 0,
      },
      new AesGcmPushTokenProtector(new Uint8Array(32).fill(1)),
      () => new Date(START),
    );
    await expect(
      service.register({
        accountId: '70000000-0000-4000-8000-000000000001',
        deviceId: '80000000-0000-4000-8000-000000000001',
        platform: 'ios',
        pushToken: 'native-apns-token',
        appVersion: '1.0.0',
        locale: 'en-US',
        timeZone: 'America/Los_Angeles',
      }),
    ).rejects.toBeInstanceOf(InvalidExpoPushTokenError);
    expect(registerDeviceToken).not.toHaveBeenCalled();
  });
});
