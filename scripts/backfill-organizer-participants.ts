import "dotenv/config";
import { createPrismaClient } from "../lib/prisma";

/**
 * Script pontual: partidas criadas antes do campo `organizerIsPlaying` não têm o
 * organizador na lista de participantes. Aqui adicionamos ele como CONFIRMED nas
 * partidas ainda abertas, respeitando `maxPlayers`.
 *
 *   pnpm tsx scripts/backfill-organizer-participants.ts [--dry-run]
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const prisma = createPrismaClient();
  await prisma.$connect();

  const matches = await prisma.match.findMany({
    where: { status: { in: ["OPEN", "FULL"] } },
    include: { participants: true },
  });

  let added = 0;
  let skippedFull = 0;
  let alreadyIn = 0;

  for (const match of matches) {
    if (match.participants.some((p) => p.userId === match.organizerId)) {
      alreadyIn++;
      continue;
    }

    const confirmed = match.participants.filter((p) => p.status === "CONFIRMED").length;
    if (confirmed >= match.maxPlayers) {
      skippedFull++;
      continue;
    }

    if (!dryRun) {
      await prisma.matchParticipant.create({
        data: { matchId: match.id, userId: match.organizerId, status: "CONFIRMED" },
      });
    }
    added++;
  }

  console.log(
    `${dryRun ? "[dry-run] " : ""}partidas: ${matches.length} | organizador adicionado: ${added} | já participava: ${alreadyIn} | lotadas (puladas): ${skippedFull}`,
  );

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
