'use strict';
// Maps Home Assistant entities to ImperiHome devices (ISS API) and actions back to services.

const { t, language } = require('./i18n');

const COLOR_MODES = ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'];
const COVER_SET_POSITION = 4;
const COVER_STOP = 8;
const FAN_SET_SPEED = 1;

const MOTION = ['motion', 'occupancy', 'presence', 'moving', 'vibration'];
const DOOR = ['door', 'window', 'opening', 'garage_door'];
const ALERTS = { smoke: 'DevSmoke', gas: 'DevSmoke', carbon_monoxide: 'DevCO2Alert', moisture: 'DevFlood' };

// device_class -> [ImperiHome type, parameter key]
const SENSORS = {
  temperature: ['DevTemperature', 'Value'],
  humidity: ['DevHygrometry', 'Value'],
  power: ['DevElectricity', 'Watts'],
  energy: ['DevElectricity', 'ConsoTotal'],
  pressure: ['DevPressure', 'Value'],
  atmospheric_pressure: ['DevPressure', 'Value'],
  illuminance: ['DevLuminosity', 'Value'],
  carbon_dioxide: ['DevCO2', 'Value'],
  sound_pressure: ['DevNoise', 'Value'],
  wind_speed: ['DevWind', 'Speed'],
  precipitation: ['DevRain', 'Accumulation'],
  precipitation_intensity: ['DevRain', 'Value'],
};
// Units ImperiHome expects for electricity.
const UNIT_FACTORS = {
  Watts: { unit: 'W', factors: { mW: 0.001, W: 1, kW: 1000, MW: 1e6 } },
  ConsoTotal: { unit: 'kWh', factors: { Wh: 0.001, kWh: 1, MWh: 1000 } },
};

// What is exposed automatically (auto mode, or the label on a device/area).
// Locks, alarms, garage doors, cameras, scripts and buttons need the label on the entity itself.
const AUTO_DOMAINS = ['light', 'switch', 'climate', 'fan', 'scene', 'input_boolean'];
const AUTO_BINARY = ['motion', 'presence', ...DOOR, ...Object.keys(ALERTS)];
const GATE_COVERS = ['garage', 'gate', 'door'];

const RUNNABLE = {
  scene: ['scene', 'turn_on'],
  script: ['script', 'turn_on'],
  button: ['button', 'press'],
  input_button: ['input_button', 'press'],
};
const COMMANDS = {
  vacuum: { Start: 'start', Pause: 'pause', Dock: 'return_to_base' },
  lawn_mower: { Start: 'start_mowing', Pause: 'pause', Dock: 'dock' },
  media_player: {
    Play: 'media_play',
    Pause: 'media_pause',
    Next: 'media_next_track',
    Previous: 'media_previous_track',
    'Turn off': 'turn_off',
  },
};
const commandsFor = (domain) =>
  Object.fromEntries(Object.entries(COMMANDS[domain] || {}).map(([label, service]) => [t(label), service]));

const domainOf = (entityId) => entityId.slice(0, entityId.indexOf('.'));
// A dot in the id could cause trouble in URLs; a dash never occurs in an entity_id.
const toId = (entityId) => entityId.replace('.', '-');
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const time = (state) => String(new Date(state.last_changed).getTime() || 0);
const param = (key, value, extra) => ({ key, value: String(value), ...extra });
const numeric = (s) => s !== '' && s !== null && Number.isFinite(Number(s));

function autoAllowed(state) {
  const domain = domainOf(state.entity_id);
  const cls = state.attributes.device_class;
  if (AUTO_DOMAINS.includes(domain)) return true;
  if (domain === 'cover') return !GATE_COVERS.includes(cls);
  if (domain === 'binary_sensor') return AUTO_BINARY.includes(cls);
  if (domain === 'sensor') return cls in SENSORS;
  return false;
}

// Selects entities: returns [{state, room, deviceId}]
function selectEntities({ states, registry }, { mode, label, hideLabel }) {
  const matcher = (name) => {
    const wanted = name.toLowerCase();
    const ids = new Set(registry.labels
      .filter((l) => l.label_id === wanted || l.name.toLowerCase() === wanted)
      .map((l) => l.label_id));
    return (item) => Boolean(item && (item.labels || []).some((l) => ids.has(l)));
  };
  const labelled = matcher(label);
  const hidden = matcher(hideLabel);
  const entities = new Map(registry.entities.map((e) => [e.entity_id, e]));
  const devices = new Map(registry.devices.map((d) => [d.id, d]));
  const areas = new Map(registry.areas.map((a) => [a.area_id, a]));

  const out = [];
  for (const state of states.values()) {
    const entry = entities.get(state.entity_id);
    const device = entry && devices.get(entry.device_id);
    const area = areas.get((entry && entry.area_id) || (device && device.area_id));
    if (hidden(entry) || hidden(device)) continue; // hiding always wins
    if (!labelled(entry)) {
      const group = mode === 'auto' ? Boolean(area) : labelled(device) || labelled(area);
      if (!group || !entry || entry.hidden_by || entry.entity_category || !autoAllowed(state)) continue;
    }
    out.push({
      state,
      room: area ? { id: area.area_id, name: area.name } : { id: 'other', name: t('Other') },
      deviceId: entry && entry.device_id,
    });
  }
  return out;
}

function sensorParam(state, key) {
  const native = state.attributes.unit_of_measurement || '';
  const conv = UNIT_FACTORS[key];
  const factor = conv ? conv.factors[native] ?? 1 : 1;
  const value = numeric(state.state) ? Number((Number(state.state) * factor).toFixed(3)) : 'N/A';
  return {
    param: param(key, value, { unit: conv ? conv.unit : native, graphable: 'true' }),
    source: { entityId: state.entity_id, factor },
  };
}

function choices(options) {
  // ImperiHome uses the comma as a separator.
  return Object.fromEntries(options.map((o) => [o.replaceAll(',', ';'), o]));
}

// Maps a single entity. history: parameter key (lower case) -> source entity.
function describe(state, context = {}) {
  const domain = domainOf(state.entity_id);
  const a = state.attributes;
  const on = state.state === 'on';
  const features = a.supported_features || 0;
  const status = param('Status', on ? 1 : 0);

  switch (domain) {
    case 'light': {
      const modes = a.supported_color_modes || [];
      const level = param('Level', on ? Math.max(1, Math.round(((a.brightness ?? 255) / 255) * 100)) : 0);
      if (modes.some((m) => COLOR_MODES.includes(m))) {
        const hex = (a.rgb_color || [255, 255, 255])
          .map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0')).join('');
        return {
          type: 'DevRGBLight',
          params: [status, param('dimmable', 1), level, param('whitechannel', 0), param('color', `ff${hex}`)],
        };
      }
      if (modes.some((m) => m !== 'onoff' && m !== 'unknown')) return { type: 'DevDimmer', params: [status, level] };
      return { type: 'DevSwitch', params: [status] };
    }
    case 'fan':
      if (features & FAN_SET_SPEED) {
        return { type: 'DevDimmer', params: [status, param('Level', on ? Math.round(a.percentage ?? 100) : 0)] };
      }
      return { type: 'DevSwitch', params: [status] };
    case 'switch':
    case 'input_boolean':
    case 'automation':
      return { type: 'DevSwitch', params: [status] };
    case 'lock':
      return { type: 'DevLock', params: [param('Status', state.state === 'locked' ? 1 : 0)] };
    case 'cover':
      return {
        type: 'DevShutter',
        params: [
          param('Level', Math.round(a.current_position ?? (state.state === 'closed' ? 0 : 100))),
          param('stopable', features & COVER_STOP ? 1 : 0),
          param('pulseable', features & COVER_SET_POSITION ? 0 : 1),
        ],
      };
    case 'climate':
      return {
        type: 'DevThermostat',
        params: [
          param('curmode', state.state),
          param('curtemp', a.current_temperature ?? a.temperature ?? 'N/A'),
          param('cursetpoint', a.temperature ?? a.target_temp_low ?? a.min_temp ?? 'N/A'),
          param('step', a.target_temp_step ?? 0.5),
          param('minVal', a.min_temp ?? 7),
          param('maxVal', a.max_temp ?? 35),
          param('availablemodes', (a.hvac_modes || []).join(',')),
        ],
      };
    case 'scene':
    case 'script':
    case 'button':
    case 'input_button': {
      const last = new Date(domain === 'script' ? a.last_triggered : state.state).getTime();
      return { type: 'DevScene', params: [param('LastRun', last || 0)] };
    }
    case 'select':
    case 'input_select': {
      const map = choices(a.options || []);
      return {
        type: 'DevMultiSwitch',
        params: [param('Value', state.state.replaceAll(',', ';')), param('Choices', Object.keys(map).join(','))],
      };
    }
    case 'vacuum':
    case 'lawn_mower':
    case 'media_player':
      return {
        type: 'DevMultiSwitch',
        params: [param('Value', state.state), param('Choices', Object.keys(commandsFor(domain)).join(','))],
      };
    case 'camera': {
      const base = `${context.baseUrl || ''}/camera/${toId(state.entity_id)}`;
      const params = [param('localjpegurl', `${base}.jpg`), param('localmjpegurl', `${base}.mjpeg`)];
      if (context.auth) params.push(param('Login', context.auth.user), param('Password', context.auth.pass));
      return { type: 'DevCamera', params };
    }
    case 'binary_sensor': {
      const cls = a.device_class;
      const type = (MOTION.includes(cls) && 'DevMotion') || (DOOR.includes(cls) && 'DevDoor') || ALERTS[cls];
      if (!type) return { type: 'DevGenericSensor', params: [param('Value', state.state)] };
      return {
        type,
        params: [
          param('armable', 0),
          param('ackable', 0),
          param('Armed', 1),
          param('Tripped', on ? 1 : 0),
          param('lasttrip', time(state)),
        ],
      };
    }
    case 'sensor':
    case 'number':
    case 'input_number': {
      const known = domain === 'sensor' && SENSORS[a.device_class];
      if (!known && !numeric(state.state)) break;
      const [type, key] = known || ['DevGenericSensor', 'Value'];
      const { param: p, source } = sensorParam(state, key);
      return { type, params: [p], history: { [key.toLowerCase()]: source } };
    }
    default:
  }
  return { type: 'DevGenericSensor', params: [param('Value', state.state)] };
}

// Joins two sensors of one device (temperature+humidity, power+energy),
// but only when the device has exactly one of each.
function pairSensors(items) {
  const byDevice = new Map();
  for (const item of items) {
    if (!item.deviceId || domainOf(item.state.entity_id) !== 'sensor') continue;
    const cls = item.state.attributes.device_class;
    const group = byDevice.get(item.deviceId) || {};
    (group[cls] = group[cls] || []).push(item);
    byDevice.set(item.deviceId, group);
  }
  const pairs = new Map(); // first -> second
  for (const g of byDevice.values()) {
    for (const [first, second] of [['temperature', 'humidity'], ['power', 'energy']]) {
      if ((g[first] || []).length === 1 && (g[second] || []).length === 1 && g[first][0].room.id === g[second][0].room.id) {
        pairs.set(g[first][0], g[second][0]);
      }
    }
  }
  return pairs;
}

// Device list: [{feed (JSON for ImperiHome), room, entityId, history}]
function buildDevices(ha, options, context) {
  const items = selectEntities(ha, options);
  const pairs = pairSensors(items);
  const merged = new Set(pairs.values());
  return items
    .filter((item) => !merged.has(item))
    .map((item) => {
      const { state, room } = item;
      let info = describe(state, context);
      const other = pairs.get(item);
      if (other) {
        const climate = state.attributes.device_class === 'temperature';
        const [k1, k2] = climate ? ['Temp', 'Hygro'] : ['Watts', 'ConsoTotal'];
        const one = sensorParam(state, k1);
        const two = sensorParam(other.state, k2);
        info = {
          type: climate ? 'DevTempHygro' : 'DevElectricity',
          params: [one.param, two.param],
          history: { [k1.toLowerCase()]: one.source, [k2.toLowerCase()]: two.source },
        };
      }
      return {
        entityId: state.entity_id,
        room,
        history: info.history || {},
        feed: {
          id: toId(state.entity_id),
          name: state.attributes.friendly_name || state.entity_id,
          type: info.type,
          room: room.id,
          params: info.params,
        },
      };
    })
    .sort((x, y) => x.feed.name.localeCompare(y.feed.name, language()));
}

class ActionError extends Error {}

// Returns [domain, service, data] for an ImperiHome action.
function actionToService(state, action, value) {
  const domain = domainOf(state.entity_id);
  const a = state.attributes;
  const features = a.supported_features || 0;
  const unsupported = () => new ActionError(t('Action {0} is not supported for {1}', action, state.entity_id));
  const number = () => {
    if (value === undefined || !numeric(value)) throw new ActionError(t('Invalid value: {0}', value));
    return Number(value);
  };

  switch (action) {
    case 'setStatus': {
      if (value !== '0' && value !== '1') throw new ActionError(t('Invalid value: {0}', value));
      const on = value === '1';
      if (domain === 'lock') return ['lock', on ? 'lock' : 'unlock', {}];
      if (['light', 'switch', 'fan', 'input_boolean', 'automation'].includes(domain)) {
        return [domain, on ? 'turn_on' : 'turn_off', {}];
      }
      throw unsupported();
    }
    case 'setLevel': {
      const level = clamp(Math.round(number()), 0, 100);
      if (domain === 'light') return level ? ['light', 'turn_on', { brightness_pct: level }] : ['light', 'turn_off', {}];
      if (domain === 'fan' && features & FAN_SET_SPEED) return ['fan', 'set_percentage', { percentage: level }];
      if (domain === 'cover') {
        if (features & COVER_SET_POSITION) return ['cover', 'set_cover_position', { position: level }];
        return ['cover', level >= 50 ? 'open_cover' : 'close_cover', {}];
      }
      throw unsupported();
    }
    case 'setColor': {
      const hex = /^#?(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(value || '');
      if (domain !== 'light') throw unsupported();
      if (!hex) throw new ActionError(t('Invalid color: {0}', value));
      return ['light', 'turn_on', { rgb_color: [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) }];
    }
    case 'stopShutter':
      if (domain !== 'cover') throw unsupported();
      return ['cover', 'stop_cover', {}];
    case 'pulseShutter': {
      const service = { up: 'open_cover', down: 'close_cover', stop: 'stop_cover' }[String(value).toLowerCase()];
      if (domain !== 'cover' || !service) throw unsupported();
      return ['cover', service, {}];
    }
    case 'setSetPoint':
      if (domain !== 'climate') throw unsupported();
      return ['climate', 'set_temperature', { temperature: number() }];
    case 'setMode':
      if (domain !== 'climate' || !(a.hvac_modes || []).includes(value)) throw unsupported();
      return ['climate', 'set_hvac_mode', { hvac_mode: value }];
    case 'launchScene':
    case 'pulse':
      if (!RUNNABLE[domain]) throw unsupported();
      return [...RUNNABLE[domain], {}];
    case 'setChoice': {
      if (domain === 'select' || domain === 'input_select') {
        const map = choices(a.options || []);
        if (!Object.hasOwn(map, value)) throw new ActionError(t('Unknown option: {0}', value));
        return [domain, 'select_option', { option: map[value] }];
      }
      const commands = commandsFor(domain);
      if (!Object.hasOwn(commands, value)) throw unsupported();
      return [domain, commands[value], {}];
    }
    default:
      throw unsupported();
  }
}

module.exports = { buildDevices, actionToService, ActionError };
