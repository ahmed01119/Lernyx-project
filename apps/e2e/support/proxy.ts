import { createServer, request } from 'node:http';
import { PORTS } from './settings.ts';

// One address for the site and the API, as Caddy gives them on a server (infra/deploy/Caddyfile).
createServer((req, res) => {
  const port = req.url?.startsWith('/api/') ? PORTS.api : PORTS.web;
  // The web server does not use it, and says so for each page.
  if (port === PORTS.web) delete req.headers['x-forwarded-for'];
  const onward = request(
    { host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  onward.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(onward);
}).listen(PORTS.site);
