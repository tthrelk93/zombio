import {
  FinalStandStartedPushSchema,
  OfficePilotDeviceRegistrationRequestSchema,
  OfficePilotPushPayloadSchema,
  OfficePilotServerWebSocketMessageSchema,
  RoundFinalStandStartedMessageSchema,
} from '@zombio/contracts';

export const notificationContractCanary = {
  finalStandPush: FinalStandStartedPushSchema,
  deviceRegistration: OfficePilotDeviceRegistrationRequestSchema,
  finalStandSocket: RoundFinalStandStartedMessageSchema,
  push: OfficePilotPushPayloadSchema,
  socket: OfficePilotServerWebSocketMessageSchema,
} as const;
