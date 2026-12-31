# ImageHost installation

Use the Docker edition on Docker Desktop or any Docker Compose host. Use the PHP edition on Apache with PHP 8.4 and MariaDB or MySQL.

## Docker

Copy the example environment file to `.env` and set a randomly generated setup token of at least 32 characters. Run `docker compose up -d --build` and open the loopback URL on port 8080. Complete setup and sign in with the administrator account created in the wizard. Keep the `imagehost-data` volume attached across rebuilds.

An externally reachable dashboard should use HTTPS and secure session cookies. Use `IMAGEHOST_BASE_PATH` when the application is mounted below the root URL. Use separate hosts for dashboard and publicly shared images if needed.

## Shared hosting

Extract the shared hosting distribution. Point Apache at the `public` directory and keep the `private` directory outside every document root. Generate and place a setup token in `private/setup-token.txt`. Create a dedicated MariaDB or MySQL database and obtain its connection details. Navigate to the site over HTTPS, review the preflight results, and complete the wizard.

The release package includes full backup, recovery, and provider setup instructions in `docs/`.
