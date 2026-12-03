// -----------------------------------------------------------------------------
// SDK wiring: every handler of the integration, registered on a Gladys client.
//
// Kept apart from index.js so the tests can register the same handlers on the
// SDK's fake Gladys (`createFakeGladys()`) and drive the real flows: connect,
// poll, scene actions, widgets, configuration updates.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { buildDiscoveredDevices, createPoller, refreshAllStops } from './devices/index.js';
import { createTriggerMemory } from './devices/stop.js';
import { SCENE_ACTIONS } from './scenes.js';
import { WIDGETS, refreshWidgets } from './widgets.js';
import { formatClock, localDate } from './stas/time.js';

const logger = createLogger({ name: 'app' });

const listOrNone = (items) => (items.length > 0 ? items.join(', ') : '—');

/** Connection status message for stops the timetable does not know. */
function unknownStopsMessage(unknown) {
  const names = unknown.join(', ');
  return {
    en: `Unknown stop: ${names}. Use the "Search a stop" action to find the exact name.`,
    fr: `Arrêt inconnu : ${names}. Utilisez l'action « Rechercher un arrêt » pour trouver le nom exact.`,
    de: `Unbekannte Haltestelle: ${names}. Suchen Sie den genauen Namen mit der Aktion „Haltestelle suchen“.`,
    es: `Parada desconocida: ${names}. Use la acción «Buscar una parada» para encontrar el nombre exacto.`,
  };
}

const TIMETABLE_UNAVAILABLE = {
  en: 'The STAS timetable cannot be downloaded: check the Internet access of Gladys.',
  fr: "Les horaires de la STAS ne peuvent pas être téléchargés : vérifiez l'accès Internet de Gladys.",
  de: 'Der STAS-Fahrplan kann nicht heruntergeladen werden: Prüfen Sie den Internetzugang von Gladys.',
  es: 'No se pueden descargar los horarios de la STAS: compruebe el acceso a Internet de Gladys.',
};

/**
 * Handlers of the manifest `actions` (buttons of the Configuration screen),
 * keyed by action key.
 */
export const MANIFEST_ACTIONS = {
  async search_stops(_gladys, { fields, service }) {
    const matches = await service.searchStops(fields.query ?? '');
    if (matches.length === 0) {
      return {
        en: `No STAS stop matches "${fields.query}".`,
        fr: `Aucun arrêt STAS ne correspond à « ${fields.query} ».`,
        de: `Keine STAS-Haltestelle passt zu „${fields.query}“.`,
        es: `Ninguna parada STAS coincide con «${fields.query}».`,
      };
    }
    // One line per stop: its name (what to type in "Stops"), its lines and
    // the ids of its boarding points (to follow a single direction).
    const list = matches
      .map((match) => `${match.name} — ${listOrNone(match.lines)} — ${match.ids.join(', ')}`)
      .join('\n');
    return {
      en: `Name — lines — boarding points:\n${list}`,
      fr: `Nom — lignes — points d'arrêt :\n${list}`,
      de: `Name — Linien — Haltepunkte:\n${list}`,
      es: `Nombre — líneas — andenes:\n${list}`,
    };
  },

  async reload_timetable(gladys, { service, context }) {
    try {
      await service.reloadTimetable();
    } catch (err) {
      logger.error('Timetable reload failed', err);
      throw new Error(TIMETABLE_UNAVAILABLE.en, { cause: err });
    }
    await gladys.publishDiscoveredDevices(buildDiscoveredDevices(gladys, service));
    await refreshAllStops(gladys, service, context);
    refreshWidgets(gladys);
    const date = service.timetableDate;
    const day = localDate(date).replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1');
    const when = `${day} ${formatClock(date)}`;
    const count = service.stops.length;
    return {
      en: `Timetable downloaded (${when}), ${count} stop(s) followed.`,
      fr: `Horaires téléchargés (${when}), ${count} arrêt(s) suivi(s).`,
      de: `Fahrplan heruntergeladen (${when}), ${count} Haltestelle(n) verfolgt.`,
      es: `Horarios descargados (${when}), ${count} parada(s) seguida(s).`,
    };
  },
};

/**
 * Register the integration's handlers.
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {{ service: import('./stas/service.js').StasService }} deps
 */
export function registerIntegration(gladys, { service }) {
  // Shared by the poll, the scene actions and the widget: the configuration
  // and which departures already fired their scene triggers.
  const context = { config: normalizeConfig(), memory: createTriggerMemory() };
  const pollStop = createPoller();

  /** Apply a configuration: stops, devices, states, connection status. */
  async function applyConfig(rawConfig) {
    context.config = normalizeConfig(rawConfig);
    try {
      await service.configure(context.config);
    } catch (err) {
      logger.error('STAS timetable unavailable', err);
      await gladys.setConnectionStatus(false, TIMETABLE_UNAVAILABLE);
      return;
    }
    // publishDiscoveredDevices is idempotent (upsert by external_id).
    await gladys.publishDiscoveredDevices(buildDiscoveredDevices(gladys, service));
    await refreshAllStops(gladys, service, context);
    if (service.unknownStops.length > 0) {
      await gladys.setConnectionStatus(false, unknownStopsMessage(service.unknownStops));
    } else {
      await gladys.setConnectionStatus(true);
    }
    // The widget shows the followed stops: re-pull it now.
    refreshWidgets(gladys);
  }

  // --- Discovery ------------------------------------------------------------
  gladys.onScanRequest(async () => {
    await gladys.publishDiscoveredDevices(buildDiscoveredDevices(gladys, service));
  });

  // --- Polling: Gladys asks to refresh a stop ---------------------------------
  gladys.onPoll(async (device) => {
    if (!(await pollStop(gladys, service, device, context))) {
      logger.debug(`onPoll skipped for ${device.external_id}`);
    }
  });

  // --- Manifest actions (Configuration screen) --------------------------------
  // The resolved message is shown under the button (ack awaited under the
  // action's `timeout_seconds`).
  for (const [actionKey, handler] of Object.entries(MANIFEST_ACTIONS)) {
    gladys.onAction(actionKey, (fields) => handler(gladys, { fields, service, context }));
  }

  // --- Scene actions ------------------------------------------------------------
  for (const [actionKey, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(actionKey, (fields) => handler(gladys, { fields, service, context }));
  }

  // --- Dashboard widgets ----------------------------------------------------------
  for (const [widgetKey, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(widgetKey, (request) => widget.get(gladys, { ...request, service }));
    gladys.onWidgetAction(widgetKey, (actionKey, params, { settings }) =>
      widget.action(gladys, { actionKey, params, settings, service, context }),
    );
  }

  // --- Configuration updated by the user --------------------------------------------
  gladys.onConfigUpdated(async (newConfig) => {
    logger.info('onConfigUpdated -> new configuration received');
    await applyConfig(newConfig);
  });

  // --- Connection lifecycle -----------------------------------------------------------
  gladys.on('connected', async () => {
    try {
      await applyConfig(await gladys.getConfig());
    } catch (err) {
      logger.error('Post-connection initialization failed', err);
      await gladys
        .setConnectionStatus(false, {
          en: 'Initialization failed, check the integration logs.',
          fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
          de: 'Die Initialisierung ist fehlgeschlagen, prüfen Sie die Logs der Integration.',
          es: 'La inicialización ha fallado, consulte los registros de la integración.',
        })
        .catch(() => {});
    }
  });

  return context;
}
