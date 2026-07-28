import {
  GeneralInviteCreatedSchema,
  PublicDeletionRequestReceiptSchema,
  PublicDeletionVerificationSchema,
  REST_ROUTES,
} from '@zombio/contracts';

export const publicContractCanary = {
  deletionReceipt: PublicDeletionRequestReceiptSchema,
  deletionVerification: PublicDeletionVerificationSchema,
  generalInvite: GeneralInviteCreatedSchema,
  routes: REST_ROUTES,
} as const;
