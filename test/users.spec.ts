import { describe, expect, it, vi } from "vitest";
import type { UserControllerContract } from "../src/controllers/user-controller";
import { registerUserRoutes } from "../src/routes/users";
import {
  adminHeaders,
  buildTestApp,
  OTHER_USER_ID,
  TEST_USER_ID,
  userHeaders,
} from "./helpers/auth";

type ControllerMock = UserControllerContract & {
  createUser: ReturnType<typeof vi.fn>;
  listUsers: ReturnType<typeof vi.fn>;
  getUserById: ReturnType<typeof vi.fn>;
  updateUser: ReturnType<typeof vi.fn>;
  deleteUser: ReturnType<typeof vi.fn>;
};

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_USER_ID,
    name: "John",
    phone: null,
    email: null,
    googleId: null,
    avatar: null,
    role: "USER",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  } as any;
}

function createControllerMock(overrides?: Partial<UserControllerContract>): ControllerMock {
  return {
    createUser: vi.fn(
      overrides?.createUser ??
        (async (data) => makeUser({ name: data.name, phone: data.phone ?? null })),
    ),
    listUsers: vi.fn(overrides?.listUsers ?? (async () => [])),
    getUserById: vi.fn(overrides?.getUserById ?? (async () => makeUser())),
    updateUser: vi.fn(
      overrides?.updateUser ?? (async (_id, data) => makeUser({ ...data })),
    ),
    deleteUser: vi.fn(overrides?.deleteUser ?? (async () => true)),
  } as ControllerMock;
}

function buildApp(controller: ControllerMock) {
  return buildTestApp((instance) => registerUserRoutes(instance, { controller }));
}

describe("User routes", () => {
  describe("autenticação e autorização", () => {
    it("rejeita requisições sem token", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      for (const [method, url] of [
        ["POST", "/users"],
        ["GET", "/users"],
        ["GET", `/users/${TEST_USER_ID}`],
        ["PATCH", `/users/${TEST_USER_ID}`],
        ["DELETE", `/users/${TEST_USER_ID}`],
      ] as const) {
        const response = await app.inject({
          method,
          url,
          payload: { name: "John" },
        });
        expect(response.statusCode, `${method} ${url}`).toBe(401);
      }
    });

    it("exige admin para criar usuário na mão", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "POST",
        headers: userHeaders(app),
        url: "/users",
        payload: { name: "John" },
      });

      expect(response.statusCode).toBe(403);
      expect(controller.createUser).not.toHaveBeenCalled();
    });

    it("impede editar o perfil de outra pessoa", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/users/${OTHER_USER_ID}`,
        payload: { name: "Invadido" },
      });

      expect(response.statusCode).toBe(403);
      expect(controller.updateUser).not.toHaveBeenCalled();
    });

    it("impede apagar a conta de outra pessoa", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: userHeaders(app),
        url: `/users/${OTHER_USER_ID}`,
      });

      expect(response.statusCode).toBe(403);
      expect(controller.deleteUser).not.toHaveBeenCalled();
    });

    it("permite editar o próprio perfil", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/users/${TEST_USER_ID}`,
        payload: { name: "Novo nome" },
      });

      expect(response.statusCode).toBe(200);
      expect(controller.updateUser).toHaveBeenCalledWith(TEST_USER_ID, {
        name: "Novo nome",
      });
    });

    it("admin edita o perfil de qualquer um", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: adminHeaders(app),
        url: `/users/${OTHER_USER_ID}`,
        payload: { name: "Ajuste" },
      });

      expect(response.statusCode).toBe(200);
    });
  });

  it("creates a user", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: adminHeaders(app),
      url: "/users",
      payload: { name: "John", phone: "12345678" },
    });

    expect(response.statusCode).toBe(201);
    expect(controller.createUser).toHaveBeenCalledWith({
      name: "John",
      phone: "12345678",
    });
  });

  it("creates user with optional phone", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "POST",
      headers: adminHeaders(app),
      url: "/users",
      payload: { name: "John" },
    });

    expect(response.statusCode).toBe(201);
    expect(controller.createUser).toHaveBeenCalledWith({ name: "John" });
  });

  it("lists all users", async () => {
    const controller = createControllerMock({
      listUsers: async () => [makeUser({ id: "1" }), makeUser({ id: "2" })],
    });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: "/users",
    });

    expect(response.statusCode).toBe(200);
    expect(controller.listUsers).toHaveBeenCalled();
    expect(response.json()).toHaveLength(2);
  });

  it("returns 404 when user not found", async () => {
    const controller = createControllerMock({ getUserById: async () => null });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "GET",
      headers: userHeaders(app),
      url: `/users/${TEST_USER_ID}`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("deletes a user", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "DELETE",
      headers: userHeaders(app),
      url: `/users/${TEST_USER_ID}`,
    });

    expect(response.statusCode).toBe(204);
    expect(controller.deleteUser).toHaveBeenCalledWith(TEST_USER_ID);
  });

  it("returns 404 when deleting non-existent user", async () => {
    const controller = createControllerMock({ deleteUser: async () => false });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "DELETE",
      headers: userHeaders(app),
      url: `/users/${TEST_USER_ID}`,
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns 404 when updating non-existent user", async () => {
    const controller = createControllerMock({ updateUser: async () => null });
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/users/${TEST_USER_ID}`,
      payload: { name: "Updated" },
    });

    expect(response.statusCode).toBe(404);
  });

  it("updates only phone", async () => {
    const controller = createControllerMock();
    const app = await buildApp(controller);

    const response = await app.inject({
      method: "PATCH",
      headers: userHeaders(app),
      url: `/users/${TEST_USER_ID}`,
      payload: { phone: "99999999" },
    });

    expect(response.statusCode).toBe(200);
    expect(controller.updateUser).toHaveBeenCalledWith(TEST_USER_ID, {
      phone: "99999999",
    });
  });

  describe("validação", () => {
    const createCases: Array<[string, Record<string, unknown>]> = [
      ["name vazio", { name: "" }],
      ["phone curto demais", { name: "John", phone: "1234" }],
      ["phone longo demais", { name: "John", phone: "1".repeat(33) }],
    ];

    for (const [label, payload] of createCases) {
      it(`rejeita create com ${label}`, async () => {
        const controller = createControllerMock();
        const app = await buildApp(controller);

        const response = await app.inject({
          method: "POST",
          headers: adminHeaders(app),
          url: "/users",
          payload,
        });

        expect(response.statusCode).toBe(400);
        expect(response.json().message).toBe("Validation error");
      });
    }

    it("valida UUID no GET", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "GET",
        headers: userHeaders(app),
        url: "/users/invalid-uuid",
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe("Validation error");
    });

    it("valida UUID no PATCH", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: adminHeaders(app),
        url: "/users/not-a-uuid",
        payload: { name: "Updated" },
      });

      expect(response.statusCode).toBe(400);
    });

    it("valida UUID no DELETE", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "DELETE",
        headers: adminHeaders(app),
        url: "/users/invalid",
      });

      expect(response.statusCode).toBe(400);
    });

    it("exige ao menos um campo no update", async () => {
      const controller = createControllerMock();
      const app = await buildApp(controller);

      const response = await app.inject({
        method: "PATCH",
        headers: userHeaders(app),
        url: `/users/${TEST_USER_ID}`,
        payload: {},
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe("Validation error");
    });
  });
});
