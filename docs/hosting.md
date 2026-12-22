# Hosting

[README.md](../README.md#run-it-on-a-server) says what the API needs, and [how people sign in](../README.md#sign-in). This page adds the web server, backups and updates.

On NixOS, [Altirix/nix-packages](https://github.com/Altirix/nix-packages/tree/main/finance) does all of this: `services.finance` runs the API, Postgres and Caddy, and backs up the database every night.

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

## Restore

Restore into a new, empty database, so the old one stays until you have looked at the result:

```sh
createdb --owner=finance finance_restored
pg_restore --no-owner --role=finance --exit-on-error --single-transaction --dbname=finance_restored finance-20260101T000000Z.dump
```

Then stop the API, point `DATABASE_URL` at `finance_restored`, and start it. The release has to be the one that made the dump or a newer one.
