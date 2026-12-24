'use strict';
// Texts are written in English in the code; other languages are looked up here.

const TRANSLATIONS = {
  en: {},
  sk: {
    'Connecting to Home Assistant': 'Pripájam sa k Home Assistantu',
    'Home Assistant is not responding': 'Home Assistant neodpovedá',
    'Cannot connect to {0}': 'Nedá sa pripojiť na {0}',
    'Connection to Home Assistant was lost': 'Spojenie s Home Assistantom sa prerušilo',
    Stopped: 'Ukončené',
    '{0}. Retrying in {1} s.': '{0}. Ďalší pokus o {1} s.',
    'Home Assistant rejected the token (HA_TOKEN)': 'Home Assistant odmietol token (HA_TOKEN)',
    'Loading failed: {0}': 'Načítanie zlyhalo: {0}',
    'Home Assistant error': 'Chyba Home Assistanta',
    'Registries: {0}': 'Registre: {0}',
    'Subscription {0}: {1}': 'Odber {0}: {1}',
    'Connected to {0}, entities: {1}': 'Pripojené k {0}, entít: {1}',
    'Home Assistant is not connected': 'Home Assistant nie je pripojený',
    'Home Assistant did not respond in time': 'Home Assistant neodpovedal včas',
    'History: HTTP {0}': 'História: HTTP {0}',
    Other: 'Ostatné',
    Start: 'Štart',
    Pause: 'Pauza',
    Dock: 'Základňa',
    Play: 'Prehrať',
    Next: 'Ďalšia',
    Previous: 'Predošlá',
    'Turn off': 'Vypnúť',
    'Action {0} is not supported for {1}': 'Akcia {0} nie je pre {1} podporovaná',
    'Invalid value: {0}': 'Neplatná hodnota: {0}',
    'Invalid color: {0}': 'Neplatná farba: {0}',
    'Unknown option: {0}': 'Neznáma voľba: {0}',
    'Only GET is allowed': 'Povolené je len GET',
    'Invalid address': 'Neplatná adresa',
    'Wrong user name or password': 'Nesprávne meno alebo heslo',
    'Unknown device': 'Neznáme zariadenie',
    'History is not available': 'História nie je dostupná',
    'Invalid range': 'Neplatný rozsah',
    'Unknown camera': 'Neznáma kamera',
    'Camera: HTTP {0}': 'Kamera: HTTP {0}',
    'Unknown address': 'Neznáma adresa',
    'Set HA_URL, e.g. http://homeassistant.local:8123': 'Nastav HA_URL, napr. http://homeassistant.local:8123',
    'Set HA_TOKEN (a long-lived access token from your Home Assistant profile)':
      'Nastav HA_TOKEN (dlhodobý prístupový token z profilu v Home Assistante)',
    'EXPOSE must be label or auto': 'EXPOSE musí byť label alebo auto',
    'Set AUTH_USER and AUTH_PASS (or AUTH_DISABLED=true to allow access without a login)':
      'Nastav AUTH_USER a AUTH_PASS (alebo AUTH_DISABLED=true pre prístup bez prihlásenia)',
    'ImperiHome interface is listening on port {0}': 'ImperiHome rozhranie beží na porte {0}',
    'Warning: login is disabled, anyone on the network can control the devices.':
      'Pozor: prihlásenie je vypnuté, zariadenia môže ovládať ktokoľvek v sieti.',
    connected: 'pripojený',
    'Address for ImperiHome': 'Adresa pre ImperiHome',
    Devices: 'Zariadenia',
    Room: 'Miestnosť',
    Name: 'Názov',
    Type: 'Typ',
    Entity: 'Entita',
    'What to change and where': 'Čo sa kde upravuje',
    'Everything is edited in Home Assistant and shows up here without a restart.':
      'Všetko sa upravuje v Home Assistante a prejaví sa tu bez reštartu.',
    'Rooms are Home Assistant areas': 'Miestnosti sú oblasti z Home Assistanta',
    'Add devices: put this label on an entity, device or area':
      'Pridanie: daj tento štítok entite, zariadeniu alebo oblasti',
    'Hide devices: put this label on an entity or device': 'Skrytie: daj tento štítok entite alebo zariadeniu',
    'Mode auto also shows common entities from all areas.':
      'Režim auto zobrazuje aj bežné entity zo všetkých oblastí.',
  },
};

let current = 'en';

function setLanguage(lang) {
  if (!Object.hasOwn(TRANSLATIONS, lang)) {
    throw new Error(`UI_LANG must be one of: ${Object.keys(TRANSLATIONS).join(', ')}`);
  }
  current = lang;
}

function t(text, ...args) {
  return (TRANSLATIONS[current][text] ?? text).replace(/\{(\d)\}/g, (_, i) => String(args[i]));
}

const language = () => current;

module.exports = { t, setLanguage, language, TRANSLATIONS };
