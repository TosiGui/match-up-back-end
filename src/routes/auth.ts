import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AuthService } from "../services/auth-service";

const googleAuthSchema = z.object({
  idToken: z.string().min(1, "idToken is required"),
});

const devLoginSchema = z.object({
  email: z.string().email("Invalid email"),
});

// Habilitado só fora de produção (atalho p/ desenvolvimento enquanto o Google OAuth
// não está configurado). Em produção fica desligado.
const devLoginEnabled =
  process.env.NODE_ENV !== "production" &&
  process.env.ENABLE_DEV_LOGIN !== "false";

export async function registerAuthRoutes(app: FastifyInstance) {
  const authService = AuthService.resolve();

  if (devLoginEnabled) {
    app.post("/auth/dev-login", async (request, reply) => {
      const { email } = devLoginSchema.parse(request.body);
      const user = await authService.findOrCreateByEmail(email);
      const token = app.jwt.sign(
        { id: user.id, email: user.email },
        { expiresIn: "7d" },
      );
      return reply.send({
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          avatar: user.avatar,
        },
      });
    });
  }

  app.post("/auth/google", async (request, reply) => {
    const { idToken } = googleAuthSchema.parse(request.body);

    try {
      const googleUser = await authService.verifyGoogleToken(idToken);
      const user = await authService.findOrCreateUser(googleUser);

      const token = app.jwt.sign(
        { id: user.id, email: user.email },
        { expiresIn: "7d" }
      );

      return reply.send({
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          avatar: user.avatar,
        },
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes("Google")) {
        return reply.code(401).send({ message: error.message });
      }
      if (error instanceof Error && error.message === "Token audience mismatch") {
        return reply.code(401).send({ message: error.message });
      }
      throw error;
    }
  });

  app.get("/auth/me", {
    preHandler: [(app as any).authenticate],
    handler: async (request, reply) => {
      const { id } = request.user as { id: string };
      const prisma = (await import("../../lib/container")).container.resolve<any>(
        (await import("../../lib/container")).TOKENS.prisma
      );
      const user = await prisma.user.findUnique({ where: { id } });
      if (!user) {
        return reply.code(404).send({ message: "User not found" });
      }
      return reply.send({
        id: user.id,
        name: user.name,
        email: user.email,
        avatar: user.avatar,
      });
    },
  });
}
