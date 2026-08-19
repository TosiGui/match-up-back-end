import { describe, expect, it, vi } from "vitest";
import type { MatchControllerContract } from "../src/controllers/match-controller";
import { registerMatchRoutes } from "../src/routes/matches";
import {
  adminHeaders,
  buildTestApp,
  OTHER_USER_ID,
  TEST_USER_ID,
  userHeaders,
} from "./helpers/auth";

const MATCH_ID = "22222222-2222-4222-8222-222222222222";
const CITY_ID = "33333333-3333-4333-8333-333333333333";

type ControllerMock = MatchControllerContract & {
  createMatch: ReturnType<typeof vi.fn>;
  listMatches: ReturnType<typeof vi.fn>;
  getMatchById: ReturnType<typeof vi.fn>;
  updateMatch: ReturnType<typeof vi.fn>;
  deleteMatch: ReturnType<typeof vi.fn>;
};

/**
 * Partida com as relações que o serializer exige (organizer/city/participants).
 * O controller real sempre devolve com `include`, então o mock precisa fazer o mesmo.
 */
function makeMatch(overrides: Record<string, unknown> = {}) {
  return {
    id: "match-1",
    sport: "TENNIS",
    dateTime: new Date("2026-03-01T10:00:00.000Z"),
    location: "Stadium A",
    maxPlayers: 10,
    status: "OPEN",
    isPrivate: false,
    shareCode: null,
    organizerId: TEST_USER_ID,
    cityId: CITY_ID,
    courtId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    organizer: { id: TEST_USER_ID, name: "Organizador", avatar: null },
    city: { id: CITY_ID, name: "São Paulo", state: "SP" },
    court: null,
    participants: [],
    ...overrides,
  } as any;
}

function createControllerMock(overrides?: Partial<MatchControllerContract>): ControllerMock {
  return {
    createMatch: vi.fn(overrides?.createMatch ?? (async () => makeMatch())),
    listMatches: vi.fn(overrides?.listMatches ?? (async () => [])),
    getMatchById: vi.fn(overrides?.getMatchById ?? (async () => makeMatch())),
    updateMatch: vi.fn(overrides?.updateMatch ?? (async () => makeMatch())),
    deleteMatch: vi.fn(overrides?.deleteMatch ?? (async () => true)),
  } as ControllerMock;
}

function buildApp(controller: ControllerMock) {
  return buildTestApp((instance) => registerMatchRoutes(instance, { controller }));
}

const validCreatePayload = {
  sport: "TENNIS",
  dateTime: "2026-03-01T10:00:00.000Z",
  location: "Stadium A",
  maxPlayers: 10,
  cityId: CITY_ID,
};

describe("Match routes", () => {
  describe("autenticação e autorização", () => {
    it("rejeita requisições sem token", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      for (const [method, url] of [
        ["GET", "/matches"],
        ["POST", "/matches"],
        ["GET", `/matches/${MATCH_ID}`],
        ["PATCH", `/matches/${MATCH_ID}`],
        ["DELETE", `/matches/${MATCH_ID}`],
      ] as const) {
        const response = await app.inject({ method, url, payload: validCreatePayload });
        expect(response.statusCode, `${method} ${url}`).toBe(401);
      }

      expect(controller.createMatch).not.toHaveBeenCalled();
      expect(controller.listMatches).not.toHaveBeenCalled();
    });

    it("usa o organizador do token e ignora o organizerId enviado no body", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "POST",
        headers: userHeaders(app),
        url: "/matches",
        payload: {
          ...validCreatePayload,
          organizerId: OTHER_USER_ID, // tentativa de criar em nome de outra pessoa
        },
      });

      expect(response.statusCode).toBe(201);
      expect(controller.createMatch).toHaveBeenCalledWith(
        expect.objectContaining({ organizerId: TEST_USER_ID }),
      );
    });

    it("impede que um não-organizador atualize a partida", async () => {
      const controller = createControllerMock({
        getMatchById: async () => makeMatch({ organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}`,
        payload: { location: "Outro lugar" },
      });

      expect(response.statusCode).toBe(403);
      expect(controller.updateMatch).not.toHaveBeenCalled();
    });

    it("impede que um não-organizador apague a partida", async () => {
      const controller = createControllerMock({
        getMatchById: async () => makeMatch({ organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}`,
      });

      expect(response.statusCode).toBe(403);
      expect(controller.deleteMatch).not.toHaveBeenCalled();
    });

    it("deixa um admin gerenciar partida de terceiros", async () => {
      const controller = createControllerMock({
        getMatchById: async () => makeMatch({ organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: adminHeaders(app),
        url: `/matches/${MATCH_ID}`,
      });

      expect(response.statusCode).toBe(204);
      expect(controller.deleteMatch).toHaveBeenCalledWith(MATCH_ID);
    });
  });

  it("creates a match", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: userHeaders(app),
      url: "/matches",
      payload: validCreatePayload,
    });

    expect(response.statusCode).toBe(201);
    expect(controller.createMatch).toHaveBeenCalledWith({
      sport: "TENNIS",
      dateTime: new Date("2026-03-01T10:00:00.000Z"),
      location: "Stadium A",
      maxPlayers: 10,
      organizerId: TEST_USER_ID,
      cityId: CITY_ID,
      courtId: undefined,
      isPrivate: undefined,
      shareCode: undefined,
      organizerIsPlaying: undefined,
    });
  });

  it("repassa organizerIsPlaying quando o dono marca que vai jogar", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: userHeaders(app),
      url: "/matches",
      payload: { ...validCreatePayload, organizerIsPlaying: true },
    });

    expect(response.statusCode).toBe(201);
    expect(controller.createMatch).toHaveBeenCalledWith(
      expect.objectContaining({ organizerIsPlaying: true }),
    );
  });

  it("repassa organizerIsPlaying=false quando o dono só organiza", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: userHeaders(app),
      url: "/matches",
      payload: { ...validCreatePayload, organizerIsPlaying: false },
    });

    expect(response.statusCode).toBe(201);
    expect(controller.createMatch).toHaveBeenCalledWith(
      expect.objectContaining({ organizerIsPlaying: false }),
    );
  });

  it("returns 404 when city not found", async () => {
    const controller = createControllerMock({
      createMatch: async () => {
        throw new Error("City not found");
      },
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: userHeaders(app),
      url: "/matches",
      payload: validCreatePayload,
    });

    expect(response.statusCode).toBe(404);
  });

  it("lists all matches", async () => {
    const controller = createControllerMock({
      listMatches: async () => [makeMatch(), makeMatch({ id: "match-2" })],
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: "/matches",
    });

    expect(response.statusCode).toBe(200);
    expect(controller.listMatches).toHaveBeenCalled();
    expect(response.json()).toHaveLength(2);
  });

  it("filters matches by sport", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: "/matches?sport=tennis",
    });

    expect(response.statusCode).toBe(200);
    expect(controller.listMatches).toHaveBeenCalledWith({ sport: "TENNIS" });
  });

  it("filters matches by organizerId", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: `/matches?organizerId=${TEST_USER_ID}`,
    });

    expect(response.statusCode).toBe(200);
    expect(controller.listMatches).toHaveBeenCalledWith({ organizerId: TEST_USER_ID });
  });

  it("gets match by id", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
    });

    expect(response.statusCode).toBe(200);
    expect(controller.getMatchById).toHaveBeenCalledWith(MATCH_ID);
    expect(response.json()).toMatchObject({ sport: "tennis", city: "São Paulo" });
  });

  it("returns 404 when match not found", async () => {
    const controller = createControllerMock({ getMatchById: async () => null });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("updates a match", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
      payload: { sport: "padel" },
    });

    expect(response.statusCode).toBe(200);
    expect(controller.updateMatch).toHaveBeenCalledWith(MATCH_ID, { sport: "PADEL" });
  });

  it("returns 404 when updating non-existent match", async () => {
    const controller = createControllerMock({ getMatchById: async () => null });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
      payload: { sport: "padel" },
    });

    expect(response.statusCode).toBe(404);
    expect(controller.updateMatch).not.toHaveBeenCalled();
  });

  it("deletes a match", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "DELETE",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
    });

    expect(response.statusCode).toBe(204);
    expect(controller.deleteMatch).toHaveBeenCalledWith(MATCH_ID);
  });

  it("returns 404 when deleting non-existent match", async () => {
    const controller = createControllerMock({ getMatchById: async () => null });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "DELETE",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}`,
    });

    expect(response.statusCode).toBe(404);
    expect(controller.deleteMatch).not.toHaveBeenCalled();
  });

  describe("validação", () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["sport vazio", { ...validCreatePayload, sport: "" }],
      ["location vazio", { ...validCreatePayload, location: "" }],
      ["maxPlayers zerado", { ...validCreatePayload, maxPlayers: 0 }],
      ["dateTime inválido", { ...validCreatePayload, dateTime: "invalid-date" }],
      ["cityId não-UUID", { ...validCreatePayload, cityId: "invalid-uuid" }],
    ];

    for (const [label, payload] of cases) {
      it(`rejeita create com ${label}`, async () => {
        const controller = createControllerMock();
        const app = await buildApp(controller);

        const response = await app.inject({
          method: "POST",
          headers: userHeaders(app),
          url: "/matches",
          payload,
        });

        expect(response.statusCode).toBe(400);
      });
    }

    it("valida UUID no GET", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "GET",
        headers: userHeaders(app),
        url: "/matches/invalid-uuid",
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida UUID no PATCH", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: "/matches/not-a-uuid",
        payload: { sport: "padel" },
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida UUID no DELETE", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: "/matches/invalid",
      });

      expect(response.statusCode).toBe(400);
    });

    it("exige ao menos um campo no update", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}`,
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida organizerId UUID na query", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "GET",
        headers: userHeaders(app),
        url: "/matches?organizerId=invalid-uuid",
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("update parcial", () => {
    const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["location", { location: "Court B" }, { location: "Court B" }],
      ["maxPlayers", { maxPlayers: 20 }, { maxPlayers: 20 }],
      [
        "dateTime",
        { dateTime: "2026-04-01T15:00:00.000Z" },
        { dateTime: new Date("2026-04-01T15:00:00.000Z") },
      ],
    ];

    for (const [label, payload, expected] of cases) {
      it(`atualiza apenas ${label}`, async () => {
        const controller = createControllerMock();
        const app = await buildApp(controller);

        const response = await app.inject({
          method: "PATCH",
          headers: userHeaders(app),
          url: `/matches/${MATCH_ID}`,
          payload,
        });

        expect(response.statusCode).toBe(200);
        expect(controller.updateMatch).toHaveBeenCalledWith(MATCH_ID, expected);
      });
    }
  });
});
