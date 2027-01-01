# Browser tests and load tests

For developers, and for whoever checks the server before a launch (M12.4, 15.1).

## Browser tests

The six critical flows, and downloading one's own data, in Arabic and English, in a real browser, on the built site. CI runs them on
every pull request. On your machine:

```bash
docker compose up -d --wait
pnpm --filter @edu/shared build && pnpm --filter api --filter web build
pnpm e2e                       # or: pnpm e2e --project=ar tests/exam.spec.ts
```

- They use a database of their own, `edu_e2e`, which is dropped and made again each time.
- They need Google Chrome. For another browser: `E2E_BROWSER=msedge`. Playwright's own Chromium
  cannot play the lesson's video.
- When one fails, `apps/e2e/.data/report` has its trace. CI keeps the same folder for a week.

## Load tests

The launch numbers of section 11.8: 2,000 students start one exam within two minutes, save an answer
every 30 seconds and send it, while 1,000 others watch a lesson. k6 fails the run when it misses the
targets of 11.6.

**Never against production.** They fill the database with thousands of made-up students. The seed
stops when it finds an account that is not one of its own, so use a server with a new, empty
database, of the same size and settings as the real one.

1. Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) on a machine other than the
   server, near it.
2. Fill the server. `LOAD_DATABASE_URL` is the database's owner (the one migrations use), through an
   SSH tunnel; `JWT_SECRET` is that server's. Do it again before each exam run, and at most three
   hours before it.

   ```bash
   cd apps/e2e
   LOAD_SITE=https://load.example.com LOAD_DATABASE_URL=postgres://... JWT_SECRET=... node load/seed.ts
   ```

3. Run both at the same time, in two terminals:

   ```bash
   k6 run load/exam.js
   k6 run load/watch.js
   ```

When the targets are missed, look at the processor first: one copy of the API uses one core. Raise
`API_REPLICAS` in the server's `.env` while there are free cores, then take a larger server.

Smaller or larger: `STUDENTS` for the seed; `-e STUDENTS= -e START_SECONDS= -e SAVES= -e PACE=` for
the exam; `-e VIEWERS= -e MINUTES=` for watching.

`apps/e2e/.data/load.json` holds working access tokens of the made-up students. It is not committed;
delete it, and the database, when you are done.
