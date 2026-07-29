import type { z } from 'zod';

import type {
  GeneralInviteCreatedSchema,
  PublicRuntimeConfigurationSchema,
} from '@zombio/contracts';

export const OFFICE_PILOT_TEST_IDS = {
  administratorAccount: '00000001-0000-4000-8000-000000000001',
  backupAdministratorAccount: '00000001-0000-4000-8000-000000000002',
  round: '00000001-0000-4000-8000-000000000003',
  invitation: '00000001-0000-4000-8000-000000000004',
  survivor: '00000001-0000-4000-8000-000000000005',
  zombie: '00000001-0000-4000-8000-000000000006',
} as const;

export const OFFICE_PILOT_RUNTIME_CONFIGURATION = {
  apiBaseUrl: 'https://api.example.test/api/v1',
  deletionUrl: 'https://www.example.test/deletion',
  environment: 'pilot',
  joinUrl: 'https://www.example.test/join',
  minimumSupportedAppVersion: '0.2.0',
  privacyUrl: 'https://www.example.test/privacy',
  privacyVersion: 'privacy-2026-07',
  publicBaseUrl: 'https://www.example.test',
  safetyUrl: 'https://www.example.test/safety',
  schemaVersion: 1,
  supportUrl: 'https://www.example.test/support',
  termsUrl: 'https://www.example.test/terms',
  termsVersion: 'terms-2026-07',
} satisfies z.input<typeof PublicRuntimeConfigurationSchema>;

export const OFFICE_PILOT_GENERAL_INVITE = {
  code: 'office-pilot-invite-code-0001',
  createdAt: '2026-07-28T18:00:00.000Z',
  expiresAt: '2026-07-28T20:00:00.000Z',
  id: OFFICE_PILOT_TEST_IDS.invitation,
  maximumUses: 6,
  revokedAt: null,
  roundId: OFFICE_PILOT_TEST_IDS.round,
  shareUrl: 'https://www.example.test/join#office-pilot-invite-code-0001',
  useCount: 0,
} satisfies z.input<typeof GeneralInviteCreatedSchema>;
