# M44 ImageHost

[Docker upgrades and operations](docs/operations.md) · [Shared hosting and IONOS](docs/shared-hosting.md) · [API contracts](docs/api.md) · [Interactive demo](docs/demo.md)

Self-hosted ImageHost with per-installation application branding. The server serves the built frontend, stores settings and accounts in SQLite, and saves image bytes to the configured persistent filesystem volume. The self-hosted application uses no Base44, M44, or Astro Engineers APIs.

Download the Docker or Apache/PHP distribution, demo assets, and SHA-256 checksums from [GitHub Releases](https://github.com/majestic44/m44-imagehost/releases).

Self-hosted installs open at ImageHost sign-in after setup. The workspace includes the Image Library, both studios, organizations, collections, and sharing. Direct image links work independently of the dashboard. Public registration and galleries start off and can be enabled under **Administration → Security**.

## First run

Requirements are Docker with Compose or Node.js 24+. Run these examples from the project directory in a shell that supports Bash syntax.

```sh
export IMAGEHOST_SETUP_TOKEN="$(openssl rand -hex 32)"
# Local HTTP testing only. Leave secure cookies enabled behind HTTPS.
export IMAGEHOST_SECURE_COOKIES=false
docker compose up --build -d
```

Open `http://localhost:8080/setup`. Enter the token from the operator's shell, then complete the six steps and sign in. Losing the token before completion is recoverable by generating a new one and recreating the container with the same volume. After setup, you can unset the token and recreate the container. The installation record permanently closes bootstrap for that volume.

For production, terminate HTTPS at a reverse proxy and keep `IMAGEHOST_SECURE_COOKIES=true` (the default). Compose binds to loopback by default. Set `IMAGEHOST_BIND` or `IMAGEHOST_PORT` only when your deployment needs a different bind address or host port. Keep the setup token in your deployment's protected environment. The server also accepts `IMAGEHOST_SETUP_TOKEN_FILE` as a path to a readable secret file when configured directly. Avoid passing the token in a URL.

To run without Docker:

```sh
npm ci
npm run build
IMAGEHOST_SECURE_COOKIES=false npm start
```

Set a setup token in the environment before starting a new installation. `IMAGEHOST_DATA_DIR` selects the filesystem provider's root and defaults to `./data` outside Docker. The Node process must have read and write access. The same provider stores both library images and branding assets. The storage wizard and **Administration → Application Settings** set the upload and library quotas. Branding images have their own per-file limits.

## Cloudflare Tunnel on Docker Desktop

Use a dedicated remotely managed Cloudflare Tunnel for ImageHost. Complete first-run setup from the local loopback address before publishing the routing. Set the app’s public base URL to the final HTTPS hostname and set the image delivery URL to the chosen HTTPS image prefix.

Switch to the tunnel configuration using the **same Compose project name** so the deployment retains its data volume. Put the Cloudflare tunnel token in a local file as plain text. The connector reads that file as a Compose secret. Set `IMAGEHOST_TUNNEL_TOKEN_FILE` to its absolute path, or place it in the ignored `.secrets/cloudflare-tunnel-token` file.

```sh
docker compose -p m44-imagehost -f compose.yaml -f compose.cloudflare.yaml up -d --build
```

Set the dashboard route’s origin to `http://imagehost:8080`. Signed-out visitors reach ImageHost’s sign-in page by default. Cloudflare Access is optional. To add it as a separate sign-in layer, configure an Access application for the dashboard hostname and enable Access token validation on its tunnel route.

For public image links, point the separate image hostname to `http://imagehost-media:8080`. The media service accepts GET and HEAD for direct image paths such as `/images/<uuid>.png` and supports extensionless links. Set Branding’s **Public image delivery base URL** to the HTTPS image hostname with `/images` appended. Set **Public application base URL** to the dashboard’s HTTPS origin. If you enable Cloudflare Access, apply it only to the dashboard hostname so external clients can fetch shared images without a login.

Only the Cloudflare connector joins the Docker network with outbound access. The app and the media service are on an internal network with no published Windows ports. Router port forwards and inbound Windows firewall exceptions are unnecessary.

```sh
docker compose -p m44-imagehost -f compose.yaml -f compose.cloudflare.yaml ps
```

The ImageHost and cloudflared rows should have no published host ports. Use the same Compose files for backup and recovery commands on this deployment.

## Branding and public URLs

Open **Administration → Application Settings → Branding**. Changes are visible in the preview as you edit. **Cancel changes** discards your draft. **Restore M44 defaults** stages the default identity, including the default URL settings. Use **Save changes** to apply the draft. Existing open tabs refresh their branding when brought back into focus.

- The application base URL is the public HTTP(S) origin for the app. Leave it blank for same-origin operation. Configure it for absolute social-sharing URLs.
- The image delivery URL is the public prefix for shared Library images. It defaults to the application origin followed by `/images`. If you configure a separate origin or path, forward requests for that prefix to the app's `/images/<id>.<ext>` route.
- Library uploads and Studio saves are private by default. Existing images also start private when upgraded to a build with visibility controls. To share an image with Dual Universe, set its visibility to **Anyone with the link** or **Public**, then choose **Copy image link**. Switching the image back to **Private** disables anonymous delivery.
- Logo and social image inputs accept PNG, JPEG, WebP, and SVG. Favicons also accept ICO. SVG supports a restricted set of basic shapes, paths, inline colors, and numeric geometry. The server rasterizes allowed SVG and ICO to PNG. File extensions and browser MIME declarations do not determine the accepted type.
- Logo uploads are limited to 2 MiB and 2048 pixels on either axis. Favicons are limited to 1 MiB and 512 pixels. Social images are limited to 4 MiB and 2048 pixels.
- The optional footer credit can be hidden. The public **Software Notices** page and its plain-text download are available from the footer independently of that setting.
- To run a public product site with the landing page and demo, set `IMAGEHOST_MODE=hosted` in the deployment environment and enable those pages under **Administration → Security**. Hosted mode also supports a GitHub repository link on the landing page. Existing saved public-access settings are retained when switching modes.
- **Administration → Security → Discord sign-in** lets operators enable Discord as an additional sign-in and registration method. It starts disabled. See [Discord setup](docs/discord-sign-in.md) for the application ID, callback, and tunnel configuration.
- `GET /api/config` returns only the public identity fields. The backend checks administrator access for every branding write.

The Base44 editor contains the same branding design under **Administration → Application Settings → Branding**. It previews draft values and both orientations. The local release provides the persistent save and bootstrap workflows.

## Image studios

Open a PNG, JPEG, or WebP from your device or Image Library. Image Library cards also link directly into either studio. The editors use the same runtime branding and dashboard navigation in portrait and landscape.

- **Image Studio** rotates and flips an image, crops to an aspect ratio, adjusts brightness, contrast, and saturation, and resizes the output. Download a PNG, JPEG, or WebP, or save an edited copy to the library.
- **Multi-Screen Studio** places one image across a grid of up to eight rows and eight columns. Choose each screen's pixel dimensions, how the source fits the wall, and a background color. Select a tile to download or host it, or export all tiles as a ZIP with a top-left, row-major layout manifest. Saving all tiles publishes the remaining tiles in order and shows their hosted links.

Editing runs in your browser and leaves the source image intact. Save or download the results before leaving the studio. Saving to the library uses the installation's upload and storage limits. The Base44 frontend uses its own private Image Library. The self-hosted studios use the library stored on your installation.

## Updates and isolation

Keep the same Compose project name and `imagehost-data` named volume when updating or recreating a container. Do not remove the volume as part of routine upgrades. For a separate installation use a distinct Compose project name, host port, setup token, and volume. Never share a live SQLite directory between independent installations.

## Backup and restore

Pause writes by stopping ImageHost before capturing the SQLite files and object tree together. Keep backups private because they also contain account data and session records. Use a new destination or keep an existing backup before replacing it.

```sh
mkdir -p backups
docker compose stop imagehost
docker compose run --rm --no-deps -T --user root \
  -v "$PWD/backups:/backup" --entrypoint tar imagehost \
  -C /data -cpf /backup/imagehost.tar .
docker compose start imagehost
```

Restore to a new, empty volume. The example below starts a second Compose project on port 8081 for verification. Run it with a distinct project name every time. Before promoting it, verify the public branding, icons, and library links. For a domain move, sign in and update the public URLs.

```sh
docker compose -p imagehost-restored build
docker compose -p imagehost-restored run --rm --no-deps -T --user root \
  -v "$PWD/backups:/backup:ro" --entrypoint sh imagehost \
  -ec 'test -z "$(ls -A /data)"; tar -C /data -xpf /backup/imagehost.tar; chown -R node:node /data'
IMAGEHOST_PORT=8081 docker compose -p imagehost-restored up -d
```

For a Node deployment, use the same stop/copy/start procedure for the entire directory selected by `IMAGEHOST_DATA_DIR`. Back up and restore the deployment configuration separately, including reverse proxy routing. Branding settings and older content-addressed assets are included in a full volume backup.

## Administrator recovery and reconfiguration

To reset an existing administrator's password, run the recovery command from the deployment host with write access to the volume. It reads the password from standard input and revokes existing sessions for that account. Use the original administrator email.

```sh
read -rs -p "New admin password: " NEW_ADMIN_PASSWORD
printf '\n'
printf '%s\n' "$NEW_ADMIN_PASSWORD" | docker compose exec -T imagehost node server/recover.js admin@example.com
unset NEW_ADMIN_PASSWORD
```

For Node, pipe the new password into `npm run recover-admin -- admin@example.com` using the installation's data directory. Change branding and URLs using the Branding page and change quotas under Application Settings. For a fresh installation use a new empty volume. Restoring an existing installation preserves its administrator and keeps setup closed.

## Verification

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
docker build -t m44-imagehost:branding-test .
node test/docker-persistence.js
```

The browser test covers first-run setup, dashboard and navigation in landscape and portrait, editing, live preview, cancel, and restore defaults. The API tests exercise permissions, protected setup, invalid assets, real uploads, durable configuration, recovery from a backed-up data directory, and instance isolation. The Docker test creates disposable containers and volumes for recreation and restoration. To use an installed browser, set `IMAGEHOST_TEST_BROWSER` to its Playwright channel, such as `msedge`.

## License

M44 ImageHost is released under the [MIT License](LICENSE). The release packages include the license and third-party notices. Installed instances also expose third-party licenses under **Software Notices**.


