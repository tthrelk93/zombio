import { describe, expect, it } from 'vitest';

import { writeLoadOperationalFailure } from '../src/operational-events';

describe('load operational events', () => {
  it('drops exception messages, stacks, and sensitive values at the sink', () => {
    const values: string[] = [];
    const hostile = new Error(
      'longitude=-122.3493 token=credential email=load@example.test report=private',
    );
    hostile.stack = `password=hunter2\n${hostile.message}`;

    try {
      throw hostile;
    } catch {
      writeLoadOperationalFailure('service-load', { write: (value) => values.push(value) });
    }

    expect(values).toHaveLength(1);
    expect(values[0]).toContain('load.service.failed');
    expect(values[0]).not.toMatch(
      /-122\.3493|credential|load@example|private|password|hunter2|longitude/i,
    );
  });
});
