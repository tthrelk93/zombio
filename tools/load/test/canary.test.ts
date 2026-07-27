import { API_BASE_PATH } from '@zombio/contracts';
import { describe, expect, it } from 'vitest';

describe('load project canary', () => {
  it('collects the versioned API target', () => {
    expect(API_BASE_PATH).toBe('/api/v1');
  });
});
