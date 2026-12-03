# STAS Saint-Étienne

Las próximas salidas de los tranvías y autobuses de la STAS (Saint-Étienne Métropole) en Gladys: un dispositivo por parada seguida, disparadores de escena (salida próxima, retraso, cancelación), una acción de escena «próxima salida» y un widget para el panel.

Los datos proceden de los [datos abiertos de Saint-Étienne Métropole](https://transport.data.gouv.fr/datasets/horaires-du-reseau-stas): los horarios teóricos de la red (GTFS), corregidos en tiempo real (GTFS-RT) cuando la STAS publica retrasos o cancelaciones. Sin cuenta ni clave de API: Gladys solo necesita acceso a Internet.

## Instalación

1. En Gladys, abra **Integraciones** y luego la tienda de integraciones externas.
2. Busque **STAS Saint-Étienne** y haga clic en **Instalar**.
3. Espere a que arranque el contenedor: la integración aparece en la lista.

## Configuración

Abra la pestaña **Configuración** de la integración:

| Campo                          | Función                                                                                                                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Paradas**                    | Las paradas que seguir, separadas por comas, p. ej. `Bellevue, Hôtel de Ville`. Se ignoran los acentos y las mayúsculas. Un nombre sigue la parada **en ambos sentidos**; el identificador de un andén (p. ej. `27GA41`) sigue **un solo sentido**. |
| **Líneas**                     | Opcional: conservar solo estas líneas (`T1, T3, M3`). Vacío = todas las líneas.                                                                                                                                                                     |
| **Salidas mostradas**          | Número de salidas en el texto «Próximas salidas» de cada parada (3 por defecto).                                                                                                                                                                    |
| **Usar datos en tiempo real**  | Corrige los horarios con los retrasos y cancelaciones que publica la STAS. Desactivado, solo se usan los horarios teóricos.                                                                                                                         |
| **Aviso «Salida próxima»**     | El disparador «Salida próxima» se activa estos minutos antes de cada salida (5 por defecto, 0 lo desactiva).                                                                                                                                        |
| **Umbral de retraso**          | El disparador «Salida con retraso» se activa con un retraso de al menos estos minutos (5 por defecto).                                                                                                                                              |
| **Intervalo de actualización** | Frecuencia de actualización de las paradas, en segundos (60 por defecto, un minuto como mínimo).                                                                                                                                                    |

¿Duda del nombre de una parada? El botón **Buscar una parada** da, para una parte del nombre (`chateaucreux`), el nombre exacto, las líneas que pasan por ella y los identificadores de sus andenes. El botón **Volver a descargar los horarios** fuerza una nueva descarga (si no, se actualizan una vez al día).

Guarde y añada las paradas desde la pestaña **Descubrimiento**. Una parada desconocida se indica en el estado de conexión de la integración.

## Uso

Cada parada seguida se convierte en un dispositivo **STAS <nombre de la parada>** con:

- **Next departure** y **Following departure**: los minutos antes de las dos próximas salidas, utilizables en las condiciones de escena («si el próximo tranvía sale en menos de 5 minutos»);
- **Next departure line** y **Following departure line**: p. ej. `T1 → SOLAURE · 18:42`;
- **Next departures**: p. ej. `3 min T1 → SOLAURE | 8 min M3 → COTONNE`.

La hora mostrada es la de tiempo real cuando la STAS la publica, la teórica en caso contrario. Cuando ya no sale nada (fin del servicio, filtro de líneas), los textos muestran `—`.

## Escenas y paneles

**Disparadores de escena** (filtrables por parada y línea):

- **Salida próxima**: un tranvía o autobús sale de una parada seguida dentro del aviso. Variables: parada, línea, destino, hora, minutos antes de la salida, retraso, tiempo real.
- **Salida con retraso**: los datos en tiempo real anuncian un retraso de al menos el umbral.
- **Salida cancelada**: los datos en tiempo real anuncian que se cancela una próxima salida.

Cada disparador se activa **una sola vez por salida**.

**Acciones de escena**:

- **Obtener la próxima salida**: de una parada, opcionalmente de ciertas líneas o hacia un destino. Resultados: salida encontrada, parada, línea, destino, hora, minutos, retraso, tiempo real — p. ej. para un mensaje «El próximo T1 sale en {{minutes}} min».
- **Actualizar las salidas**: actualiza ahora mismo todas las paradas.

**Widget «Salidas STAS»**: el panel de salidas de una parada (la elegida o, si no, la primera seguida) con las tres próximas salidas en minutos, las siguientes con su hora, los retrasos y cancelaciones, el origen de los horarios y un botón **Actualizar**.

## Ayuda

¿Una pregunta o un problema? Pregunte en el [foro de la comunidad Gladys](https://community.gladysassistant.com) o abra un issue en el [repositorio de GitHub](https://github.com/prohand/gladys-stas-saint-etienne/issues).
