import process from 'node:process';

const mode = process.argv[2];
if (mode !== 'smoke' && mode !== 'benchmark') {
  throw new Error('Usage: tsx src/cli.ts <smoke|benchmark>');
}

process.stdout.write(
  `${mode} load entry point is wired; the executable scenario belongs to the load implementation node.\n`,
);
