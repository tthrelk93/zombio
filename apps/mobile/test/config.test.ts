import { describe, expect, it } from 'vitest';

import config from '../app.config';

describe('mobile shell configuration', () => {
  it('keeps the native development-build and web export entry points configured', () => {
    expect(config.scheme).toBe('zombio');
    expect(config.extra?.requiresDevelopmentBuild).toBe(true);
    expect(config.web?.bundler).toBe('metro');
  });
});
