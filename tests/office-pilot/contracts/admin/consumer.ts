import {
  ADMIN_ROUTES,
  AdminElevationTokenSchema,
  AdminPasskeyAuthenticationVerificationSchema,
  CreateGeneralInviteRequestSchema,
  RoundReadinessSchema,
} from '@zombio/contracts';

export const adminContractCanary = {
  elevation: AdminElevationTokenSchema,
  generalInvite: CreateGeneralInviteRequestSchema,
  passkeyVerification: AdminPasskeyAuthenticationVerificationSchema,
  readiness: RoundReadinessSchema,
  routes: ADMIN_ROUTES,
} as const;
