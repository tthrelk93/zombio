export { registerAccountRoutes } from './routes';
export {
  ADULT_ELIGIBILITY_PROOF_MAX_LIFETIME_MS,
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
  createAccountService,
  type AccountStore,
  type AccountServiceOptions,
  type AccountView,
  type AdultEligibilityVerifier,
  type ConsentSubmission,
  type CreateAccountInput,
  type CurrentConsentPolicy,
  type CreateAccountStoreResult,
  type DeviceRegistrationInput,
  type EligibilityDecision,
  type LegalAcceptanceSubmission,
  type PushTokenProtector,
} from './service';
