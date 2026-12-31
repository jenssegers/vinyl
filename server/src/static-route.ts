import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const CLIENT_DIST = path.resolve(import.meta.dirname, '../../client/dist');

export async function staticRoute(app: FastifyInstance): Promise<void> {
  await app.register(fastifyStatic, { root: CLIENT_DIST });

  // SPA fallback: unknown routes serve index.html for client-side navigation
  app.setNotFoundHandler((_request, reply) => {
    void reply.sendFile('index.html');
  });
}
