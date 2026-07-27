export { registerAccountRoutes } from './routes';
export {
  AdultEligibilityProofService,
  InMemoryEligibilityProofReplayGuard,
  type AdultEligibilityProofInput,
  type AdultEligibilityProofServiceOptions,
  type EligibilityProofReplayGuard,
  type IssuedAdultEligibilityProof,
} from './eligibility';
export {
  AccountService,
  AesGcmPushTokenProtector,
  type AccountStore,
  type AccountView,
  type AdultEligibilityVerifier,
  type ConsentSubmission,
  type CreateAccountInput,
  type CurrentConsentPolicy,
  type DeviceRegistrationInput,
  type EligibilityDecision,
  type PushTokenProtector,
} from './service';
