# Docker upgrades and application operations

## Upgrade an installed instance

1. Record the current Compose project name and configuration. Stop writes and take a complete backup of the persistent data volume. Read the backup and recovery commands in the README.
2. Extract the Docker release separately. Keep the same project name, data volume, environment configuration, and any deployment overrides. Set `IMAGEHOST_BASE_PATH` only for a deliberate subdirectory deployment.
3. Rebuild and start the app using `docker compose -p <existing-project> up -d --build`. Include all previously active Compose overlays. The SQLite migrations are applied transactionally at startup.
4. Verify the existing administrator login, Image Library, Image Studio, Multi-Screen Studio, and an opted-in direct image link. Restore the matching backup before reverting to an older build if the database has been migrated.

The persisted branding settings do not change when defaults change. The Cloudflare override defaults to a closed deployment and continues to use ImageHost sign-in. The public image origin forwards direct opted-in image requests. Leave dashboard traffic on the full application origin.

## Workspace permissions and storage

Application roles are Administrator and User. An application administrator manages accounts and deployment options. Organization membership is independent. Viewers can read images, contributors can upload and edit their own organization images, managers can administer library content and members, and owners can transfer ownership and remove empty organizations.

Personal uploads count against a configured personal quota as well as the installation quota. Organization uploads count against the installation quota and are itemized under the organization, regardless of uploader. Image uploads retain the uploader ID for accountability. Suspended accounts cannot establish or use sessions. Their images, sharing records, and memberships are retained. Deleting an account with retained content or ownership is blocked.

Organization managers and owners control publication and external sharing from an organization library. Contributors can rename their own uploads, which start private inside the workspace. Administration → Security shows recent audit events and deployment-wide access settings.

Private images can be granted to specific users or organizations, directly or via a collection. Unlisted links are available to anyone with the link. Public images can also appear in explicitly enabled public galleries. Galleries omit unlisted and private images. When a share is revoked the private URL immediately requires valid authorization. Previously downloaded copies remain with their recipients.

## Account and organization invitations

An administrator can create a user with an initial password or generate a single-use credential-setting link. Share that link privately with its intended recipient. An organization manager creates a separate invitation that a signed-in account with the matching email redeems. Account links expire in one hour. Organization codes expire in 24 hours. Generating a new code replaces outstanding codes for the same recipient.

## SQLite migration history

| Version | Change |
| --- | --- |
| 1 | Adds image visibility if absent. Rows from builds without visibility become private. Rows with a saved visibility retain it. |
| 2 | Adds profiles, account status, quotas, session management identifiers, private token and audit tables, and a persistent cookie namespace. |
| 3 | Adds organizations, memberships, invitations, collections, shares, and image dimensions and original filenames. Images uploaded before this migration keep their existing filenames. |

Existing session tokens remain usable while valid and active. SQLite and MariaDB have equivalent application entities with edition-specific types, password hashing, and migration mechanisms. Copying database files between editions is unsupported.

## Release building

Run `npm ci` followed by `npm run release` on a Node.js 24 or later build machine. It compiles the frontend once, assembles allowlisted Docker and Shared Hosting packages, packages the demo assets, and writes SHA-256 digests. The PHP distribution requires no Node.js on the host. Every package includes the MIT license and dependency notices.

Use `npm run release -- releases/preview` to build packages for testing in a separate directory.

The Shared Hosting ZIP never contains a database, private configuration, setup token, uploads, or credentials. Keep the installation's `private` directory out of web roots and backups out of the release directories. The Docker build uses the same existing SQLite data volume when deployed under the same project name.
