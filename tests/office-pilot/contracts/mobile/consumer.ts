import {
  GeneralInviteCodeSchema,
  LocationConsentInputSchema,
  PublicRuntimeConfigurationSchema,
  OfficePilotRoundSummarySchema,
} from '@zombio/contracts';

export const mobileContractCanary = {
  inviteCode: GeneralInviteCodeSchema,
  locationConsent: LocationConsentInputSchema,
  round: OfficePilotRoundSummarySchema,
  runtimeConfiguration: PublicRuntimeConfigurationSchema,
} as const;
