import { describe, expect, it } from 'vitest';

import {
  developmentToolsEnabled,
  redactSensitiveText,
  requireAuditReason,
  requireSimulationRound,
  type AdminRound,
  type AdminSession,
} from '../src/domain';

const session: AdminSession = {
  accessToken: 'a'.repeat(32),
  accessExpiresAt: '2026-07-26T00:00:00.000Z',
  administrator: {
    id: '00000001-0000-4000-8000-000000000001',
    email: 'admin@example.test',
    displayName: 'Test administrator',
    role: 'administrator',
  },
};

const developmentRound: AdminRound = {
  id: '00000001-0000-4000-8000-000000000002',
  name: 'Development round',
  status: 'active',
  environment: 'development',
  startsAt: '2026-07-25T00:00:00.000Z',
  endedAt: null,
  participantCount: 0,
  survivorCount: 0,
  zombieCount: 0,
  simulatedParticipantCount: 0,
  eventRevision: 0,
};

describe('development safety gate', () => {
  it('requires both development mode and the explicit tools flag', () => {
    expect(developmentToolsEnabled({ viteDevelopmentMode: true, toolsFlag: 'enabled' })).toBe(true);
    expect(developmentToolsEnabled({ viteDevelopmentMode: false, toolsFlag: 'enabled' })).toBe(
      false,
    );
    expect(developmentToolsEnabled({ viteDevelopmentMode: true, toolsFlag: undefined })).toBe(
      false,
    );
  });

  it('rejects simulation for production rounds', () => {
    expect(() =>
      requireSimulationRound(session, true, { ...developmentRound, environment: 'production' }),
    ).toThrow('non-development round');
  });

  it('rejects simulation when the explicit development gate is closed', () => {
    expect(() => requireSimulationRound(session, false, developmentRound)).toThrow(
      'outside the explicit development environment',
    );
  });
});

describe('operator safety inputs', () => {
  it('requires a nonblank audit reason and normalizes whitespace', () => {
    expect(requireAuditReason('  verified unsafe conduct  ')).toBe('verified unsafe conduct');
    expect(() => requireAuditReason('  ')).toThrow('audit reason is required');
  });

  it('redacts coordinate-like text before rendering it', () => {
    expect(redactSensitiveText('Seen at 47.62050, -122.34930 after sunset')).toBe(
      'Seen at [location redacted] after sunset',
    );
    expect(redactSensitiveText('latitude: 47.6205 longitude=-122.3493')).toBe(
      '[location redacted] [location redacted]',
    );
  });
});
