import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

const CLIENT_DIST = path.resolve(import.meta.dirname, '../../client/dist');

export async function staticRoute(app: FastifyInstance): Promise<void> {
  await app.register(fastifyStatic, { root: CLIENT_DIST });
}
