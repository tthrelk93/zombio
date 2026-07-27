import { LOCATION_PRIVACY_BOUNDARY } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('location project canary', () => {
  it('collects the transient-storage privacy contract', () => {
    expect(LOCATION_PRIVACY_BOUNDARY.durableStore).toBe('none');
  });
});
