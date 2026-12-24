'use strict';
// Tests the whole bridge against a mock Home Assistant (WebSocket + REST).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { HomeAssistant } = require('../src/ha');
const { createApp, readConfig } = require('../src/server');
const { setLanguage, TRANSLATIONS } = require('../src/i18n');
const fs = require('node:fs');

const T = '2026-01-01T10:00:00.000Z';
const TOKEN = 'test-token';
const st = (entity_id, state, attributes = {}) => ({ entity_id, state, attributes: { friendly_name: entity_id, ...attributes }, last_changed: T });
const STATES = [
  st('light.rgb', 'on', { brightness: 128, supported_color_modes: ['color_temp', 'xy'], rgb_color: [255, 16, 0] }),
  st('light.dim', 'off', { brightness: null, supported_color_modes: ['color_temp'] }),
  st('light.onoff', 'on', { supported_color_modes: ['onoff'] }),
  st('cover.roleta', 'open', { current_position: 30, supported_features: 15 }),
  st('cover.garaz', 'closed', { device_class: 'garage', supported_features: 11 }),
  st('climate.dom', 'heat', { hvac_modes: ['off', 'heat'], temperature: 23.5, current_temperature: 21, min_temp: 5, max_temp: 35 }),
  st('sensor.t', '21.5', { device_class: 'temperature', unit_of_measurement: '°C' }),
  st('sensor.h', 'unavailable', { device_class: 'humidity', unit_of_measurement: '%' }),
  st('sensor.p', '1.5', { device_class: 'power', unit_of_measurement: 'kW' }),
  st('sensor.diag', '3', { device_class: 'temperature', unit_of_measurement: '°C' }),
  st('binary_sensor.pohyb', 'on', { device_class: 'motion' }),
  st('lock.dvere', 'locked'),
  st('select.rezim', 'A, B', { options: ['A, B', 'C/D'] }),
  st('script.dobru_noc', 'off', { last_triggered: T }),
  st('camera.dvor', 'idle'),
  st('switch.bez_oblasti', 'on'),
  st('switch.rack', 'on'),
  st('switch.chladnicka', 'on'),
];
const entry = (entity_id, o = {}) => ({ entity_id, area_id: 'obyvacka', device_id: null, labels: [], hidden_by: null, entity_category: null, ...o });
const LABELLED = { labels: ['imperihome'] };
const OVERRIDES = {
  'sensor.t': { device_id: 'd1', area_id: null },
  'sensor.h': { device_id: 'd1', area_id: null },
  'sensor.p': { area_id: 'garaz' },
  'sensor.diag': { entity_category: 'diagnostic' },
  'cover.garaz': { area_id: 'garaz' },
  'lock.dvere': LABELLED,
  'select.rezim': LABELLED,
  'script.dobru_noc': LABELLED,
  'camera.dvor': LABELLED,
  'switch.bez_oblasti': { area_id: null },
  'switch.rack': { labels: ['imperihome', 'imperihome_hidden'] },
  'switch.chladnicka': { device_id: 'd2' },
};
const REG = {
  'config/area_registry/list': [{ area_id: 'obyvacka', name: 'Obývačka', labels: [] }, { area_id: 'garaz', name: 'Garáž', labels: ['imperihome'] }],
  'config/device_registry/list': [{ id: 'd1', area_id: 'obyvacka', labels: [] }, { id: 'd2', area_id: 'obyvacka', labels: ['imperihome_hidden'] }],
  'config/label_registry/list': [{ label_id: 'imperihome', name: 'ImperiHome' }, { label_id: 'imperihome_hidden', name: 'imperihome_hidden' }],
  'config/entity_registry/list': STATES.map((s) => entry(s.entity_id, OVERRIDES[s.entity_id])),
};

function frame(obj) {
  const data = Buffer.from(JSON.stringify(obj));
  const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
  return Buffer.concat([head, data]);
}

async function mockHa() {
  const calls = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end();
    if (req.url.startsWith('/api/camera_proxy/camera.dvor')) return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end('JPEG');
    if (req.url.startsWith('/api/history/period/')) {
      return res.end(JSON.stringify([[{ state: '1', last_changed: T }, { state: 'unavailable', last_changed: T }, { state: '2', last_changed: T }]]));
    }
    return res.writeHead(404).end();
  });
  server.on('upgrade', (req, socket) => {
    const key = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write(frame({ type: 'auth_required' }));
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 6) {
        let len = buf[1] & 127;
        let off = 2;
        if (len === 126) {
          len = buf.readUInt16BE(2);
          off = 4;
        }
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4);
        const body = Buffer.from(buf.subarray(off + 4, off + 4 + len)).map((b, i) => b ^ mask[i % 4]);
        const op = buf[0] & 15;
        buf = buf.subarray(off + 4 + len);
        if (op !== 1) {
          socket.end();
          return;
        }
        const m = JSON.parse(Buffer.from(body).toString());
        if (m.type === 'auth') {
          socket.write(frame({ type: m.access_token === TOKEN ? 'auth_ok' : 'auth_invalid' }));
          continue;
        }
        if (m.type === 'call_service') calls.push(m);
        let result = null;
        if (m.type === 'get_states') result = STATES;
        else if (REG[m.type]) result = REG[m.type];
        else if (m.type === 'recorder/statistics_during_period') result = { [m.statistic_ids[0]]: [{ start: 1000, mean: 1.5 }] };
        const success = m.service !== 'unlock';
        socket.write(frame({ id: m.id, type: 'result', success, result, error: success ? undefined : { message: 'denied' } }));
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    calls,
    url: `http://127.0.0.1:${server.address().port}`,
    push: (event) => sockets.forEach((s) => s.write(frame({ type: 'event', event }))),
    dropAll: () => sockets.forEach((s) => s.destroy()),
    close: () => {
      sockets.forEach((s) => s.destroy());
      server.closeAllConnections();
      server.close();
    },
  };
}

async function until(fn) {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Condition was not met');
}

async function setup(t, extra = {}, token = TOKEN) {
  const mock = await mockHa();
  const ha = new HomeAssistant({ url: mock.url, token, log: () => {} });
  const server = createApp(ha, { url: mock.url, mode: 'auto', label: 'imperihome', hideLabel: 'imperihome_hidden', auth: null, ...extra });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  ha.start();
  t.after(() => {
    ha.stop();
    server.closeAllConnections();
    server.close();
    mock.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path, headers) => {
    const res = await fetch(base + path, { headers });
    return { status: res.status, body: await res.json() };
  };
  if (token === TOKEN) await until(() => ha.ready);
  const devices = async () => Object.fromEntries((await get('/devices')).body.devices.map((d) => [d.id, d]));
  return { mock, ha, base, get, devices };
}
const val = (d, key) => d.params.find((p) => p.key === key).value;

test('system, rooms and devices in auto mode', async (t) => {
  const { get, base, devices } = await setup(t);
  assert.deepEqual((await get('/system')).body, { id: 'ha-imperihome', apiversion: 1 });
  assert.deepEqual((await get('/rooms')).body.rooms, [{ id: 'garaz', name: 'Garáž' }, { id: 'obyvacka', name: 'Obývačka' }]);
  assert.match(await (await fetch(base)).text(), /light\.rgb/);
  const d = await devices();
  assert.equal(d['light-rgb'].type, 'DevRGBLight');
  assert.equal(val(d['light-rgb'], 'Level'), '50');
  assert.equal(val(d['light-rgb'], 'color'), 'ffff1000');
  assert.equal(d['light-dim'].type, 'DevDimmer');
  assert.equal(val(d['light-dim'], 'Level'), '0');
  assert.equal(d['light-onoff'].type, 'DevSwitch');
  assert.equal(val(d['cover-roleta'], 'Level'), '30');
  assert.equal(val(d['climate-dom'], 'cursetpoint'), '23.5');
  assert.equal(d['sensor-t'].type, 'DevTempHygro');
  assert.equal(val(d['sensor-t'], 'Temp'), '21.5');
  assert.equal(val(d['sensor-t'], 'Hygro'), 'N/A');
  assert.equal(val(d['sensor-p'], 'Watts'), '1500');
  assert.equal(val(d['binary_sensor-pohyb'], 'Tripped'), '1');
  assert.equal(d['lock-dvere'].type, 'DevLock');
  for (const id of ['sensor-h', 'sensor-diag', 'cover-garaz', 'switch-bez_oblasti', 'switch-rack', 'switch-chladnicka']) assert.equal(d[id], undefined, id);
});

test('label mode exposes only labelled items', async (t) => {
  const { devices } = await setup(t, { mode: 'label' });
  assert.deepEqual(Object.keys(await devices()).sort(), ['camera-dvor', 'lock-dvere', 'script-dobru_noc', 'select-rezim', 'sensor-p']);
});

test('actions call the right services', async (t) => {
  const { get, mock } = await setup(t);
  const cases = [
    ['light-onoff/action/setStatus/0', 'light.turn_off', {}],
    ['light-dim/action/setLevel/40', 'light.turn_on', { brightness_pct: 40 }],
    ['light-rgb/action/setColor/ff0080ff', 'light.turn_on', { rgb_color: [0, 128, 255] }],
    ['cover-roleta/action/setLevel/70', 'cover.set_cover_position', { position: 70 }],
    ['cover-roleta/action/stopShutter', 'cover.stop_cover', {}],
    ['climate-dom/action/setSetPoint/22.5', 'climate.set_temperature', { temperature: 22.5 }],
    ['climate-dom/action/setMode/off', 'climate.set_hvac_mode', { hvac_mode: 'off' }],
    ['script-dobru_noc/action/launchScene', 'script.turn_on', {}],
    ['select-rezim/action/setChoice/A%3B%20B', 'select.select_option', { option: 'A, B' }],
    ['select-rezim/action/setChoice/C/D', 'select.select_option', { option: 'C/D' }],
  ];
  for (const [path, service, data] of cases) {
    const res = await get(`/devices/${path}`);
    assert.equal(res.status, 200, path);
    const call = mock.calls.at(-1);
    assert.equal(`${call.domain}.${call.service}`, service);
    assert.deepEqual(call.service_data, data);
    assert.equal(call.target.entity_id.replace('.', '-'), path.split('/')[0]);
  }
  const before = mock.calls.length;
  for (const [path, status] of [
    ['cover-garaz/action/setLevel/100', 404],
    ['switch-rack/action/setStatus/0', 404],
    ['switch-chladnicka/action/setStatus/0', 404],
    ['light-dim/action/setLevel/abc', 400],
    ['light-dim/action/setLevel', 400],
    ['light-dim/action/setStatus', 400],
    ['climate-dom/action/setMode/cool', 400],
    ['sensor-t/action/setStatus/1', 400],
  ]) {
    assert.equal((await get(`/devices/${path}`)).status, status, path);
  }
  assert.equal(mock.calls.length, before);
  const denied = await get('/devices/lock-dvere/action/setStatus/0');
  assert.equal(denied.status, 502);
  assert.equal(denied.body.errormsg, 'denied');
});

test('history, unit conversion and camera', async (t) => {
  const { get, base } = await setup(t);
  const now = Date.now();
  const short = await get(`/devices/sensor-p/Watts/histo/${now - 3600000}/${now}`);
  assert.deepEqual(short.body.values.map((v) => v.value), [1000, 2000]);
  const long = await get(`/devices/sensor-t/temp/histo/${now - 7 * 86400000}/${now}`);
  assert.deepEqual(long.body.values, [{ date: 1000, value: 1.5 }]);
  assert.equal((await get('/devices/sensor-p/Watts/histo/5/1')).status, 400);
  assert.equal(await (await fetch(`${base}/camera/camera-dvor.jpg`)).text(), 'JPEG');
  assert.equal((await fetch(`${base}/camera/camera-ina.jpg`)).status, 404);
});

test('live changes and reconnect', async (t) => {
  const { devices, mock, ha } = await setup(t);
  mock.push({
    event_type: 'state_changed',
    data: { entity_id: 'cover.roleta', new_state: st('cover.roleta', 'closed', { current_position: 0, supported_features: 15 }) },
  });
  await until(async () => val((await devices())['cover-roleta'], 'Level') === '0');
  mock.dropAll();
  await until(() => !ha.ready);
  await until(() => ha.ready);
  assert.equal(val((await devices())['cover-roleta'], 'Level'), '30');
});

test('login and wrong token', async (t) => {
  const { get } = await setup(t, { auth: { user: 'u', pass: 'p:1' } });
  assert.equal((await get('/devices')).status, 401);
  assert.equal((await get('/devices', { Authorization: `Basic ${btoa('u:zle')}` })).status, 401);
  assert.equal((await get('/devices', { Authorization: `Basic ${btoa('u:p:1')}` })).status, 200);
  assert.equal((await get('/health')).status, 200);
  const bad = await setup(t, {}, 'wrong');
  await until(() => /rejected the token/.test(bad.ha.error));
  assert.equal((await bad.get('/devices')).status, 503);
});

test('configuration checks', () => {
  assert.throws(() => readConfig({}), /HA_URL/);
  const base = { HA_URL: 'http://x', HA_TOKEN: 't' };
  assert.throws(() => readConfig(base), /AUTH_USER/);
  assert.throws(() => readConfig({ ...base, AUTH_USER: 'u' }), /AUTH_USER/);
  assert.throws(() => readConfig({ ...base, AUTH_USER: 'u', AUTH_DISABLED: 'true' }), /AUTH_USER/);
  assert.throws(() => readConfig({ ...base, UI_LANG: 'xx' }), /UI_LANG/);
  assert.equal(readConfig({ ...base, AUTH_DISABLED: 'true' }).auth, null);
  const config = readConfig({ ...base, AUTH_USER: 'u', AUTH_PASS: 'p' });
  assert.equal(config.port, 3002);
  assert.equal(config.hideLabel, 'imperihome_hidden');
});

test('Slovak texts', async (t) => {
  setLanguage('sk');
  t.after(() => setLanguage('en'));
  const { get, base } = await setup(t);
  assert.equal((await get('/devices/nope/action/setStatus/1')).body.errormsg, 'Neznáme zariadenie');
  const html = await (await fetch(base)).text();
  assert.match(html, /<html lang="sk">/);
  assert.match(html, /Miestnosti sú oblasti z Home Assistanta/);
});

test('every text used in the code has a translation', () => {
  const used = new Set(['Other', 'Start', 'Pause', 'Dock', 'Play', 'Next', 'Previous', 'Turn off']);
  for (const file of ['ha.js', 'mapping.js', 'server.js']) {
    const code = fs.readFileSync(`${__dirname}/../src/${file}`, 'utf8');
    for (const m of code.matchAll(/\b(?:t|e)\('([^']+)'/g)) used.add(m[1]);
    for (const m of code.matchAll(/haLink\('[^']+', '([^']+)'/g)) used.add(m[1]);
  }
  for (const [lang, texts] of Object.entries(TRANSLATIONS)) {
    if (lang !== 'en') assert.deepEqual([...used].filter((s) => !texts[s]), [], lang);
  }
});
