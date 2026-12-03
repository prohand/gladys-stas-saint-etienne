# STAS Saint-Étienne

Next tram and bus departures in Saint-Étienne, in [Gladys Assistant](https://gladysassistant.com).

_Prochains départs des trams et bus STAS à Saint-Étienne, dans Gladys Assistant._

One device per followed stop (minutes before the next departures, lines, destinations), scene triggers (departure soon, delayed, cancelled), a "next departure" scene action and a departure board widget. The data is the [open data of Saint-Étienne Métropole](https://transport.data.gouv.fr/datasets/horaires-du-reseau-stas) (GTFS timetable + GTFS-RT real time): no account, no API key.

An external integration for [Gladys Assistant](https://gladysassistant.com), built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) (`^0.16.1`), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

> Status: first version, awaiting publication. Follow the progress in the [issues](https://github.com/prohand/gladys-stas-saint-etienne/issues).

## Install

From Gladys: **Integrations** → external integrations store → **STAS Saint-Étienne** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

Edit in the browser: https://github.dev/prohand/gladys-stas-saint-etienne · Open in a codespace: https://codespaces.new/prohand/gladys-stas-saint-etienne

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-stas-saint-etienne:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
