import { describe, expect, it } from 'vitest';

import { LOCATION_PRIVACY_BOUNDARY, RETENTION } from '../../packages/contracts/src/constants';

describe('policy project canary', () => {
  it('collects durable privacy boundaries', () => {
    expect(LOCATION_PRIVACY_BOUNDARY.durableStore).toBe('none');
    expect(RETENTION.securityAuditContent).toBe('redacted_metadata_only');
  });
});
