# HA – ImperiHome

[Slovensky](README.sk.md)

A bridge between the ImperiHome app and Home Assistant. ImperiHome sees it as an
*ImperiHome Standard System* (ISS). It runs in Docker and has no npm dependencies.

Unofficial project, not affiliated with the authors of ImperiHome or Home Assistant.

## Getting started

1. Create a long-lived access token in Home Assistant: profile → Security.
2. Copy `.env.example` to `.env` and fill in `HA_URL`, `HA_TOKEN` and `AUTH_PASS`.
3. Run `docker compose up -d`. The image `ghcr.io/bubi26/ha-imperihome:1.1.0` is built for amd64 and arm64.
4. Create a label named `imperihome` in Home Assistant and put it on whatever ImperiHome should show.
5. Open `http://DOCKER_IP:3002/`. It shows the connection state and the list of devices.
6. In ImperiHome, add an *ImperiHome Standard System* with the same address, user name and password.

## Editing rooms and devices

Everything is edited in Home Assistant and takes effect without restarting the bridge. Refresh the
device list in ImperiHome afterwards.

| To do this | Go here in Home Assistant |
|---|---|
| Add or rename a room | Settings → Areas |
| Move a device to another room | change the area of the device or entity |
| Rename a device | change the name of the entity |
| Show it in ImperiHome | label `imperihome` on an entity, device or area |
| Hide it | label `imperihome_hidden` on an entity or device |

The label on a **device or area** shows its common entities: lights, switches, covers, climate, fans,
scenes, temperature, humidity, power and energy, motion, doors, windows, smoke and water leaks.

Locks, garage doors, cameras, scripts, buttons, media players, vacuums, mowers, selects and the rest
need the label **on the entity itself**. A gate that is a plain `switch` behaves like any other switch,
so hide it if it should not be controlled. Alarm panels are shown as text only.

Hiding always wins, and a hidden device cannot be controlled either.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `HA_URL` | – | Home Assistant address |
| `HA_TOKEN` | – | long-lived access token |
| `AUTH_USER`, `AUTH_PASS` | – | login used by ImperiHome, required |
| `AUTH_DISABLED` | `false` | `true` allows access without a login |
| `EXPOSE` | `label` | `auto` also shows common entities from all areas |
| `LABEL` | `imperihome` | label that shows things |
| `HIDE_LABEL` | `imperihome_hidden` | label that hides things |
| `UI_LANG` | `en` | `en` or `sk` |
| `PORT` | `3002` | port inside the container |

## Security

Traffic is plain HTTP, and the token has the rights of the user who created it. Do not expose the port
to the internet, and use a new password for `AUTH_PASS`.

## Tests

`npm test` (Node.js 22 or newer)

## License

GPL-3.0, see [LICENSE](LICENSE). Inspired by MyDomoAtHome, which does the same for Domoticz.
