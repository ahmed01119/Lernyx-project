import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentSecurityPolicy, inlineScripts, STYLESHEET_SWITCH } from './content-security';

// Web server for staging and production: static files, the prerendered landing page and the
// browser app. The API runs separately; the reverse proxy sends /api to it (infra/deploy).

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
app.disable('x-powered-by');
const angularApp = new AngularNodeAppEngine();

// Runtime settings for the browser (src/app/core/observability/sentry.ts), so one image serves
// every environment. `<` is escaped so the values cannot close the script.
const runtimeConfig = JSON.stringify({
  sentryDsn: process.env['SENTRY_DSN_WEB'] || undefined,
  environment: process.env['APP_ENV'] ?? 'local',
  release: process.env['APP_VERSION'] ?? 'dev',
  supportEmail: process.env['SUPPORT_EMAIL'] || undefined,
  operatorName: process.env['OPERATOR_NAME'] || undefined,
  operatorAddress: process.env['OPERATOR_ADDRESS'] || undefined,
}).replaceAll('<', '\\u003c');

// Zod writes itself faster code where it may. The pages' security policy does not allow that, and
// even trying is reported by the browser. A schema reads this when it is made, so it is said here,
// before the app's own files load: the bundler does not keep the order of modules inside them.
const zodConfig = 'globalThis.__zod_globalConfig = { jitless: true };';

app.get('/app-config.js', (_req, res) => {
  res
    .type('application/javascript')
    .set('Cache-Control', 'no-store')
    .send(`window.__LX_CONFIG__ = ${runtimeConfig};\n${zodConfig}\n`);
});

// Liveness for the container platform.
app.get('/healthz', (_req, res) => {
  res.type('text/plain').set('Cache-Control', 'no-store').send('ok');
});

// The PDF reader's own files (M2.4b) keep their names between releases, so they are checked again.
app.use('/pdfjs', express.static(join(browserDistFolder, 'pdfjs'), { maxAge: 0, index: false }));

// Pages say what they may load and run (M12.1). The dev server has no built index files and writes
// scripts of its own into the page, so it goes without.
const indexFiles = [
  join(import.meta.dirname, 'index.server.html'),
  join(browserDistFolder, 'index.csr.html'),
].filter((file) => existsSync(file));
const pagePolicy = contentSecurityPolicy(
  [...indexFiles.flatMap((file) => inlineScripts(readFileSync(file, 'utf8'))), STYLESHEET_SWITCH],
  {
    livekitUrl: process.env['LIVEKIT_URL'],
    sentryDsn: process.env['SENTRY_DSN_WEB'],
    videoHost: process.env['BUNNY_STREAM_HOST'],
  },
);
if (indexFiles.length > 0) {
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', pagePolicy);
    next();
  });
}

// Static files (hashed bundles, fonts) are cached for a year; pages go through the handler below.
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

// A file that is not there, most often one of an older version somebody still has open. Without this it
// would be answered with a page, which the browser cannot run and Cloudflare would keep.
app.use((req, res, next) => {
  if (!/^\/[^/]+\.(js|css|map|woff2)$/.test(req.path)) {
    next();
    return;
  }
  res.status(404).type('text/plain').set('Cache-Control', 'no-store').send('not found');
});

// A teacher's own platform (M2.5b): an old address, or a platform that stopped, sends the visitor
// on before any page is drawn. The API answers from its cache; if it cannot be reached, the page
// is drawn as usual and the browser asks again.
const apiOrigin = (process.env['API_INTERNAL_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
app.use((req, res, next) => {
  const host = req.headers.host;
  if (req.method !== 'GET' || !host) {
    next();
    return;
  }
  const headers: Record<string, string> = {};
  if (req.ip) headers['x-forwarded-for'] = req.ip;
  fetch(`${apiOrigin}/api/v1/public/platform?host=${encodeURIComponent(host)}`, {
    headers,
    signal: AbortSignal.timeout(3000),
  })
    .then((answer) => (answer.ok ? answer.json() : null))
    .then((body: { data?: { kind: string; to?: string; keepPath?: boolean } } | null) => {
      const data = body?.data;
      if (data?.kind === 'MOVED' && data.to) {
        res.redirect(302, data.keepPath ? data.to + req.originalUrl : data.to);
        return;
      }
      next();
    })
    .catch(() => next());
});

// Everything else: the page rendered here, or the browser app shell.
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  const server = app.listen(port, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Web server listening on port ${port}`);
  });
  // Longer than Caddy keeps an idle connection (2 minutes), so it never sends a page's request on
  // one that is being closed here.
  server.keepAliveTimeout = 150_000;
}

/** Request handler used by the Angular CLI (dev server and build). */
export const reqHandler = createNodeRequestHandler(app);
