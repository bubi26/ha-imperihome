'use strict';
// HTTP server with the ImperiHome Standard System (ISS) interface.

const http = require('node:http');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { HomeAssistant } = require('./ha');
const { buildDevices, actionToService, ActionError } = require('./mapping');
const { t, setLanguage, language } = require('./i18n');

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const digest = (s) => crypto.createHash('sha256').update(s).digest();

function authorized(req, auth) {
  if (!auth) return true;
  const [scheme, value = ''] = (req.headers.authorization || '').split(' ');
  if (scheme.toLowerCase() !== 'basic') return false;
  const given = Buffer.from(value, 'base64').toString('utf8');
  return crypto.timingSafeEqual(digest(given), digest(`${auth.user}:${auth.pass}`));
}

function statusPage(ha, devices, config, baseUrl) {
  const e = (text) => escapeHtml(t(text));
  const haLink = (path, text) => `<a href="${escapeHtml(config.url.replace(/\/+$/, '') + path)}">${e(text)}</a>`;
  const rows = devices.map((d) => `<tr><td>${escapeHtml(d.room.name)}</td><td>${escapeHtml(d.feed.name)}</td>
<td>${escapeHtml(d.feed.type)}</td><td><code>${escapeHtml(d.entityId)}</code></td></tr>`).join('\n');
  return `<!doctype html><html lang="${language()}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Home Assistant – ImperiHome</title>
<style>body{font:16px system-ui;max-width:60rem;margin:2rem auto;padding:0 1rem;color-scheme:light dark}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:.4rem;border-bottom:1px solid #8885}</style>
<h1>Home Assistant – ImperiHome</h1>
<p>Home Assistant: <b>${ha.ready ? e('connected') : escapeHtml(ha.error)}</b></p>
<p>${e('Address for ImperiHome')}: <code>${escapeHtml(baseUrl)}</code></p>
<h2>${e('What to change and where')}</h2>
<p>${e('Everything is edited in Home Assistant and shows up here without a restart.')}
${config.mode === 'auto' ? e('Mode auto also shows common entities from all areas.') : ''}</p>
<ul><li>${haLink('/config/areas/dashboard', 'Rooms are Home Assistant areas')}</li>
<li>${haLink('/config/labels', 'Add devices: put this label on an entity, device or area')}: <code>${escapeHtml(config.label)}</code></li>
<li>${haLink('/config/labels', 'Hide devices: put this label on an entity or device')}: <code>${escapeHtml(config.hideLabel)}</code></li></ul>
<h2>${e('Devices')} (${devices.length})</h2>
<table><tr><th>${e('Room')}</th><th>${e('Name')}</th><th>${e('Type')}</th><th>${e('Entity')}</th></tr>
${rows}</table></html>`;
}

function createApp(ha, config) {
  const options = { mode: config.mode, label: config.label, hideLabel: config.hideLabel };
  const list = (baseUrl) => buildDevices(ha, options, { baseUrl, auth: config.auth });
  const find = (id) => list('').find((d) => d.feed.id === id);

  async function handle(req, res) {
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const fail = (code, errormsg) => json(code, { success: false, errormsg });

    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, t('Only GET is allowed'));
    let path;
    try {
      path = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return fail(400, t('Invalid address'));
    }
    if (path[0] === 'health') return json(ha.ready ? 200 : 503, { ok: ha.ready });
    if (!authorized(req, config.auth)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="ImperiHome"');
      return fail(401, t('Wrong user name or password'));
    }

    const baseUrl = `http://${req.headers.host || 'localhost'}`;
    if (path.length === 0) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(statusPage(ha, ha.ready ? list(baseUrl) : [], config, baseUrl));
    }
    if (path[0] === 'system' && path.length === 1) return json(200, { id: 'ha-imperihome', apiversion: 1 });
    if (!ha.ready) return fail(503, ha.error);

    if (path[0] === 'rooms' && path.length === 1) {
      const rooms = new Map(list(baseUrl).map((d) => [d.room.id, d.room]));
      return json(200, { rooms: [...rooms.values()].sort((a, b) => a.name.localeCompare(b.name, language())) });
    }
    if (path[0] === 'devices' && path.length === 1) {
      return json(200, { devices: list(baseUrl).map((d) => d.feed) });
    }
    if (path[0] === 'devices' && path[2] === 'action' && path[3]) {
      const device = find(path[1]);
      if (!device) return fail(404, t('Unknown device'));
      // The value may contain a slash (e.g. an option of a select).
      const value = path.length > 4 ? path.slice(4).join('/') : undefined;
      try {
        const [domain, service, data] = actionToService(ha.states.get(device.entityId), path[3], value);
        await ha.callService(domain, service, device.entityId, data);
        return json(200, { success: true, errormsg: '' });
      } catch (err) {
        ha.log(`${device.entityId} ${path[3]}: ${err.message}`);
        return fail(err instanceof ActionError ? 400 : 502, err.message);
      }
    }
    if (path[0] === 'devices' && path[3] === 'histo' && path.length === 6) {
      const device = find(path[1]);
      const source = device && device.history[path[2].toLowerCase()];
      if (!source) return fail(404, t('History is not available'));
      const start = Number(path[4]);
      const end = Number(path[5]);
      if (!(start > 0 && end > start && end < 8.64e15)) return fail(400, t('Invalid range'));
      const points = await ha.history(source.entityId, start, end);
      return json(200, {
        values: points.map((p) => ({ date: p.date, value: Number((p.value * source.factor).toFixed(3)) })),
      });
    }
    const camera = path[0] === 'camera' && path.length === 2 && /^(camera-\w+)\.(jpg|mjpeg)$/.exec(path[1]);
    if (camera) {
      const device = find(camera[1]);
      if (!device) return fail(404, t('Unknown camera'));
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      const api = camera[2] === 'jpg' ? 'camera_proxy' : 'camera_proxy_stream';
      const upstream = await ha.rest(`/api/${api}/${device.entityId}`, { signal: abort.signal });
      if (!upstream.ok || !upstream.body) return fail(502, t('Camera: HTTP {0}', upstream.status));
      res.writeHead(200, {
        'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
        'Cache-Control': 'no-store',
      });
      return pipeline(Readable.fromWeb(upstream.body), res);
    }
    return fail(404, t('Unknown address'));
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      ha.log(`${req.url}: ${err.message}`);
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, errormsg: err.message }));
    });
  });
}

function readConfig(env) {
  setLanguage(env.UI_LANG || 'en');
  const config = {
    url: env.HA_URL,
    token: env.HA_TOKEN,
    port: Number(env.PORT || 3002),
    mode: env.EXPOSE || 'label',
    label: env.LABEL || 'imperihome',
    hideLabel: env.HIDE_LABEL || 'imperihome_hidden',
    auth: env.AUTH_USER && env.AUTH_PASS ? { user: env.AUTH_USER, pass: env.AUTH_PASS } : null,
  };
  if (!/^https?:\/\//.test(config.url || '')) throw new Error(t('Set HA_URL, e.g. http://homeassistant.local:8123'));
  if (!config.token) throw new Error(t('Set HA_TOKEN (a long-lived access token from your Home Assistant profile)'));
  if (!['label', 'auto'].includes(config.mode)) throw new Error(t('EXPOSE must be label or auto'));
  const loginOff = env.AUTH_DISABLED === 'true' && !env.AUTH_USER && !env.AUTH_PASS;
  if (!config.auth && !loginOff) {
    throw new Error(t('Set AUTH_USER and AUTH_PASS (or AUTH_DISABLED=true to allow access without a login)'));
  }
  return config;
}

if (require.main === module) {
  let config;
  try {
    config = readConfig(process.env);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const ha = new HomeAssistant(config);
  const server = createApp(ha, config);
  ha.start();
  server.listen(config.port, () => {
    console.log(t('ImperiHome interface is listening on port {0}', config.port));
    if (!config.auth) console.warn(t('Warning: login is disabled, anyone on the network can control the devices.'));
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      ha.stop();
      server.closeAllConnections();
      server.close(() => process.exit(0));
    });
  }
}

module.exports = { createApp, readConfig };
