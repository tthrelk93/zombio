import {
  AdminCreateRoundRequestSchema,
  GAME_RULES,
  OfficePilotCreateAccountRequestSchema,
  PublicRuntimeConfigurationSchema,
  REST_ROUTES,
  RoundOutcomeSchema,
} from '@zombio/contracts';

export const serverContractCanary = {
  account: OfficePilotCreateAccountRequestSchema,
  createRound: AdminCreateRoundRequestSchema,
  finalStandDurationMs: GAME_RULES.finalStandDurationMs,
  outcome: RoundOutcomeSchema,
  runtimeConfiguration: PublicRuntimeConfigurationSchema,
  runtimeConfigurationPath: REST_ROUTES.runtimeConfiguration.path,
} as const;
