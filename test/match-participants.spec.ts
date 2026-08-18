import { describe, expect, it, vi } from "vitest";
import type {
  MatchParticipantControllerContract,
  ParticipantWithMatch,
} from "../src/controllers/match-participant-controller";
import { registerMatchParticipantRoutes } from "../src/routes/match-participants";
import {
  adminHeaders,
  buildTestApp,
  OTHER_USER_ID,
  TEST_USER_ID,
  userHeaders,
} from "./helpers/auth";

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const PARTICIPANT_ID = "33333333-3333-4333-8333-333333333333";

type ControllerMock = MatchParticipantControllerContract & {
  joinMatch: ReturnType<typeof vi.fn>;
  listParticipantsByMatch: ReturnType<typeof vi.fn>;
  getParticipantById: ReturnType<typeof vi.fn>;
  getMatchOrganizerId: ReturnType<typeof vi.fn>;
  updateParticipantStatus: ReturnType<typeof vi.fn>;
  leaveMatch: ReturnType<typeof vi.fn>;
};

function makeParticipant(overrides: Record<string, unknown> = {}) {
  return {
    id: PARTICIPANT_ID,
    matchId: MATCH_ID,
    userId: OTHER_USER_ID,
    status: "WAITING",
    joinedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  } as any;
}

/** Participante + partida, no formato que as rotas usam para autorizar. */
function makeParticipantWithMatch(
  overrides: Record<string, unknown> = {},
): ParticipantWithMatch {
  const participant = makeParticipant(overrides);
  return {
    ...participant,
    match: {
      id: MATCH_ID,
      // por padrão o dono da partida é o usuário do token
      organizerId: (overrides["organizerId"] as string) ?? TEST_USER_ID,
    },
  };
}

function createControllerMock(
  overrides?: Partial<MatchParticipantControllerContract>,
): ControllerMock {
  return {
    joinMatch: vi.fn(
      overrides?.joinMatch ??
        (async (data) => makeParticipant({ matchId: data.matchId, userId: data.userId, status: data.status })),
    ),
    listParticipantsByMatch: vi.fn(overrides?.listParticipantsByMatch ?? (async () => [])),
    getParticipantById: vi.fn(
      overrides?.getParticipantById ?? (async () => makeParticipantWithMatch()),
    ),
    getMatchOrganizerId: vi.fn(overrides?.getMatchOrganizerId ?? (async () => TEST_USER_ID)),
    updateParticipantStatus: vi.fn(
      overrides?.updateParticipantStatus ??
        (async (_id, data) => makeParticipant({ status: data.status })),
    ),
    leaveMatch: vi.fn(overrides?.leaveMatch ?? (async () => true)),
  } as ControllerMock;
}

function buildApp(controller: ControllerMock) {
  return buildTestApp((instance) =>
    registerMatchParticipantRoutes(instance, { controller }),
  );
}

describe("MatchParticipant routes", () => {
  describe("autenticação e autorização", () => {
    it("rejeita requisições sem token", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      for (const [method, url] of [
        ["POST", `/matches/${MATCH_ID}/participants`],
        ["GET", `/matches/${MATCH_ID}/participants`],
        ["PATCH", `/participants/${PARTICIPANT_ID}/status`],
        ["DELETE", `/matches/${MATCH_ID}/participants/${TEST_USER_ID}`],
      ] as const) {
        const response = await app.inject({
          method,
          url,
          payload: { status: "CONFIRMED" },
        });
        expect(response.statusCode, `${method} ${url}`).toBe(401);
      }
    });

    it("entra na partida como o usuário do token, ignorando o body", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "POST",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants`,
        payload: { userId: OTHER_USER_ID, status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(201);
      expect(controller.joinMatch).toHaveBeenCalledWith({
        matchId: MATCH_ID,
        userId: TEST_USER_ID,
        status: "WAITING",
      });
    });

    it("não deixa um participante qualquer confirmar alguém", async () => {
      const controller = createControllerMock({
        getParticipantById: async () =>
          makeParticipantWithMatch({ organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(403);
      expect(controller.updateParticipantStatus).not.toHaveBeenCalled();
    });

    it("deixa o próprio participante registrar que saiu", async () => {
      const controller = createControllerMock({
        getParticipantById: async () =>
          makeParticipantWithMatch({ userId: TEST_USER_ID, organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "LEFT" },
      });

      expect(response.statusCode).toBe(200);
      expect(controller.updateParticipantStatus).toHaveBeenCalledWith(PARTICIPANT_ID, {
        status: "LEFT",
      });
    });

    it("não deixa o participante se auto-confirmar", async () => {
      const controller = createControllerMock({
        getParticipantById: async () =>
          makeParticipantWithMatch({ userId: TEST_USER_ID, organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(403);
    });

    it("deixa o organizador confirmar um participante", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(200);
      expect(controller.updateParticipantStatus).toHaveBeenCalledWith(PARTICIPANT_ID, {
        status: "CONFIRMED",
      });
    });

    it("não deixa remover outro participante sem ser o organizador", async () => {
      const controller = createControllerMock({
        getMatchOrganizerId: async () => OTHER_USER_ID,
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants/${OTHER_USER_ID}`,
      });

      expect(response.statusCode).toBe(403);
      expect(controller.leaveMatch).not.toHaveBeenCalled();
    });

    it("deixa o organizador remover outro participante", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants/${OTHER_USER_ID}`,
      });

      expect(response.statusCode).toBe(204);
      expect(controller.leaveMatch).toHaveBeenCalledWith(MATCH_ID, OTHER_USER_ID);
    });

    it("deixa qualquer um sair da própria partida sem consultar o organizador", async () => {
      const controller = createControllerMock({
        getMatchOrganizerId: async () => OTHER_USER_ID,
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants/${TEST_USER_ID}`,
      });

      expect(response.statusCode).toBe(204);
      expect(controller.getMatchOrganizerId).not.toHaveBeenCalled();
    });

    it("404 ao remover participante de partida inexistente", async () => {
      const controller = createControllerMock({
        getMatchOrganizerId: async () => null,
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants/${OTHER_USER_ID}`,
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().message).toBe("Match not found");
    });

    it("admin gerencia participantes de qualquer partida", async () => {
      const controller = createControllerMock({
        getParticipantById: async () =>
          makeParticipantWithMatch({ organizerId: OTHER_USER_ID }),
      });
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: adminHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(200);
    });
  });

  describe("entrar na partida", () => {
    const errorCases: Array<[string, string, number]> = [
      ["Match not found", "Match not found", 404],
      ["User not found", "User not found", 404],
      ["User already joined this match", "User already joined this match", 409],
      ["Match is full", "Match is full", 409],
    ];

    for (const [thrown, message, status] of errorCases) {
      it(`responde ${status} para "${thrown}"`, async () => {
        const controller = createControllerMock({
          joinMatch: async () => {
            throw new Error(thrown);
          },
        });
        const app = await buildApp(controller);

        const response = await app.inject({
          method: "POST",
          headers: userHeaders(app),
          url: `/matches/${MATCH_ID}/participants`,
          payload: {},
        });

        expect(response.statusCode).toBe(status);
        expect(response.json().message).toBe(message);
      });
    }
  });

  it("lists participants by match", async () => {
    const controller = createControllerMock({
      listParticipantsByMatch: async () => [
        makeParticipant({ id: "participant-1", status: "CONFIRMED" }),
        makeParticipant({ id: "participant-2", status: "WAITING" }),
      ],
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}/participants`,
    });

    expect(response.statusCode).toBe(200);
    expect(controller.listParticipantsByMatch).toHaveBeenCalledWith(MATCH_ID);
    expect(response.json()).toHaveLength(2);
  });

  it("returns 404 when updating non-existent participant", async () => {
    const controller = createControllerMock({
      getParticipantById: async () => null,
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/participants/${PARTICIPANT_ID}/status`,
      payload: { status: "CONFIRMED" },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe("Participant not found");
  });

  it("returns 409 when updating status but match is full", async () => {
    const controller = createControllerMock({
      updateParticipantStatus: async () => {
        throw new Error("Match is full");
      },
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/participants/${PARTICIPANT_ID}/status`,
      payload: { status: "CONFIRMED" },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().message).toBe("Match is full");
  });

  it("returns 404 when removing non-existent participant", async () => {
    const controller = createControllerMock({
      leaveMatch: async () => false,
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "DELETE",
      headers: userHeaders(app),
      url: `/matches/${MATCH_ID}/participants/${TEST_USER_ID}`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().message).toBe("Participant not found");
  });

  describe("validação", () => {
    it("valida matchId UUID no POST", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "POST",
        headers: userHeaders(app),
        url: "/matches/invalid-match-id/participants",
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida matchId UUID no GET", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "GET",
        headers: userHeaders(app),
        url: "/matches/invalid-match-id/participants",
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida id do participante no PATCH", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: "/participants/invalid-id/status",
        payload: { status: "CONFIRMED" },
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida userId UUID no DELETE", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/matches/${MATCH_ID}/participants/invalid-user`,
      });

      expect(response.statusCode).toBe(400);
    });

    it("rejeita status fora do enum", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/participants/${PARTICIPANT_ID}/status`,
        payload: { status: "invalid-status" },
      });

      expect(response.statusCode).toBe(400);
    });

    for (const status of ["CONFIRMED", "WAITING", "LEFT", "NO_SHOW"] as const) {
      it(`aceita o status ${status}`, async () => {
        const controller = createControllerMock();
        const app = await buildApp(controller);

        const response = await app.inject({
          method: "PATCH",
          headers: userHeaders(app),
          url: `/participants/${PARTICIPANT_ID}/status`,
          payload: { status },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json().status).toBe(status);
      });
    }
  });
});
