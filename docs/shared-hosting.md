# Shared Hosting Edition

## Install on Apache

Open `START-HERE.html` from the extracted Shared Hosting ZIP for the offline, no-SSH IONOS walkthrough. The guide generates a setup token on your computer and lets you download the token file for upload through the hosting control panel.

After setup, the domain or subdirectory opens ImageHost sign-in and signed-in members go to their workspace. Organizations, collections, and sharing are available. Administrators can opt into public registration and galleries under **Administration → Security**.

1. Create a dedicated MariaDB or MySQL database and user with permissions to create the installation tables and read and write their contents.
2. Extract the Shared Hosting ZIP from GitHub Releases. Point the site's document root to the extracted `public` directory. Keep the extracted `private` directory outside every web document root. PHP must be able to read its code and write configuration and media there. For a subdirectory installation, serve only the contents of `public` under that subdirectory and set `M44_PRIVATE_DIR` in the host's Apache environment to the absolute, non-public private directory. Apache must honor the included rewrite rules.
3. Generate a cryptographically random setup token of at least 32 characters and place it in `private/setup-token.txt`. Restrict the file to the application user. For example, `php -r 'echo bin2hex(random_bytes(32)), PHP_EOL;'` generates a suitable value.
4. Open the final HTTPS URL. The wizard checks the runtime, Apache rewriting, GD codecs, database driver, private storage permissions, and HTTPS before accepting the token.
5. After verifying the setup token, enter the database connection details and test the database. Then enter your application identity, administrator credentials, URLs, and storage limits. Complete the installation from the review screen. The configuration is written to the private directory, and the database's installation record locks setup. Delete the setup token file after verifying login.

The shared edition requires PHP 8.4 or newer, PDO MySQL, GD with PNG/JPEG/WebP, DOM, and Fileinfo. Standard raster branding works with GD. SVG branding additionally requires Imagick. ICO files need a PNG frame in this edition. The PHP edition is tested locally with MariaDB 11.8. Validate other MySQL versions on a staging database before upgrading or deploying. Production uses HTTPS and secure cookies by default.

## IONOS Premium

Use the hosting control panel to choose PHP 8.4 or later for the target hostname and provision a database. Use the hostname supplied by IONOS, which is generally different from `localhost`. Check GD codec support, required extensions, directory access, and HTTPS in the installer. PHP version and module availability vary by hosting account. [IONOS PHP version settings](https://www.ionos.com/help/index.php?id=2912) · [IONOS PDO connection examples](https://www.ionos.com/help/hosting/using-mysql-databases-for-web-projects/connect-to-mysql-databases-using-php-code-examples/)

Set the application upload limit below both PHP's `upload_max_filesize` and `post_max_size`, leaving room for multipart overhead. The installer and API enforce separate image dimension and application quota limits. Review account memory, execution, inode, and database caps. The application does not require cron for core functionality. [IONOS PHP limits](https://www.ionos.com/help/hosting/using-php-for-web-projects/which-php-settings-can-i-change/) · [IONOS file limits](https://www.ionos.com/help/hosting/managing-disk-space/maximum-number-of-files-in-ionos-hosting/) · [IONOS MariaDB migration](https://www.ionos.com/help/hosting/setting-up-mysql-databases/mysql-databases-migration-to-mariadb-118/)

No live IONOS account has been used to validate this package.

For mounts that use an Apache alias or rewrite prefixes before PHP sees the script path, set `M44_BASE_PATH` to the application prefix, such as `/imagehost`. For a regular subdirectory Apache supplies the prefix. Keep the configured application URL and directory prefix in agreement.

## Update, backup, and restore

1. Put the site in maintenance mode at the host and stop writes.
2. Export the dedicated database with the provider's tools and back up the entire private directory, including `database.json` and `objects/`. Keep backups encrypted or access-restricted. Both are required for a complete restore.
3. Extract the new release separately. Replace the distributed public assets and PHP source; retain the existing database, private configuration and object files. Review the version's migration notes before replacing files.
4. Verify sign-in, branding, and an existing shared image before reopening the site. To roll back schema changes, restore the matching database export, private directory and application package together.

To restore on another host, load the SQL export into a clean database, copy the private directory and matching release, configure the new database address in the private configuration if needed, and verify the document root remains restricted to `public/`. Revise the application and image delivery URLs in Branding when hostnames change.

## Administrator recovery

Through hosting SSH, run the private CLI recovery command in the account that owns the deployment. Supply the new password through standard input. Recovery revokes sessions and outstanding invitations or recovery codes for that administrator.

```sh
read -r -s NEW_PASSWORD
printf '%s\n' "$NEW_PASSWORD" | php /absolute/private/recover.php admin@example.com
unset NEW_PASSWORD
```

Use the installed administrator email. If an active administrator remains, they can issue a one-time account recovery link from User Management. There is no unauthenticated email-only reset.
