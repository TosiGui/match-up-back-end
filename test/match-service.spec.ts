import { describe, expect, it, vi } from "vitest";
import { MatchService, type CreateMatchData } from "../src/services/match-service";

const ORGANIZER_ID = "11111111-1111-4111-8111-111111111111";
const CITY_ID = "33333333-3333-4333-8333-333333333333";

/**
 * O construtor do service é privado (só `resolve()` monta ele a partir do container,
 * que exige DATABASE_URL). Nos testes injetamos um prisma falso direto.
 */
function buildService() {
  const create = vi.fn(async (args: any) => ({ id: "match-1", ...args.data }));
  const prisma = {
    user: { findUnique: vi.fn(async () => ({ id: ORGANIZER_ID })) },
    city: { findUnique: vi.fn(async () => ({ id: CITY_ID })) },
    court: { findUnique: vi.fn(async () => null) },
    match: { create },
  };
  const service = new (MatchService as any)(prisma) as MatchService;
  return { service, create };
}

const baseData: CreateMatchData = {
  sport: "TENNIS" as any,
  dateTime: new Date("2026-03-01T10:00:00.000Z"),
  location: "Stadium A",
  maxPlayers: 4,
  organizerId: ORGANIZER_ID,
  cityId: CITY_ID,
};

describe("MatchService.createMatch", () => {
  it("inclui o organizador como participante CONFIRMED por padrão", async () => {
    const { service, create } = buildService();

    await service.createMatch(baseData);

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        participants: {
          create: {
            status: "CONFIRMED",
            user: { connect: { id: ORGANIZER_ID } },
          },
        },
      }),
    });
  });

  it("inclui o organizador quando organizerIsPlaying é true", async () => {
    const { service, create } = buildService();

    await service.createMatch({ ...baseData, organizerIsPlaying: true });

    expect(create.mock.calls[0]?.[0].data.participants).toBeDefined();
  });

  it("não cria participante quando organizerIsPlaying é false", async () => {
    const { service, create } = buildService();

    await service.createMatch({ ...baseData, organizerIsPlaying: false });

    expect(create.mock.calls[0]?.[0].data.participants).toBeUndefined();
  });
});
