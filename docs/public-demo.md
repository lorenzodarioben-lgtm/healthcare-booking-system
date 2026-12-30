# The public demonstration

<https://harbour-health.lorenzodarioben.workers.dev> runs on Cloudflare's free plan. It is the same website and the same booking service as the containers, on a smaller set of parts.

| Part                           | In the containers   | On the public demonstration                                                                                     |
| ------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------- |
| Website, headers and addresses | nginx               | A Worker, [worker.mjs](../cloudflare/worker.mjs), with the same security policy                                 |
| Booking service                | Express on Node.js  | The same Express application inside one Durable Object, [clinic.mjs](../cloudflare/clinic.mjs)                  |
| Diary                          | PostgreSQL          | SQLite in that Durable Object, [sqlite-repositories.js](../appointment-service/src/data/sqlite-repositories.js) |
| Sessions and rate limits       | Redis               | The same SQLite file                                                                                            |
| Messages to other services     | Outbox and RabbitMQ | None. Nothing is sent                                                                                           |

## What stays the same

Sign-in, ownership checks, validation, published hours, daylight saving, idempotent retries and stale-edit protection are the same code. Only storage differs.

PostgreSQL refuses two visits at one time with an exclusion constraint. SQLite has no such constraint, so [sqlite-schema.js](../appointment-service/src/data/sqlite-schema.js) does it with triggers that no write can go around. Writes also happen one at a time, because one Durable Object is the only writer. [sqlite-service.test.js](../appointment-service/tests/sqlite-service.test.js) races real requests against it.

## What is different on purpose

- Every night at three on the clinic's clock, everything is deleted and the fictional people, hours and visits are made again. Accounts made by visitors go too, and the site says so.
- There is no staff account, so the staff desk can be seen only as far as its sign-in page.
- Health, metrics and cache reports are not reachable from outside.
- It also plays the README's film at `/film.mp4`, a part at a time, from [film.mjs](../cloudflare/film.mjs).
- It is one small process in one place. The load figures in this repository were measured on the containers and say nothing about it.

## Running it

```sh
npm run demo:dev
```

This builds the site and runs the whole thing on <http://localhost:8787> with Cloudflare's own runtime. The browser journeys work against it too. The few that sign in as staff cannot, since it has no staff account:

```sh
cd frontend
BASE_URL=http://localhost:8787 npx playwright test --grep-invert staff
```

## Publishing it

Sign in once with `npx wrangler login`, then set the signing key once. Paste at least 32 random characters when asked:

```sh
npx wrangler secret put JWT_SECRET --config cloudflare/wrangler.jsonc
```

After that, each release is one command:

```sh
npm run demo:deploy
```

`npx wrangler tail harbour-health` shows failures as they happen. For another account or address, change `name` and `PUBLIC_ORIGIN` in [wrangler.jsonc](../cloudflare/wrangler.jsonc).
