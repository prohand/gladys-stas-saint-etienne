// -----------------------------------------------------------------------------
// Dashboard widgets (SDK v0.14+, Gladys 5.1+).
//
// `next_departures`: the departure board of one stop — the next three
// departures as tiles (minutes), the following ones as a list (time, line,
// destination, cancelled), where the times come from, and a refresh button.
// The content is computed (not device-bound: the list has no feature), with a
// one-minute TTL, the pace minutes change at.
//
// Each entry of WIDGETS exposes:
//   - get(gladys, { settings, language, service }): the content, registered by
//     src/app.js with `gladys.onWidgetGet(key, ...)`;
//   - action(gladys, { actionKey, params, service, context }): a tapped
//     `button`, registered with `gladys.onWidgetAction`.
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { findStopByExternalId, refreshStop } from './devices/index.js';
import { stopDevice } from './devices/stop.js';
import { minutesUntil } from './stas/departures.js';
import { REALTIME_STATUS } from './stas/service.js';
import { formatClock } from './stas/time.js';

const logger = createLogger({ name: 'widgets' });

// Widget key, as declared in the manifest `widgets` field.
export const NEXT_DEPARTURES_WIDGET = 'next_departures';

const ACTIONS = { REFRESH: 'refresh' };

const TILES = 3;
const LIST_ITEMS = 7;

const TEXTS = {
  noStop: {
    en: 'Add a stop in the STAS integration configuration to see its departures.',
    fr: "Ajoutez un arrêt dans la configuration de l'intégration STAS pour voir ses départs.",
    de: 'Fügen Sie in der Konfiguration der STAS-Integration eine Haltestelle hinzu, um ihre Abfahrten zu sehen.',
    es: 'Añada una parada en la configuración de la integración STAS para ver sus salidas.',
  },
  noDeparture: {
    en: 'No departure in the coming hours.',
    fr: 'Aucun départ dans les prochaines heures.',
    de: 'Keine Abfahrt in den nächsten Stunden.',
    es: 'Ninguna salida en las próximas horas.',
  },
  cancelled: { en: 'Cancelled', fr: 'Supprimé', de: 'Fällt aus', es: 'Cancelado' },
  late: { en: 'late', fr: 'retard', de: 'Verspätung', es: 'retraso' },
  realtime: {
    en: 'Real-time data from the STAS',
    fr: 'Données en temps réel de la STAS',
    de: 'Echtzeitdaten der STAS',
    es: 'Datos en tiempo real de la STAS',
  },
  theoretical: {
    en: 'Theoretical STAS timetable',
    fr: 'Horaires théoriques de la STAS',
    de: 'Fahrplan der STAS (Soll-Zeiten)',
    es: 'Horarios teóricos de la STAS',
  },
  refresh: { en: 'Refresh', fr: 'Rafraîchir', de: 'Aktualisieren', es: 'Actualizar' },
  refreshed: {
    en: 'Departures refreshed',
    fr: 'Départs rafraîchis',
    de: 'Abfahrten aktualisiert',
    es: 'Salidas actualizadas',
  },
};

/** The text of a multi-language object in the viewer's language (English fallback). */
export function localize(texts, language) {
  return texts[language] ?? texts.en;
}

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The stop a widget instance shows: the chosen one, else the first followed. */
function stopOf(gladys, service, settings) {
  if (settings?.stop) {
    return findStopByExternalId(gladys, service, settings.stop);
  }
  return service.stops[0] ?? null;
}

function tile(departure, now) {
  return {
    type: 'value',
    value: minutesUntil(departure, now),
    unit: 'min',
    label: truncate(`${departure.line} ${departure.destination}`, 24),
    icon: departure.mode === 'tram' ? 'navigation' : 'truck',
    color: departure.realtime ? WIDGET_COLORS.PRIMARY : WIDGET_COLORS.NEUTRAL,
  };
}

function listItem(departure, now, language) {
  const label = truncate(`${departure.line} → ${departure.destination}`, 40);
  if (departure.cancelled) {
    return {
      label,
      value: `${formatClock(departure.scheduled)} · ${localize(TEXTS.cancelled, language)}`,
      icon: 'x-circle',
      color: WIDGET_COLORS.DANGER,
    };
  }
  const late = departure.realtime && departure.delay >= 120;
  const delay = late
    ? ` (+${Math.round(departure.delay / 60)} min ${localize(TEXTS.late, language)})`
    : '';
  return {
    label,
    value: truncate(
      `${formatClock(departure.expected)} · ${minutesUntil(departure, now)} min${delay}`,
      40,
    ),
    icon: 'clock',
    color: late
      ? WIDGET_COLORS.WARNING
      : departure.realtime
        ? WIDGET_COLORS.SUCCESS
        : WIDGET_COLORS.NEUTRAL,
  };
}

/** The content of the `next_departures` widget. */
export async function buildNextDeparturesContent(gladys, { service, settings, language }) {
  const stop = stopOf(gladys, service, settings);
  if (!stop) {
    return {
      ttl_seconds: 300,
      components: [{ type: 'text', variant: 'body', text: localize(TEXTS.noStop, language) }],
    };
  }

  const departures = await service.departures(stop.key, { limit: TILES + LIST_ITEMS });
  const now = service.now();
  const running = departures.filter((departure) => !departure.cancelled);
  const tiles = running.slice(0, TILES);
  const listed = departures.filter((departure) => !tiles.includes(departure)).slice(0, LIST_ITEMS);
  const anyRealtime = departures.some((departure) => departure.realtime || departure.cancelled);

  const components = [{ type: 'text', variant: 'heading', text: truncate(stop.name, 40) }];
  components.push(...tiles.map((departure) => tile(departure, now)));
  if (running.length === 0) {
    components.push({ type: 'text', variant: 'body', text: localize(TEXTS.noDeparture, language) });
  }
  if (listed.length > 0) {
    components.push({
      type: 'status',
      items: listed.map((departure) => listItem(departure, now, language)),
    });
  }
  // The body slot is taken by the "no departure" text: say where the times
  // come from only when there are some.
  if (running.length > 0) {
    const realtimeShown = anyRealtime && service.realtime.status === REALTIME_STATUS.OK;
    components.push({
      type: 'text',
      variant: 'caption',
      text: localize(realtimeShown ? TEXTS.realtime : TEXTS.theoretical, language),
    });
  }
  components.push({
    type: 'button',
    label: localize(TEXTS.refresh, language),
    icon: 'refresh-cw',
    style: 'secondary',
    action: { key: ACTIONS.REFRESH, params: { stop: stopDevice.deviceExternalId(gladys, stop) } },
  });
  // Minutes change every minute: so does the content.
  return { ttl_seconds: 60, components };
}

export const WIDGETS = {
  [NEXT_DEPARTURES_WIDGET]: {
    get(gladys, { settings, language, service }) {
      logger.debug(`onWidgetGet <- ${NEXT_DEPARTURES_WIDGET}`);
      return buildNextDeparturesContent(gladys, { service, settings, language });
    },

    // `params` are the ones this content declared, never user input.
    async action(gladys, { actionKey, params, service, context }) {
      logger.info(`onWidgetAction <- ${NEXT_DEPARTURES_WIDGET}.${actionKey}`);
      if (actionKey !== ACTIONS.REFRESH) {
        throw new Error(`Unknown widget action: ${actionKey}`);
      }
      const stop = findStopByExternalId(gladys, service, params.stop);
      if (!stop) {
        throw new Error('This stop is no longer followed.');
      }
      await service.getRealtime({ force: true });
      await refreshStop(gladys, service, stop, context);
      // The core drops the cached content after a successful action.
      return TEXTS.refreshed;
    },
  },
};

/** Ask the core to re-pull every widget now (after a configuration change). */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) {
    gladys.requestWidgetRefresh(key);
  }
}
