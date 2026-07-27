import { REST_ROUTES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('location route canary', () => {
  it('keeps location samples on the transient round route', () => {
    expect(REST_ROUTES.submitLocation.path).toBe('/api/v1/rounds/:roundId/location-samples');
  });
});
