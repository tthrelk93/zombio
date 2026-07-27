import { ADMIN_ROUTES } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('admin simulation integration canary', () => {
  it('collects the admin simulation contract filter', () => {
    expect(Object.values(ADMIN_ROUTES).length).toBeGreaterThan(0);
    expect(
      Object.values(ADMIN_ROUTES).every((route) => route.path.startsWith('/api/v1/admin')),
    ).toBe(true);
  });
});
