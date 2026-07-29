# Account deletion

Delete an account in the app or at `https://www.zombio.app/deletion`.

The public form is non-enumerating and rate limited. Resend sends eligible
accounts a single-use verification link that expires after 30 minutes. The
plaintext token appears only in the browser fragment; the confirmation sends
it in the request body, and PostgreSQL stores only its SHA-256 hash.

Acceptance immediately revokes sessions and devices, blocks round admission
and location ingress, and deletes transient coordinates. The idempotent worker
then deletes identity records and de-identifies retained game and safety links.
Restore replay reapplies completed deletion and retention before traffic.

Deletion support is available at `support@zombio.app`.
