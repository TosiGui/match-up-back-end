import "dotenv/config";
import { createPrismaClient } from "../lib/prisma";

// Seed de DEMONSTRAÇÃO — cria um cenário variado em torno do usuário "alice@example.com"
// para dá pra ver todos os estados de partida na UI. É idempotente: identifica partidas
// já criadas por este script pelo prefixo "[demo]" na location e não duplica.
//
// Rodar: npx tsx scripts/seed-demo.ts

const DEMO = "[demo]";

function daysFromNow(days: number, hour = 19) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d;
}

async function main() {
  const prisma = createPrismaClient();
  await prisma.$connect();

  // --- Usuários base ---
  const usersData = [
    { name: "Alice Silva", email: "alice@example.com", phone: "+5511999000001" },
    { name: "Bruno Costa", email: "bruno@example.com", phone: "+5511999000002" },
    { name: "Carla Souza", email: "carla@example.com", phone: "+5511999000003" },
    { name: "Diego Lima", email: "diego@example.com", phone: "+5511999000004" },
    { name: "Eva Pereira", email: "eva@example.com", phone: "+5511999000005" },
    { name: "Felipe Rocha", email: "felipe@example.com", phone: "+5511999000006" },
    { name: "Gabi Nunes", email: "gabi@example.com", phone: "+5511999000007" },
    { name: "Hugo Dias", email: "hugo@example.com", phone: "+5511999000008" },
  ];
  const users: Record<string, { id: string; name: string }> = {};
  for (const u of usersData) {
    let user = await prisma.user.findUnique({ where: { email: u.email } });
    if (!user) user = await prisma.user.create({ data: u });
    users[u.email] = { id: user.id, name: user.name };
  }
  const alice = users["alice@example.com"]!;
  const others = usersData.filter((u) => u.email !== "alice@example.com").map((u) => users[u.email]!);

  // --- Cidade / Clube / Quadras (garante uma cadeia para a demo) ---
  let city = await prisma.city.findFirst({ where: { name: "São Paulo", state: "SP" } });
  if (!city) city = await prisma.city.create({ data: { name: "São Paulo", state: "SP" } });

  const clubName = "Arena MatchUp SP";
  let club = await prisma.club.findFirst({ where: { name: clubName, cityId: city.id } });
  if (!club) club = await prisma.club.create({ data: { name: clubName, cityId: city.id, ownerId: alice.id } });

  const courts: { id: string; name: string }[] = [];
  for (const cn of ["Quadra Central", "Quadra 2", "Quadra Coberta"]) {
    let court = await prisma.court.findFirst({ where: { clubId: club.id, name: cn } });
    if (!court) court = await prisma.court.create({ data: { name: cn, clubId: club.id } });
    courts.push({ id: court.id, name: court.name });
  }

  // --- Cenários de partida ---
  // [confirmed emails], [waiting emails (=solicitações)]
  type Scenario = {
    key: string;
    sport: "TENNIS" | "PADEL";
    organizer: { id: string; name: string };
    courtIdx: number;
    inDays: number;
    maxPlayers: number;
    confirmed: string[];
    waiting: string[];
    isPrivate?: boolean;
    status?: "OPEN" | "FULL" | "CANCELED" | "FINISHED";
  };

  const scenarios: Scenario[] = [
    {
      key: "padel-abertas",
      sport: "PADEL", organizer: alice, courtIdx: 0, inDays: 2, maxPlayers: 4,
      confirmed: ["bruno@example.com", "carla@example.com"], waiting: [],
    },
    {
      key: "tenis-solicitacoes",
      sport: "TENNIS", organizer: alice, courtIdx: 1, inDays: 4, maxPlayers: 4,
      confirmed: ["diego@example.com"],
      waiting: ["eva@example.com", "felipe@example.com", "gabi@example.com"],
    },
    {
      key: "padel-lotada",
      sport: "PADEL", organizer: alice, courtIdx: 2, inDays: 6, maxPlayers: 4,
      confirmed: ["bruno@example.com", "carla@example.com", "diego@example.com", "eva@example.com"],
      waiting: [], status: "FULL",
    },
    {
      key: "tenis-privada",
      sport: "TENNIS", organizer: alice, courtIdx: 0, inDays: 8, maxPlayers: 2,
      confirmed: ["hugo@example.com"], waiting: [], isPrivate: true,
    },
    {
      key: "padel-participa-1",
      sport: "PADEL", organizer: others[0]!, courtIdx: 1, inDays: 3, maxPlayers: 6,
      confirmed: ["alice@example.com", "carla@example.com"], waiting: [],
    },
    {
      key: "tenis-participa-2",
      sport: "TENNIS", organizer: others[1]!, courtIdx: 2, inDays: 5, maxPlayers: 4,
      confirmed: ["alice@example.com", "diego@example.com", "gabi@example.com"], waiting: [],
    },
    {
      key: "padel-finalizada",
      sport: "PADEL", organizer: alice, courtIdx: 0, inDays: -5, maxPlayers: 4,
      confirmed: ["bruno@example.com", "carla@example.com", "diego@example.com", "eva@example.com"],
      waiting: [], status: "FINISHED",
    },
  ];

  let created = 0;
  for (const s of scenarios) {
    const location = `${DEMO} ${s.key}`;
    const exists = await prisma.match.findFirst({ where: { location } });
    if (exists) continue;

    const court = courts[s.courtIdx]!;
    const shareCode = s.isPrivate ? Math.random().toString(36).slice(2, 8) : null;

    const match = await prisma.match.create({
      data: {
        sport: s.sport as any,
        dateTime: daysFromNow(s.inDays),
        location,
        maxPlayers: s.maxPlayers,
        status: (s.status ?? "OPEN") as any,
        isPrivate: !!s.isPrivate,
        shareCode,
        organizerId: s.organizer.id,
        cityId: city.id,
        courtId: court.id,
      },
    });

    for (const email of s.confirmed) {
      await prisma.matchParticipant.create({
        data: { matchId: match.id, userId: users[email]!.id, status: "CONFIRMED" as any },
      });
    }
    for (const email of s.waiting) {
      await prisma.matchParticipant.create({
        data: { matchId: match.id, userId: users[email]!.id, status: "WAITING" as any },
      });
    }
    created++;
  }

  // --- Stats e reputação para todos (idempotente) ---
  for (const u of Object.values(users)) {
    for (const sport of ["TENNIS", "PADEL"] as const) {
      const existing = await prisma.playerStats.findFirst({ where: { userId: u.id, sport: sport as any } });
      if (!existing) {
        const played = Math.floor(Math.random() * 30);
        const wins = Math.floor(Math.random() * (played + 1));
        await prisma.playerStats.create({
          data: { userId: u.id, sport: sport as any, matchesPlayed: played, wins, losses: played - wins },
        });
      }
    }
    const rep = await prisma.userReputation.findUnique({ where: { userId: u.id } });
    if (!rep) {
      await prisma.userReputation.create({
        data: { userId: u.id, noShows: Math.floor(Math.random() * 3), cancellations: Math.floor(Math.random() * 2) },
      });
    }
  }

  const totalMatches = await prisma.match.count();
  console.log(`Demo seed OK — ${created} novas partidas [demo] criadas. Total no banco: ${totalMatches}.`);
  console.log("Entre como alice@example.com para ver organizadas, solicitações, lotada, privada e histórico.");
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
