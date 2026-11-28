# API

All endpoints are under `/api`. Errors share one shape:
`{ "error": { "code", "message", "details?", "requestId" } }`. Validation failures are `422`
with Zod issues in `details`.

**Auth model:** `accessToken` (JWT, 15 min) is returned in JSON and sent as `Authorization: Bearer`.
The refresh token lives in an httpOnly cookie `nv_rt` scoped to `/api/auth`, rotated on every use.
Clients must serialise refresh calls (single-flight): presenting an already-rotated token is treated
as theft and revokes the whole session.

Rate limits (per IP, 15 min window): 300 general, 20 on auth endpoints.

## Health

| Method | Path          | Auth | Description                                         |
| ------ | ------------- | ---- | --------------------------------------------------- |
| GET    | `/api/health` | none | Service states (mongo, redis) and integration modes |

## Auth (`/api/auth`)

| Method | Path                      | Auth   | Body / notes                                                                                                                                                                |
| ------ | ------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/register`               | none   | `name, email, password, country, userType (trader or non_trader), phone?, referralCode?`. Returns 201 `{user, accessToken}` plus cookie. Sends a verification email.        |
| POST   | `/login`                  | none   | `email, password, totp?`. `401 two_factor_required` when 2FA is on and `totp` is missing. `423 account_locked` after repeated failures.                                     |
| POST   | `/refresh`                | cookie | Rotates the refresh token. `401 invalid_refresh` if invalid or reused.                                                                                                      |
| POST   | `/logout`                 | cookie | Revokes the session. 204.                                                                                                                                                   |
| POST   | `/verify-email`           | none   | `token`                                                                                                                                                                     |
| POST   | `/resend-verification`    | user   |                                                                                                                                                                             |
| POST   | `/forgot-password`        | none   | `email`. Always 200.                                                                                                                                                        |
| POST   | `/reset-password`         | none   | `token, password`. Signs out all devices.                                                                                                                                   |
| POST   | `/unlock`                 | none   | `token` from the lockout email                                                                                                                                              |
| GET    | `/me`                     | user   |                                                                                                                                                                             |
| POST   | `/change-password`        | user   | `currentPassword, newPassword`. Signs out other devices.                                                                                                                    |
| POST   | `/2fa/setup`              | user   | Returns `secret, otpauthUrl, qrDataUrl`                                                                                                                                     |
| POST   | `/2fa/enable`             | user   | `code`. Returns a new `accessToken` marked as 2FA-verified, plus 8 single-use `recoveryCodes` (shown once, stored hashed). Login accepts `recoveryCode` in place of `totp`. |
| POST   | `/2fa/disable`            | user   | `password, code`                                                                                                                                                            |
| GET    | `/2fa/recovery-codes`     | user   | `{ remaining }` unused recovery codes                                                                                                                                       |
| POST   | `/2fa/recovery-codes`     | user   | `password, code` (current TOTP). Replaces all codes and returns 8 new ones, shown once.                                                                                     |
| GET    | `/sessions`               | user   | Active sessions, `current` flagged                                                                                                                                          |
| DELETE | `/sessions/:id`           | user   | Revoke one session                                                                                                                                                          |
| POST   | `/sessions/revoke-others` | user   |                                                                                                                                                                             |

## Admin (`/api/admin`)

Every route requires role `admin` or `super_admin`, 2FA enabled on the account, and a session
verified with a TOTP code (otherwise `403 two_factor_required`).

| Method | Path                | Role        | Description         |
| ------ | ------------------- | ----------- | ------------------- |
| GET    | `/admin/ping`       | admin+      | RBAC smoke endpoint |
| GET    | `/admin/super-ping` | super_admin | RBAC smoke endpoint |
