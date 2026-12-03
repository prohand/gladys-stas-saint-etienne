// -----------------------------------------------------------------------------
// Entry point of the STAS Saint-Étienne integration.
//
// SDK wiring only: the handlers live in src/app.js (registered BEFORE
// connect()), the STAS data in src/stas/, the devices in src/devices/.
//
// Environment variables provided by the Gladys supervisor to the container:
//   - GLADYS_HOST_API_URL         (host API URL)
//   - GLADYS_INTEGRATION_TOKEN    (integration-scoped JWT)
//   - GLADYS_INTEGRATION_SELECTOR (integration identifier)
// The SDK reads them automatically: `new GladysIntegration()` is enough.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { registerIntegration } from './src/app.js';
import { StasService } from './src/stas/service.js';

const gladys = new GladysIntegration();

// The timetable is kept in /data, the container's only writable volume.
registerIntegration(gladys, { service: new StasService() });

// The SDK disconnects cleanly and exits with code 0 on SIGTERM/SIGINT.
gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
});

logger.info('Starting the STAS Saint-Étienne integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
