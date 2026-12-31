import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    SPOTIFY_CLIENT_ID: z.string('SPOTIFY_CLIENT_ID is required'),
    VINYL_FAKE_SCREEN: z.stringbool().default(false),
    VINYL_ALLOWED_DEVICES: z.string().default(''),
    XDG_RUNTIME_DIR: z.string().default('/run/user/1000'),
  })
  .transform((env) => ({
    // In development Vite serves the client, with hot reload.
    serveClient: env.NODE_ENV === 'production',
    spotifyClientId: env.SPOTIFY_CLIENT_ID,
    fakeScreen: env.VINYL_FAKE_SCREEN || process.platform !== 'linux',
    allowedDevices: env.VINYL_ALLOWED_DEVICES.split(',')
      .map((device) => device.trim().toLowerCase())
      .filter(Boolean),
    xdgRuntimeDir: env.XDG_RUNTIME_DIR,
  }));

// `.env.example` leaves optional settings empty, so an empty value means "use the default".
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));
const result = envSchema.safeParse(env);

if (!result.success) {
  console.error('Invalid environment configuration:');
  for (const issue of result.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const config = result.data;
