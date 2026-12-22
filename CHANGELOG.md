# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

- Maintenance release, no functional change.

## [1.1.0] - 2026-12-03

### Added

- First version of the STAS Saint-Étienne integration, created from the Gladys JavaScript template.
- Next tram and bus departures of the followed STAS stops, from the open data of Saint-Étienne Métropole: theoretical timetable (GTFS, downloaded once a day and kept in `/data`) corrected by the real-time feed (GTFS-RT) when the network publishes delays and cancellations.
- One device per followed stop: minutes before the next two departures, their line and destination, and the list of the next departures. Stops are typed by name (both directions) or by boarding point id (one direction), with an optional line filter.
- "Search a stop" and "Download the timetable again" actions in the Configuration screen.
- Scene triggers "Departure soon", "Departure delayed" and "Departure cancelled", fired once per departure.
- Scene actions "Get the next departure" (optionally by lines or destination) and "Refresh the departures".
- "STAS departures" dashboard widget: departure board of a stop with a refresh button.
- Manifest, messages and documentation in English, French, German and Spanish; integration cover.

### Changed

- `@gladysassistant/integration-sdk` checked at its latest version (0.16.1, already the template's).
- The manifest declares the `cloud` transport only and the `FR` country, and requires Gladys 5.3.0 or later.

### Removed

- The template's demonstration devices, weather example, actions, scene entries and widget.

[Unreleased]: https://github.com/prohand/gladys-stas-saint-etienne/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-stas-saint-etienne/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-stas-saint-etienne/releases/tag/v1.1.0
