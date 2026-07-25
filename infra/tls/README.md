# Local TLS boundary

The `local-tls` Compose service terminates HTTPS with Caddy's local certificate
authority. Add `api.zombio.test` and `admin.zombio.test` to the host resolver,
start the Compose stack, and trust Caddy's generated root certificate on each
development device. The certificate state stays in the `caddy-data` volume.

The API listens on port 3000 behind the proxy. Clients use
`https://api.zombio.test:8443/api/v1`. Device builds must trust the development
root certificate; disabling certificate verification is not an accepted path.
