# ImageHost API

Routes are relative to the application's configured deployment prefix. State-changing requests use `X-ImageHost-Request: 1`. Clients use a same-origin, HTTP-only session cookie for authenticated operations. Bootstrap additionally requires `X-Setup-Token`. Request bodies use JSON except where multipart is specified. Errors have an HTTP status and a JSON `error` string for API routes.

| Area | Endpoints |
| --- | --- |
| Setup and public settings | `GET /api/setup`, `POST /api/setup/verify`, `POST /api/setup` (multipart), `GET /api/config`, `GET /api/site` |
| Shared Hosting preflight | `GET /api/setup/preflight`, `POST /api/setup/database` |
| Sign-in and registration | `GET/POST/DELETE /api/session`, `POST /api/register`, `POST /api/account/activate` |
| Personal settings | `GET/PATCH /api/account`, `PUT /api/account/credentials`, `GET/POST/DELETE /api/account/avatar`, `GET /api/account/sessions`, `DELETE /api/account/sessions/:id`, `POST /api/account/deletion-request` |
| Administration | `GET/PUT /api/admin/{branding,site,storage}`, `GET /api/admin/{health,organizations,audit}`, `GET/POST /api/admin/users`, `PATCH/DELETE /api/admin/users/:id`, `POST /api/admin/users/:id/recovery`, `DELETE /api/admin/users/:id/sessions`, `GET /api/admin/users/:id/organizations` |
| Libraries | `GET/POST /api/images` (multipart upload field `image`), `GET/PATCH/DELETE /api/images/:id`, `GET /api/shared/images`, `GET /api/dashboard` |
| Organizations | `GET/POST /api/organizations`, `GET/PATCH/DELETE /api/organizations/:id`, `GET/POST /api/organizations/:id/logo`, `POST /api/organizations/:id/{invites,ownership}`, `PATCH/DELETE /api/organizations/:id/members/:userId`, `POST /api/organization-invites` |
| Collections | `GET/POST /api/collections`, `GET/PATCH/DELETE /api/collections/:id`, `PUT/DELETE /api/collections/:id/images/:image`, `GET /api/shared/collections` |
| Sharing | `GET/POST /api/{images,collections}/:id/shares`, `DELETE /api/{images,collections}/:id/shares/{users,organizations}/:target` |
| Public galleries | `GET /api/galleries`, `GET /api/galleries/:id` |

Canonical image URLs use `/images/<uuid>.<ext>` or the configured public delivery prefix. Supported extensions are `.png`, `.jpg`, and `.webp`. Legacy prefixed and bare UUID URLs use the same access checks. GET and HEAD return image bytes or metadata. Missing, deleted, inaccessible, and mismatched images return 404. Append `?download=1` to download an authorized image with an attachment filename. Non-public direct image URLs require session authorization. Responses use `private, no-store` to respect visibility changes.

An admin-issued code or invitation link must be delivered through an authorized private channel. Tokens are hashed at rest, and the API returns the clear code only when creating a link. Password hashes, session secrets, and database credentials are never returned.
