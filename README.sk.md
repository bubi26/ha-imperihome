# HA – ImperiHome

[English](README.md)

Most medzi aplikáciou ImperiHome a Home Assistantom. ImperiHome ho vidí ako systém typu
*ImperiHome Standard System* (ISS). Beží v Dockeri a nemá žiadne npm závislosti.

Neoficiálny projekt, nesúvisí s autormi ImperiHome ani Home Assistanta.

## Spustenie

1. V Home Assistante vytvor dlhodobý prístupový token: profil → Zabezpečenie.
2. Skopíruj `.env.example` ako `.env` a vyplň `HA_URL`, `HA_TOKEN` a `AUTH_PASS`.
   Pre slovenčinu nastav `UI_LANG=sk`.
3. Spusti `docker compose up -d`. Obraz `ghcr.io/bubi26/ha-imperihome:1.1.0` je pre amd64 aj arm64.
4. V Home Assistante vytvor štítok `imperihome` a daj ho tomu, čo chceš vidieť v ImperiHome.
5. Otvor `http://IP_DOCKERA:3002/`. Uvidíš stav spojenia a zoznam zariadení.
6. V ImperiHome pridaj *ImperiHome Standard System* s tou istou adresou, menom a heslom.

## Ako sa upravujú miestnosti a zariadenia

Všetko sa upravuje v Home Assistante a prejaví sa bez reštartu mosta. V ImperiHome potom obnov
zoznam zariadení.

| Čo chceš | Kde v Home Assistante |
|---|---|
| Pridať alebo premenovať miestnosť | Nastavenia → Oblasti |
| Presunúť zariadenie do inej miestnosti | zmeň oblasť zariadenia alebo entity |
| Premenovať zariadenie | zmeň názov entity |
| Pridať do ImperiHome | štítok `imperihome` na entitu, zariadenie alebo oblasť |
| Skryť | štítok `imperihome_hidden` na entitu alebo zariadenie |

Štítok na **zariadení alebo oblasti** zobrazí bežné entity: svetlá, vypínače, rolety, klímu,
ventilátory, scény, teplotu, vlhkosť, spotrebu, pohyb, dvere, okná, dym a vodu.

Zámky, garážové brány, kamery, skripty, tlačidlá, prehrávače, vysávače, kosačky, selecty a ostatné
potrebujú štítok **priamo na entite**. Brána vedená ako obyčajný `switch` sa správa ako každý iný
vypínač, skry ju, ak ju nechceš ovládať. Alarm sa zobrazuje len ako text.

Skrytie má vždy prednosť, skryté zariadenie sa nedá ani ovládať.

## Nastavenia

| Premenná | Predvolené | Význam |
|---|---|---|
| `HA_URL` | – | adresa Home Assistanta |
| `HA_TOKEN` | – | dlhodobý prístupový token |
| `AUTH_USER`, `AUTH_PASS` | – | prihlásenie z ImperiHome, povinné |
| `AUTH_DISABLED` | `false` | `true` povolí prístup bez prihlásenia |
| `EXPOSE` | `label` | `auto` zobrazí aj bežné entity zo všetkých oblastí |
| `LABEL` | `imperihome` | štítok, ktorý pridáva |
| `HIDE_LABEL` | `imperihome_hidden` | štítok, ktorý skrýva |
| `UI_LANG` | `en` | `en` alebo `sk` |
| `PORT` | `3002` | port vo vnútri kontajnera |

## Bezpečnosť

Komunikácia ide cez HTTP a token má práva používateľa, ktorý ho vytvoril. Port nesprístupňuj do
internetu a pre `AUTH_PASS` použi nové heslo.

## Testy

`npm test` (Node.js 22 alebo novší)

## Licencia

GPL-3.0, pozri [LICENSE](LICENSE). Projekt je inšpirovaný aplikáciou MyDomoAtHome, ktorá robí to isté
pre Domoticz.
