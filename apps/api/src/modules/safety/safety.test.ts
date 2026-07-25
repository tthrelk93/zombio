import { describe, expect, it } from 'vitest';

import {
  IncidentReportService,
  SafetyBlockService,
  redactAuditEvent,
  type AdminEnforcementRecord,
  type IncidentReportRecord,
  type ProximitySafetyRepositoryPort,
  type SafetyBlockRecord,
} from './index';

const NOW = new Date('2026-01-01T00:00:00.000Z');

class TestSafetyRepository implements ProximitySafetyRepositoryPort {
  reports = 0;
  blocks = 0;
  excluded = false;

  async createIncidentReport(): Promise<IncidentReportRecord> {
    this.reports += 1;
    return { reportId: 'report-1', receivedAt: NOW, replayed: false };
  }

  async createSafetyBlock(): Promise<SafetyBlockRecord> {
    this.blocks += 1;
    this.excluded = true;
    return { blockId: 'block-1', effectiveAt: NOW, created: true };
  }

  async hasCoEnrollmentExclusion(): Promise<boolean> {
    return this.excluded;
  }

  async applyAdminEnforcement(): Promise<AdminEnforcementRecord> {
    return { enforcementId: 'action-1', action: 'suspend', createdAt: NOW };
  }
}

describe('safety application services', () => {
  it('keeps an incident report separate from an immediate safety block', async () => {
    const repository = new TestSafetyRepository();
    const reports = new IncidentReportService(repository, { now: () => NOW });

    const receipt = await reports.report({
      principal: { accountId: 'account-1', playerId: 'player-1' },
      reportedPlayerId: 'player-2',
      roundId: null,
      category: 'harassment',
      description: 'Repeated unwanted contact',
      idempotencyKey: 'idempotency-key-0001',
    });

    expect(receipt).toEqual({ reportId: 'report-1', receivedAt: NOW.toISOString() });
    expect(repository.reports).toBe(1);
    expect(repository.blocks).toBe(0);
  });

  it('makes a safety block exclude co-enrollment and emit reporter forfeit', async () => {
    const repository = new TestSafetyRepository();
    const emitted: string[] = [];
    const blocks = new SafetyBlockService(
      repository,
      {
        emit: async (signal) => {
          emitted.push(signal.reason);
        },
      },
      { now: () => NOW },
    );

    const receipt = await blocks.block({
      principal: { accountId: 'account-1', playerId: 'player-1' },
      blockedPlayerId: 'player-2',
      requestId: 'request-1',
    });

    expect(receipt).toEqual({ accepted: true, effectiveAt: NOW.toISOString() });
    expect(await blocks.mayCoEnroll('player-1', 'player-2')).toBe(false);
    expect(emitted).toEqual(['safety_block']);
    expect(receipt).not.toHaveProperty('blockedPlayerId');
  });

  it('redacts actor, subject, and arbitrary context from admin audits', () => {
    const view = redactAuditEvent({
      id: 'audit-1',
      occurredAt: NOW,
      actorType: 'service',
      action: 'location.sample_rejected',
      subjectType: 'participant',
      requestId: 'request-1',
      outcome: 'rejected',
    });

    expect(view.actorId).toBeNull();
    expect(view.subjectId).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/latitude|longitude|accuracy|distance|connectivity/i);
  });
});
