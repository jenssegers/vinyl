import { consola } from 'consola';
import Fastify from 'fastify';
import { startBrightnessSchedule } from './brightness.ts';
import { config } from './config.ts';
import { eventsRoute } from './events-route.ts';
import { kioskWatchdog } from './kiosk.ts';
import { playbackRoute } from './playback-route.ts';
import { poller } from './poller.ts';
import { staticRoute } from './static-route.ts';
import { watchTouches } from './touch.ts';

/** The kiosk (`pi/launch-browser.sh`), the deploy check and Vite's proxy expect this port. */
const PORT = 3000;

process.on('uncaughtException', (error) => {
  consola.error(error, 'uncaught exception');
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  consola.error(
    reason instanceof Error ? reason : new Error(String(reason)),
    'unhandled rejection',
  );
  process.exit(1);
});

const log = consola.withTag('vinyl');
const app = Fastify({ logger: { level: 'warn' } });

if (config.fakeScreen) log.warn('fake screen mode, wlr-randr, backlight and touch disabled');

const stopBrightnessSchedule = startBrightnessSchedule(poller);
const stopWatchingTouches = watchTouches(() => poller.wake());

await app.register(eventsRoute);
await app.register(playbackRoute);
if (config.serveClient) await app.register(staticRoute);

// Only the kiosk on this machine may connect: the playback route has no authentication.
await app.listen({ port: PORT, host: '127.0.0.1' });
log.info(`server listening on :${PORT}`);

// Without Spotify tokens the display says so, until `pnpm setup:spotify` saves them.
poller.start();
kioskWatchdog.start();

const shutdown = async () => {
  poller.stop();
  stopBrightnessSchedule();
  stopWatchingTouches();
  await app.close().catch((error: unknown) => log.error(error, 'error during shutdown'));
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
