# Hosting

How to run Finance on a server: the API, the sign-in, the web server and backups.

On NixOS, [Altirix/nix-packages](https://github.com/Altirix/nix-packages/tree/main/finance) does all of this: `services.finance` runs the API, Postgres and Caddy, and backs up the database every night.

## The API

The API needs Postgres, an SSO provider ([below](#sign-in)) and these settings, as environment variables:

| Name                 | Needed | What it is                                                                                   |
| -------------------- | ------ | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | yes    | `postgres://user:password@host/database`                                                     |
| `PUBLIC_ORIGIN`      | yes    | Where the browser opens the app, such as `https://finance.example.org`. It must be https.    |
| `CREDENTIALS_KEY`    | no     | Encrypts the keys of your connections. Without it, no provider can be connected.             |
| `API_HOST`           | no     | The address to listen on. `127.0.0.1` by default.                                            |
| `API_PORT`           | no     | `8788` by default.                                                                           |
| `TRUSTED_PROXY_HOPS` | no     | How many reverse proxies are in front of the API. `1` by default; `0` when there is none.    |
| `EODHD_API_KEY`      | no     | Your key for daily prices. See [Prices](connections.md#prices-for-accounts-kept-from-files). |
| `LOG_LEVEL`          | no     | `debug`, `info`, `warn`, `error` or `silent`. `info` by default.                             |

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @finance/api start
```

- `start` applies new database migrations, then serves the API under `/v1`.
- A [web server](#the-web-server) has to serve `apps/web/dist` at the same address, send `/v1` to the API, and answer every other path with `index.html`.

## Sign-in

Finance has no password of its own. You sign in with your single sign-on (SSO) provider, such as [Kanidm](https://kanidm.com), and with the passkey you keep there. Any OpenID Connect provider works that has PKCE and puts a `groups` claim in the ID token. Give it this redirect address:

```
https://finance.example.org/v1/session/callback
```

| Name                 | Needed | What it is                                                                                                                           |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `SSO_ISSUER`         | yes    | The provider's issuer address. For Kanidm: `https://sso.example.org/oauth2/openid/<client>`                                          |
| `SSO_CLIENT_ID`      | yes    | The client you made for Finance there.                                                                                               |
| `SSO_CLIENT_SECRET`  | yes    | Its secret, sent in the body of the token request.                                                                                   |
| `SSO_ALLOWED_GROUPS` | yes    | Who may sign in: groups at the provider, with commas between them, written as it sends them. For Kanidm: `finance_users@example.org` |
| `SSO_NAME`           | no     | The name on the button. `SSO` by default.                                                                                            |
| `SSO_SESSION_DAYS`   | no     | Days until Finance asks the provider again. `1` by default.                                                                          |

Everyone in those groups sees the same accounts, so allow only yourself. For Kanidm, give the client the scopes `openid` and `groups` for that group.

Signing in and out is up to the provider, so Finance has no sign out of its own. Opening Finance goes to the provider by itself, and a browser that is signed in there comes straight in. When that fails, Finance shows why, with a button to try again.

Signing out at the provider does not reach Finance at once: a browser stays in until its days in `SSO_SESSION_DAYS` are over.

While the provider is down nobody can sign in, but a browser that is signed in stays so. Taking someone out of the group keeps them from signing in again. To sign out every browser at once, empty the `sessions` table.

## The key for connections

Finance encrypts the keys you type in before it stores them. The key that does this stays in the server's settings, so a copy of the database alone opens nothing. Make one, and set it as `CREDENTIALS_KEY`:

```sh
openssl rand -base64 32
```

Keep it somewhere safe, apart from the database backups. If you lose or change it, enter the provider keys again. [connections.md](connections.md) says how to connect a provider, and which addresses the server must reach.

## The web server

[`config/finance.caddy`](../config/finance.caddy) has the rules for [Caddy](https://caddyserver.com) 2.9 or newer: the security headers, what is cached, and `/v1`. Import it in your site, with the address of the API and the folder of the built app:

```
finance.example.org {
	import /path/to/config/finance.caddy 127.0.0.1:8788 /path/to/apps/web/dist
}
```

With another proxy in front of Caddy, name that proxy, or everyone shares one limit on sign-ins. Also set `TRUSTED_PROXY_HOPS=2` for the API:

```
http://finance.example.org {
	import /path/to/config/finance.caddy 127.0.0.1:8788 /path/to/apps/web/dist {
		proxy {
			trusted_proxies 192.0.2.1
		}
	}
}
```

The proxy in front must serve https and put the address of the browser in `X-Forwarded-For`.

## Export or backup

|              | Export (More, Export all data)          | Backup (`pg_dump`)                            |
| ------------ | --------------------------------------- | --------------------------------------------- |
| For          | A spreadsheet, or moving to another app | Getting this app back after a problem         |
| Holds        | Your data as CSV files                  | The whole database                            |
| Leaves out   | The provider keys                       | `CREDENTIALS_KEY`, which is not in a database |
| Can go back? | No                                      | Yes                                           |

In the export, money is in the currency of the account and an empty cell means unknown. Text that a spreadsheet would run as a formula starts with an apostrophe.

## Back up

```sh
umask 077
pg_dump --format=custom --file="finance-$(date -u +%Y%m%dT%H%M%SZ).dump" "$DATABASE_URL"
```

- Run it every night, and before an update: a database only moves forward to a newer release.
- Keep copies on another machine. A dump holds all your accounts, and nothing in it is encrypted but the provider keys.
- Keep `CREDENTIALS_KEY` somewhere else than the dumps, such as a password manager. With both, someone can read your provider keys. Without it, a restored app works, but you enter the provider keys again.

## Upgrade

Read the [release notes](https://github.com/Altirix/Finance/releases) of every version after yours: "Running a server" says when one needs more than these steps.

1. [Make a backup](#back-up).
2. Get the release and build it:

   ```sh
   git fetch --tags
   git checkout v0.1.0
   pnpm install --frozen-lockfile
   pnpm build
   ```

3. Restart the API. It updates the database when it starts.
4. If `config/finance.caddy` changed, reload Caddy.

On NixOS, update the `nix-packages` input and deploy. The module makes the backup before the new release starts.

To go back, [restore](#restore) the backup from before the upgrade and start the old release on it. An older release cannot use a database that a newer one has updated.

## Restore

Restore into a new, empty database, so the old one stays until you have looked at the result:

```sh
createdb --owner=finance finance_restored
pg_restore --no-owner --role=finance --exit-on-error --single-transaction --dbname=finance_restored finance-20260101T000000Z.dump
```

Then stop the API, point `DATABASE_URL` at `finance_restored`, and start it. The release has to be the one that made the dump or a newer one.
