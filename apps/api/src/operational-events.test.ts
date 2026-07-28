import { describe, expect, it } from 'vitest';

import { writeApiOperationalFailure } from './operational-events';

describe('API operational events', () => {
  it('never serializes hostile exception content', () => {
    const values: string[] = [];
    const hostile = new Error(
      'latitude=47.6205 email=person@example.test password=secret report=private',
    );
    hostile.stack = `credential-token\n${hostile.message}`;

    try {
      throw hostile;
    } catch {
      writeApiOperationalFailure('game-timer', { write: (value) => values.push(value) });
    }

    expect(values).toHaveLength(1);
    expect(values[0]).toContain('api.game-timer.failed');
    expect(values[0]).not.toMatch(
      /47\.6205|person@example|password|secret|private|credential-token|latitude/i,
    );
  });
});
