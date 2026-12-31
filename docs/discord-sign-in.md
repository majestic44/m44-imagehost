# Discord sign-in and registration

Discord is off by default. Every self-hosted installation can use its own Discord application. Existing ImageHost email and password sign-in stays available, including the administrator account.

## Enable Discord

1. Under **Administration → Application Settings → Branding**, set the public application base URL to your HTTPS address. Include the installation path if ImageHost is served under one.
2. Open **Administration → Security** and copy the **Discord redirect URL** shown under **Discord sign-in**. Create an application in the Discord Developer Portal and add that exact URL under **OAuth2 → Redirects**.
3. Copy the Application ID from Discord into ImageHost, select **Enable Discord**, and save. The integration uses authorization code OAuth with S256 PKCE, so ImageHost needs only the Application ID. [Discord OAuth2 documentation](https://docs.discord.com/developers/topics/oauth2)
4. Open the configured URL in a signed-out window and select **Continue with Discord**.

ImageHost needs outbound HTTPS access to `discord.com`. With the isolated Cloudflare Tunnel configuration, include the additional egress overlay in your Compose commands. Use the same project name and data volume as the current deployment.

```sh
docker compose -p m44-imagehost -f compose.yaml -f compose.cloudflare.yaml -f compose.discord.yaml up -d --build
```

The overlay gives the ImageHost container outbound access. The tunnel configuration continues to publish no host ports. The Apache/PHP edition uses PHP's HTTPS stream support, which requires `allow_url_fopen` and the HTTPS stream wrapper.

## Accounts

- People can register with Discord if **Public registration** is open and their Discord email is verified. New accounts receive the member role. [Discord user resource](https://docs.discord.com/developers/resources/user)
- Existing members sign in with their ImageHost password and use **Account Settings → Discord account** to connect Discord. Confirm the current password to connect or disconnect. An email match alone cannot connect an account.
- When public registration is closed, people with a linked account can still use Discord. Invited members can accept their invitation, sign in with their password, and then connect Discord.
- Turning Discord off stops new Discord logins and preserves linked identities and existing ImageHost sessions. Members who joined through Discord and need a local password can use an administrator-issued ImageHost recovery link.

Back up the application database with your regular ImageHost backups to preserve Discord settings and account links. ImageHost does not retain Discord access or refresh tokens.
