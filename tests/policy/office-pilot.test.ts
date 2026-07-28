import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RETENTION } from '../../packages/contracts/src/constants';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf8');
}

describe('office-pilot consent and deletion policy', () => {
  it('keeps location consent separate from legal account access', () => {
    const accountService = read('apps/api/src/modules/accounts/service.ts');
    const accountRepository = read('packages/database/src/repositories/account-lifecycle.ts');
    const accountRoutes = read('apps/api/src/modules/accounts/routes.ts');

    expect(accountService).toContain('locationConsent: { readonly acceptedAt: string } | null');
    expect(accountRoutes).toContain('OfficePilotCreateAccountRequestSchema');
    expect(accountRoutes).toContain('REST_ROUTES.setLocationConsent.path');
    expect(accountRepository).toContain(".where('consent', 'in', ['privacy', 'terms'])");
    expect(accountRepository).toMatch(
      /if \(input\.consent !== 'location_processing'\)[\s\S]*updateTable\('auth_sessions'\)/,
    );
  });

  it('uses a generic hashed single-use public deletion flow', () => {
    const service = read('apps/api/src/modules/deletion/service.ts');
    const email = read('apps/api/src/modules/deletion/resend-email.ts');
    const repository = read('packages/database/src/repositories/deletion-retention.ts');
    const client = read('apps/public/src/api.ts');

    expect(service).toContain('return { accepted: true }');
    expect(service).toContain("createHash('sha256')");
    expect(service).toContain('/deletion#token=');
    expect(service).toContain('InMemoryPublicDeletionRateLimiter');
    expect(email).toContain("from 'resend'");
    expect(repository).toContain('.set({ used_at: input.now })');
    expect(repository).not.toMatch(/token_hash[\s\S]{0,100}token:/);
    expect(client).toContain("JSON.stringify({ confirmation: 'DELETE', token })");
  });

  it('replays completed deletion and schedules the exact audit retention', () => {
    const repository = read('packages/database/src/repositories/deletion-retention.ts');
    const scheduler = read('apps/api/src/maintenance/scheduler.ts');
    const workers = read('apps/api/src/maintenance/workers.ts');

    expect(RETENTION.securityAuditMs).toBe(30 * 24 * 60 * 60_000);
    expect(scheduler).toContain("'security-audits':");
    expect(scheduler).toContain('retentionMs: RETENTION.securityAuditMs');
    expect(repository).toContain('SELECT purge_expired_security_audits() AS deleted_count');
    expect(repository).toContain('replayCompletedDeletions');
    expect(workers).toContain('runAfterRestore');
    expect(workers).toContain('await this.retention.runAll()');
  });

  it('publishes final public policies without analytics SDKs or placeholder copy', () => {
    const policyDirectory = join(REPO_ROOT, 'docs/office-pilot/policies');
    const policyFiles = readdirSync(policyDirectory).sort();
    expect(policyFiles).toEqual([
      'deletion.md',
      'privacy.md',
      'processors.md',
      'safety.md',
      'support.md',
      'voluntary-workplace.md',
    ]);

    const corpus = [
      ...policyFiles.map((name) => read(`docs/office-pilot/policies/${name}`)),
      read('apps/public/src/policies.tsx'),
      read('apps/public/src/deletion-page.tsx'),
      read('docs/milestone-1/privacy-and-deletion-draft.md'),
    ].join('\n');
    expect(corpus).not.toMatch(/\[(?:DATE|VERSION|SUPPORT|PRIVACY|CONTACT)[^\]]*\]/i);
    expect(corpus).toMatch(/voluntary/i);
    expect(corpus).toMatch(/privacy@zombio\.app/);
    expect(corpus).toMatch(/support@zombio\.app/);
    expect(corpus).toMatch(/safety@zombio\.app/);

    const packageManifest = read('apps/public/package.json');
    expect(packageManifest).not.toMatch(/analytics|segment|sentry|datadog|mixpanel|amplitude/i);
  });
});
