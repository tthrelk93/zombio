import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AdminShell } from '../src/AdminShell';

afterEach(cleanup);

describe('admin shell', () => {
  it('renders the operations-console entry point', () => {
    render(<AdminShell />);
    expect(screen.getByRole('main').textContent).toBe('ZombIO operations console shell');
  });
});
