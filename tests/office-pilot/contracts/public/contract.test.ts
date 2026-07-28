import { describe, expect, it } from 'vitest';

import { publicContractCanary } from './consumer';

describe('office-pilot public-client contract', () => {
  it('uses generic deletion receipts and fragment-capable share links', () => {
    expect(publicContractCanary.routes.requestPublicDeletion.authentication).toBe('none');
    expect(publicContractCanary.deletionReceipt.parse({ accepted: true })).toEqual({
      accepted: true,
    });
    const invite = publicContractCanary.generalInvite.parse({
      id: '00000001-0000-4000-8000-000000000001',
      roundId: '00000001-0000-4000-8000-000000000002',
      maximumUses: 6,
      useCount: 0,
      expiresAt: '2026-07-28T20:00:00.000Z',
      revokedAt: null,
      createdAt: '2026-07-28T18:00:00.000Z',
      code: 'invite-code-0123456789abcdef',
      shareUrl: 'https://www.example.test/join#invite-code-0123456789abcdef',
    });
    expect(new URL(invite.shareUrl).hash).toContain(invite.code);
  });
});
