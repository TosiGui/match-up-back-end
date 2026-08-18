import { container, TOKENS } from "./lib/container";
import type { DatabaseClient } from "./lib/prisma";
import { ensureRedisConnection, type RedisClient } from "./lib/redis";
import { createApp } from "./src/app";

const PORT = Number(process.env.PORT ?? 3333);

/**
 * O Redis está plugado no container mas nenhuma rota o usa ainda. Por isso a conexão
 * é best-effort: sem `REDIS_URL` nem tentamos, e uma falha de conexão vira aviso em vez
 * de derrubar o processo. Assim a API sobe num ambiente sem Redis provisionado.
 * Quando algo passar a depender dele de fato, troque isto por uma falha dura.
 */
async function connectRedis(): Promise<RedisClient | null> {
  if (!process.env.REDIS_URL) {
    console.warn("REDIS_URL not set — starting without Redis");
    return null;
  }

  const redis = container.resolve<RedisClient>(TOKENS.redis);
  try {
    await ensureRedisConnection(redis);
    return redis;
  } catch (err) {
    console.warn("Redis unavailable — starting without it", err);
    return null;
  }
}

async function bootstrap() {
  const prisma = container.resolve<DatabaseClient>(TOKENS.prisma);
  const redis = await connectRedis();

  const app = createApp();
  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`HTTP server listening on port ${PORT}`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await Promise.allSettled([
      app.close(),
      prisma.$disconnect(),
      ...(redis?.isOpen ? [redis.quit()] : []),
    ]);
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

bootstrap().catch((err) => {
  console.error("Server bootstrap failed", err);
  process.exit(1);
});
