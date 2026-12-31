# Optional Discord sign-in

Discord supports authorization code OAuth2 with PKCE. A self-hosted operator could enable it with a Discord Developer Portal application and an exact HTTPS callback on their ImageHost origin, such as `https://imagehost.example.com/auth/discord/callback`. Each installation would use its own OAuth configuration. Leave Discord disabled by default and keep local password sign-in and administrator recovery available. [Discord OAuth2 documentation](https://docs.discord.com/developers/topics/oauth2)

## Proposed behavior

- Show **Continue with Discord** when the installation has enabled it. Request `identify` and add `email` only for flows that need an address. Basic sign-in uses Discord’s current-user endpoint and requires no bot installation or server permissions. [Discord user resource](https://docs.discord.com/developers/resources/user)
- Store the Discord user ID as a unique linked identity. Create a member account only when ImageHost allows public registration or accepts an invitation for the flow. Respect account suspension and keep role assignment in ImageHost.
- If the Discord email matches an existing account, require the user to sign into ImageHost and link Discord from their profile. Only accept a Discord-supplied email for a new account if Discord marks it verified. Missing or unverified email needs a separate verification step.
- Bind each authorization attempt to the initiating browser, use short-lived single-use state and an S256 PKCE challenge, and exchange the authorization code server-side. Start a normal ImageHost session after checking the account. Keep Discord credentials server-side and discard tokens after retrieving the user identity. [OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700.html)

Verify first registration, repeat sign-in, linking an existing account, invitation-only mode, suspended accounts, rejected or replayed callbacks, and local sign-in with Discord disabled across the Docker and shared-hosting editions.
