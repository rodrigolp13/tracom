# TRACOM

A small travel-planning web app (PWA): itinerary, map and places, bookings, checklist, shared expenses and a travel guide, in English and Portuguese. It has no accounts and no trips in it: every trip is created by the person using it and stays in their browser, in backup files they save, or, for a shared trip, encrypted on the devices before it is synced.

This repository is the app's code only. It is a private, non-commercial project; issues are the way to get in touch.

## Run it

Serve the `app/` folder as static files, for example:

    python3 -m http.server 8765 --bind 127.0.0.1 -d app

and open http://localhost:8765. There is no build step. Installing it on a phone and using it offline need HTTPS.

## Outside services

- Maps: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data © OpenStreetMap contributors.
- Address search: [GSI](https://www.gsi.go.jp/) (出典：国土地理院) for Japanese addresses, and [Nominatim](https://nominatim.org/) (© OpenStreetMap contributors). One request per search, never while typing.
- Public-transport directions: [Transitous](https://transitous.org) ([data sources](https://transitous.org/sources/)).

## Libraries

MapLibre GL JS (BSD-3-Clause) and fflate (MIT), with their licences in `app/vendor/`.

## Licence

MIT, see LICENSE.
