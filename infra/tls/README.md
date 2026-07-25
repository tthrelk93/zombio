# Local TLS

Run `pnpm tls:generate` once, then trust
`infra/tls/.generated/zombio-local-ca.pem` in the simulator, emulator, or local
device used for development. Add `api.zombio.test` and `admin.zombio.test` as
loopback host names before starting the proxy.

Generated keys and certificates are ignored. The checked-in Caddy
configuration terminates TLS on ports 8443 and 8444 and forwards to the local
API and admin development servers.
