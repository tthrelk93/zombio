export function databaseUrl(role, password, environment = process.env) {
  const host = environment.ZOMBIO_DATABASE_HOST?.trim();
  const name = environment.ZOMBIO_DATABASE_NAME?.trim();
  const rawPort = environment.ZOMBIO_DATABASE_PORT?.trim() || '5432';
  if (host === undefined || host.length === 0 || name === undefined || name.length === 0) {
    throw new Error('Restricted database connection settings are incomplete');
  }
  if (!/^\d{1,5}$/u.test(rawPort) || Number(rawPort) > 65_535) {
    throw new Error('Restricted database port is invalid');
  }
  if (password === undefined || password.length === 0) {
    throw new Error('Restricted database password is missing');
  }
  const url = new URL('postgresql://invalid');
  url.username = role;
  url.password = password;
  url.hostname = host;
  url.port = rawPort;
  url.pathname = name;
  return url.toString();
}
