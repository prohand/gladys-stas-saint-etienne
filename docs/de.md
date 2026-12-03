# STAS Saint-Étienne

Die nächsten Abfahrten der STAS-Straßenbahnen und -Busse (Saint-Étienne Métropole) in Gladys: ein Gerät pro verfolgter Haltestelle, Szenen-Auslöser (Abfahrt bald, Verspätung, Ausfall), eine Szenen-Aktion „nächste Abfahrt“ und ein Dashboard-Widget.

Die Daten stammen aus den [offenen Daten von Saint-Étienne Métropole](https://transport.data.gouv.fr/datasets/horaires-du-reseau-stas): der Soll-Fahrplan des Netzes (GTFS), in Echtzeit korrigiert (GTFS-RT), wenn die STAS Verspätungen oder Ausfälle veröffentlicht. Kein Konto, kein API-Schlüssel: Gladys braucht nur Internetzugang.

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **STAS Saint-Étienne** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container startet: Die Integration erscheint in der Liste.

## Konfiguration

Öffnen Sie den Tab **Konfiguration** der Integration:

| Feld                         | Zweck                                                                                                                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Haltestellen**             | Die zu verfolgenden Haltestellen, durch Kommas getrennt, z. B. `Bellevue, Hôtel de Ville`. Akzente und Groß-/Kleinschreibung werden ignoriert. Ein Name verfolgt die Haltestelle **in beide Richtungen**, die Kennung eines Haltepunkts (z. B. `27GA41`) **nur eine Richtung**. |
| **Linien**                   | Optional: nur diese Linien behalten (`T1, T3, M3`). Leer = alle Linien.                                                                                                                                                                                                         |
| **Angezeigte Abfahrten**     | Anzahl der Abfahrten im Text „Nächste Abfahrten“ jeder Haltestelle (standardmäßig 3).                                                                                                                                                                                           |
| **Echtzeitdaten verwenden**  | Korrigiert den Fahrplan mit den von der STAS veröffentlichten Verspätungen und Ausfällen. Ausgeschaltet werden nur die Soll-Zeiten verwendet.                                                                                                                                   |
| **Vorlauf „Abfahrt bald“**   | Der Auslöser „Abfahrt bald“ wird so viele Minuten vor jeder Abfahrt ausgelöst (standardmäßig 5, 0 deaktiviert ihn).                                                                                                                                                             |
| **Verspätungsschwelle**      | Der Auslöser „Abfahrt verspätet“ wird ab dieser Verspätung in Minuten ausgelöst (standardmäßig 5).                                                                                                                                                                              |
| **Aktualisierungsintervall** | Wie oft die Haltestellen aktualisiert werden, in Sekunden (standardmäßig 60, mindestens eine Minute).                                                                                                                                                                           |

Unsicher beim Namen einer Haltestelle? Die Schaltfläche **Haltestelle suchen** liefert zu einem Namensteil (`chateaucreux`) den genauen Namen, die bedienenden Linien und die Kennungen der Haltepunkte. Die Schaltfläche **Fahrplan neu herunterladen** erzwingt einen neuen Download (sonst einmal täglich).

Speichern Sie und fügen Sie die Haltestellen im Tab **Erkennung** hinzu. Eine unbekannte Haltestelle wird im Verbindungsstatus der Integration gemeldet.

## Verwendung

Jede verfolgte Haltestelle wird zu einem Gerät **STAS <Name der Haltestelle>** mit:

- **Next departure** und **Following departure**: die Minuten bis zu den nächsten zwei Abfahrten, nutzbar in Szenen-Bedingungen („wenn die nächste Straßenbahn in weniger als 5 Minuten fährt“);
- **Next departure line** und **Following departure line**: z. B. `T1 → SOLAURE · 18:42`;
- **Next departures**: z. B. `3 min T1 → SOLAURE | 8 min M3 → COTONNE`.

Angezeigt wird die Echtzeit-Uhrzeit, wenn die STAS eine veröffentlicht, sonst die Soll-Zeit. Fährt nichts mehr (Betriebsende, Linienfilter), zeigen die Texte `—`.

## Szenen und Dashboards

**Szenen-Auslöser** (filterbar nach Haltestelle und Linie):

- **Abfahrt bald**: Eine Straßenbahn oder ein Bus fährt innerhalb des Vorlaufs an einer verfolgten Haltestelle ab. Variablen: Haltestelle, Linie, Ziel, Uhrzeit, Minuten bis zur Abfahrt, Verspätung, Echtzeit.
- **Abfahrt verspätet**: Die Echtzeitdaten melden eine Verspätung von mindestens der Schwelle.
- **Abfahrt fällt aus**: Die Echtzeitdaten melden, dass eine kommende Abfahrt ausfällt.

Jeder Auslöser wird **einmal pro Abfahrt** ausgelöst.

**Szenen-Aktionen**:

- **Nächste Abfahrt abrufen**: an einer Haltestelle, optional bestimmter Linien oder in eine Richtung. Ergebnisse: Abfahrt gefunden, Haltestelle, Linie, Ziel, Uhrzeit, Minuten, Verspätung, Echtzeit — z. B. für die Nachricht „Die nächste T1 fährt in {{minutes}} Min.“.
- **Abfahrten aktualisieren**: aktualisiert sofort alle Haltestellen.

**Widget „STAS-Abfahrten“**: die Abfahrtstafel einer Haltestelle (der gewählten, sonst der ersten verfolgten) mit den nächsten drei Abfahrten in Minuten, den folgenden mit Uhrzeit, Verspätungen und Ausfällen, der Datenquelle und einer Schaltfläche **Aktualisieren**.

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Forum der Gladys-Community](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-stas-saint-etienne/issues).
