import Fastify, { type FastifyInstance } from "fastify";
import fjwt from "@fastify/jwt";
import { ZodError } from "zod";
import type { AuthUser } from "../../src/auth/guards";

export const TEST_JWT_SECRET = "test-secret";

/** Usuário comum padrão dos testes. */
export const TEST_USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
/** Segundo usuário comum — usado para checar que ninguém mexe no recurso alheio. */
export const OTHER_USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const TEST_ADMIN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/**
 * Monta uma app de teste com o mesmo contorno da real: @fastify/jwt registrado
 * (para os guards funcionarem) e o errorHandler que traduz ZodError em 400.
 */
export async function buildTestApp(
  register: (app: FastifyInstance) => Promise<void>,
): Promise<FastifyInstance> {
  const app = Fastify();

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        message: "Validation error",
        issues: error.issues,
      });
    }
    console.error("Test server error", error);
    return reply.code(500).send({ message: "Internal server error" });
  });

  await app.register(fjwt, { secret: TEST_JWT_SECRET });
  await app.register(async (instance) => {
    await register(instance);
  });
  await app.ready();

  return app;
}

function sign(app: FastifyInstance, user: AuthUser) {
  return { authorization: `Bearer ${app.jwt.sign(user)}` };
}

/** Header de um usuário comum (sobrescreva `id` para simular outra pessoa). */
export function userHeaders(
  app: FastifyInstance,
  overrides: Partial<AuthUser> = {},
) {
  return sign(app, {
    id: TEST_USER_ID,
    email: "user@example.com",
    role: "USER",
    ...overrides,
  });
}

export function adminHeaders(app: FastifyInstance) {
  return sign(app, {
    id: TEST_ADMIN_ID,
    email: "admin@example.com",
    role: "ADMIN",
  });
}
