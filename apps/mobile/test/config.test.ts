import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      extra: { apiUrl: 'https://api.zombio.test:8443/api/v1' },
    },
  },
}));

import config from '../app.config';
import {
  applyRuntimeConfiguration,
  isAppVersionSupported,
  isTrustedJoinUrl,
  resetRuntimeConfigurationForTests,
  resolveApiUrl,
} from '../src/config';

describe('mobile shell configuration', () => {
  it('keeps the native development-build and web export entry points configured', () => {
    expect(config.scheme).toBe('zombio');
    expect(config.extra?.requiresDevelopmentBuild).toBe(true);
    expect(config.web?.bundler).toBe('metro');
  });

  it('switches API requests to the validated public runtime configuration', () => {
    applyRuntimeConfiguration({
      apiBaseUrl: 'https://api.example.test/api/v1',
      deletionUrl: 'https://www.example.test/deletion',
      environment: 'pilot',
      joinUrl: 'https://www.example.test/join',
      minimumSupportedAppVersion: '0.2.0',
      privacyUrl: 'https://www.example.test/privacy',
      privacyVersion: 'privacy-2026-07',
      publicBaseUrl: 'https://www.example.test',
      safetyUrl: 'https://www.example.test/safety',
      schemaVersion: 1,
      supportUrl: 'https://www.example.test/support',
      termsUrl: 'https://www.example.test/terms',
      termsVersion: 'terms-2026-07',
    });
    expect(resolveApiUrl('/api/v1/me')).toBe('https://api.example.test/api/v1/me');
    expect(isAppVersionSupported('0.2.1', '0.2.0')).toBe(true);
    expect(isAppVersionSupported('0.1.9', '0.2.0')).toBe(false);
    expect(isTrustedJoinUrl('https://www.example.test/join#invite-code')).toBe(true);
    expect(isTrustedJoinUrl('https://phishing.example/join#invite-code')).toBe(false);
    resetRuntimeConfigurationForTests();
  });
});
