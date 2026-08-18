import type { FastifyReply, FastifyRequest } from "fastify";
import type { UserRole } from "../../generated/prisma/client";

/**
 * Conteúdo do JWT emitido em `src/routes/auth.ts`. O `role` viaja no token para que
 * as rotas administrativas não precisem de um SELECT extra a cada request — o preço
 * é que promover/rebaixar um usuário só vale a partir do próximo login (token de 7d).
 */
export type AuthUser = {
  id: string;
  email: string | null;
  role: UserRole;
};

declare module "@fastify/jwt" {
  interface FastifyJWT {
    user: AuthUser;
  }
}

/**
 * Exige um Bearer token válido. Popula `request.user`.
 * Use como primeiro item do `preHandler`.
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.code(401).send({ message: "Unauthorized" });
  }
}

/**
 * Exige papel ADMIN. Depende de `requireAuth` ter rodado antes — o Fastify
 * interrompe a cadeia de preHandlers assim que um deles responde, então
 * `[requireAuth, requireAdmin]` é seguro.
 */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (request.user?.role !== "ADMIN") {
    return reply.code(403).send({ message: "Forbidden" });
  }
}

/** Atalhos para os preHandlers mais usados. */
export const authOnly = [requireAuth];
export const adminOnly = [requireAuth, requireAdmin];

/** Usuário autenticado do request. Só chame depois de `requireAuth`. */
export function authUser(request: FastifyRequest): AuthUser {
  return request.user;
}

export function isAdmin(request: FastifyRequest): boolean {
  return request.user?.role === "ADMIN";
}

/** Verdadeiro se o autenticado é o próprio `userId` ou um admin. */
export function isSelfOrAdmin(request: FastifyRequest, userId: string): boolean {
  return request.user?.id === userId || isAdmin(request);
}

/**
 * Resposta padrão de autorização negada.
 *
 * Usamos 403 (e não 404) de propósito: quem chega aqui já provou identidade, e a
 * existência do recurso não é segredo — o `id` veio do próprio cliente.
 */
export function forbidden(reply: FastifyReply, message = "Forbidden") {
  return reply.code(403).send({ message });
}
