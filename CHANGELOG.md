# Changelog

## 1.3.2

- Display custom application logos as full brand lockups in workspace, authentication, public headers, and branding previews instead of square icons with duplicate names.
- Preserve logo proportions, responsive sizing, accessible names, and default branding when a logo is missing or fails to load.
- Retain the self-hosted-only Docker and Shared Hosting distribution scope.

## 1.3.1

- Publish self-hosted-only Docker and Shared Hosting packages. The packages exclude the hosted storefront, interactive demo, and demo assets.
- Continue to include organizations, collections, member invitations, sharing, and both studios.

## 1.3.0

- Self-hosted installs open at sign-in after setup and send signed-in members to the workspace. The public landing page and interactive demo are available in hosted mode.
- Keep organizations, collections, invitations, sharing, the Image Library, both studios, and direct image links in the self-hosted workspace.
- Public registration and galleries start off for new self-hosted installs. Administrators can enable them under Security.

## 1.2.0

- Add an offline IONOS setup guide to the Shared Hosting ZIP. Operators can generate and download a private setup token without a shell.
- Check hosting requirements and the MariaDB or MySQL connection before collecting branding and administrator details.
- Explain how to retry hosting checks and distinguish a database connection failure from a database already used by ImageHost.

## 1.1.0

- Add optional Discord registration and sign-in for Docker and Apache/PHP. Self-hosted installations start with Discord disabled and retain email and password sign-in.
- Let existing members connect or disconnect Discord from Account Settings using their ImageHost password. New accounts require a verified Discord email and follow the installation's public registration policy.
- Add an outbound network overlay for Discord on isolated Cloudflare Tunnel deployments. It publishes no host ports.

## 1.0.0

- Canonical PNG, JPEG, and WebP links with legacy aliases and explicit private, unlisted, and public delivery.
- Account profiles, invitation and recovery links, session management, suspension, and personal quotas.
- Personal and organization libraries, sharing permissions, collections, and branded public galleries.
- Centralized graphite branding, responsive workspaces, and a browser-isolated interactive demo.
- Versioned SQLite migrations and separate Docker and Apache/PHP release packages.
- Image Studio and Multi-Screen Studio open images from the library and save edited images and screen tiles back to it.
- Public landing page with registration, self-hosting links, and searchable Software Notices.
