import type { AccountStatus } from '@zombio/contracts';

import { ApiModuleError } from './errors';

export interface AccountAccessState {
  readonly accountStatus: AccountStatus;
  readonly adultEligible: boolean;
  readonly currentConsent: boolean;
}

export class AuthorizationPolicy {
  assertAccountAccess(state: AccountAccessState): void {
    if (state.accountStatus !== 'active') {
      throw new ApiModuleError('ACCOUNT_DISABLED', 'The account is not active', 403);
    }
    if (!state.currentConsent) {
      throw new ApiModuleError('CONSENT_REQUIRED', 'Current consent is required', 403);
    }
  }

  assertAdultGameAccess(state: AccountAccessState): void {
    this.assertAccountAccess(state);
    if (!state.adultEligible) {
      throw new ApiModuleError('ACCOUNT_DISABLED', 'Adult eligibility is required', 403);
    }
  }

  assertSelf(principalAccountId: string, resourceAccountId: string): void {
    if (principalAccountId !== resourceAccountId) {
      throw new ApiModuleError('RESOURCE_NOT_FOUND', 'The resource was not found', 404);
    }
  }
}
