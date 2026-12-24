'use strict';
// Home Assistant connection: WebSocket (states, registries, services) + REST (history, cameras).

const { t } = require('./i18n');

const REGISTRIES = {
  areas: 'config/area_registry/list',
  devices: 'config/device_registry/list',
  entities: 'config/entity_registry/list',
  labels: 'config/label_registry/list',
};
const REGISTRY_EVENTS = [
  'area_registry_updated',
  'device_registry_updated',
  'entity_registry_updated',
  'label_registry_updated',
];

class HomeAssistant {
  constructor({ url, token, log = console.log, pingMs = 30000 }) {
    this.url = url.replace(/\/+$/, '');
    this.token = token;
    this.log = log;
    this.pingMs = pingMs;
    this.states = new Map();
    this.registry = { areas: [], devices: [], entities: [], labels: [] };
    this.ready = false;
    this.error = t('Connecting to Home Assistant');
    this.version = 0; // bumped on every registry change
    this.pending = new Map();
    this.nextId = 1;
    this.retryMs = 1000;
    this.stopped = false;
  }

  start() {
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.registryTimer);
    this.drop(this.ws, t('Stopped'));
  }

  connect() {
    if (this.stopped) return;
    const ws = new WebSocket(this.url.replace(/^http/, 'ws') + '/api/websocket');
    this.ws = ws;
    this.connectTimer = setTimeout(() => this.drop(ws, t('Home Assistant is not responding')), 30000);
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      this.onMessage(ws, msg);
    };
    ws.onerror = () => this.drop(ws, t('Cannot connect to {0}', this.url));
    ws.onclose = () => this.drop(ws, t('Connection to Home Assistant was lost'));
  }

  drop(ws, reason, delay) {
    if (!ws || ws !== this.ws) return;
    this.ws = null;
    this.ready = false;
    this.error = reason;
    clearTimeout(this.connectTimer);
    clearInterval(this.pingTimer);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
    try {
      ws.close();
    } catch {
      // already closed
    }
    if (this.stopped) return;
    const wait = delay || this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, 60000);
    this.log(t('{0}. Retrying in {1} s.', reason, Math.round(wait / 1000)));
    this.retryTimer = setTimeout(() => this.connect(), wait);
  }

  onMessage(ws, msg) {
    switch (msg.type) {
      case 'auth_required':
        ws.send(JSON.stringify({ type: 'auth', access_token: this.token }));
        break;
      case 'auth_invalid':
        // Long pause, so that repeated attempts do not get this IP banned by HA.
        this.drop(ws, t('Home Assistant rejected the token (HA_TOKEN)'), 10 * 60000);
        break;
      case 'auth_ok':
        this.load(ws).catch((err) => this.drop(ws, t('Loading failed: {0}', err.message)));
        break;
      case 'event':
        this.onEvent(msg.event);
        break;
      case 'result':
      case 'pong': {
        const p = this.pending.get(msg.id);
        if (!p) break;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.type === 'pong' || msg.success) p.resolve(msg.result);
        else p.reject(new Error((msg.error && msg.error.message) || t('Home Assistant error')));
        break;
      }
      default:
    }
  }

  onEvent(event) {
    if (!event) return;
    if (event.event_type === 'state_changed') {
      const { entity_id: id, new_state: state } = event.data;
      if (state) this.states.set(id, state);
      else this.states.delete(id);
    } else if (REGISTRY_EVENTS.includes(event.event_type)) {
      clearTimeout(this.registryTimer);
      this.registryTimer = setTimeout(() => {
        this.loadRegistries().catch((err) => this.log(t('Registries: {0}', err.message)));
      }, 1000);
    }
  }

  async load(ws) {
    // Subscribe first, then read the states, so that no change is missed in between.
    await this.send({ type: 'subscribe_events', event_type: 'state_changed' });
    for (const type of REGISTRY_EVENTS) {
      await this.send({ type: 'subscribe_events', event_type: type }).catch((err) =>
        this.log(t('Subscription {0}: {1}', type, err.message)));
    }
    const [states] = await Promise.all([this.send({ type: 'get_states' }), this.loadRegistries()]);
    if (ws !== this.ws) return;
    this.states = new Map(states.map((s) => [s.entity_id, s]));
    clearTimeout(this.connectTimer);
    this.ready = true;
    this.error = null;
    this.retryMs = 1000;
    this.version++;
    this.log(t('Connected to {0}, entities: {1}', this.url, this.states.size));
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping' }).catch(() => this.drop(ws, t('Home Assistant is not responding')));
    }, this.pingMs);
  }

  async loadRegistries() {
    const keys = Object.keys(REGISTRIES);
    const lists = await Promise.all(keys.map((k) => this.send({ type: REGISTRIES[k] })));
    this.registry = Object.fromEntries(keys.map((k, i) => [k, lists[i]]));
    this.version++;
  }

  send(message, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) {
        reject(new Error(this.error || t('Home Assistant is not connected')));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(t('Home Assistant did not respond in time')));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...message, id }));
    });
  }

  callService(domain, service, entityId, data = {}) {
    return this.send({
      type: 'call_service',
      domain,
      service,
      service_data: data,
      target: { entity_id: entityId },
    });
  }

  rest(path, options = {}) {
    return fetch(this.url + path, {
      ...options,
      headers: { Authorization: `Bearer ${this.token}` },
    });
  }

  // Returns [{date, value}] within the time range (ms).
  async history(entityId, start, end) {
    const DAY = 86400000;
    if (end - start > 2 * DAY) {
      const res = await this.send({
        type: 'recorder/statistics_during_period',
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        statistic_ids: [entityId],
        period: end - start > 31 * DAY ? 'day' : 'hour',
        types: ['mean', 'state'],
      }, 30000);
      const points = ((res && res[entityId]) || [])
        .map((p) => ({ date: new Date(p.start).getTime(), value: p.mean ?? p.state }))
        .filter((p) => Number.isFinite(p.value));
      if (points.length) return points;
    }
    const query = new URLSearchParams({
      filter_entity_id: entityId,
      end_time: new Date(end).toISOString(),
    });
    const res = await this.rest(
      `/api/history/period/${encodeURIComponent(new Date(start).toISOString())}?${query}&minimal_response&no_attributes`,
      { signal: AbortSignal.timeout(30000) },
    );
    if (!res.ok) throw new Error(t('History: HTTP {0}', res.status));
    const [rows = []] = await res.json();
    const points = rows
      .filter((r) => r.state !== '' && Number.isFinite(Number(r.state)))
      .map((r) => ({ date: new Date(r.last_changed).getTime(), value: Number(r.state) }));
    const step = Math.ceil(points.length / 500);
    return step > 1 ? points.filter((_, i) => i % step === 0 || i === points.length - 1) : points;
  }
}

module.exports = { HomeAssistant };
