import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  PaymentController,
  type PaymentControllerContract,
} from "../controllers/payment-controller";
import type { CreatePaymentData, UpdatePaymentData } from "../services/payment-service";
import {
  adminOnly,
  authOnly,
  authUser,
  forbidden,
  isAdmin,
} from "../auth/guards";

// Nem `userId` nem `status` entram no body: o pagador é o dono do token e todo pagamento
// nasce PENDING. Confirmar um pagamento é ação administrativa (PATCH), nunca do cliente.
const createPaymentSchema = z.object({
  matchId: z.string().uuid("Invalid match id"),
  amount: z.number().positive("Amount must be positive"),
  provider: z.string().optional(),
});

const updatePaymentSchema = z
  .object({
    amount: z.number().positive("Amount must be positive").optional(),
    status: z.string().optional(),
    provider: z.string().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

const idParamSchema = z.object({
  id: z.string().uuid("Invalid payment id"),
});

const paymentQuerySchema = z.object({
  matchId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  status: z.string().optional(),
});

type RegisterPaymentRoutesDeps = {
  controller?: PaymentControllerContract;
};

export async function registerPaymentRoutes(
  app: FastifyInstance,
  deps?: RegisterPaymentRoutesDeps,
) {
  const controller = deps?.controller ?? PaymentController.resolve();

  app.post("/payments", { preHandler: authOnly }, async (request, reply) => {
    const body = createPaymentSchema.parse(request.body);
    const data: CreatePaymentData = {
      matchId: body.matchId,
      amount: body.amount,
      userId: authUser(request).id,
      ...(body.provider !== undefined ? { provider: body.provider } : {}),
    };

    try {
      const payment = await controller.createPayment(data);
      return reply.code(201).send(payment);
    } catch (error) {
      if (error instanceof Error && 
          (error.message === "Match not found" || error.message === "User not found")) {
        return reply.code(404).send({ message: error.message });
      }
      throw error;
    }
  });

  app.get("/payments", { preHandler: authOnly }, async (request, reply) => {
    const query = paymentQuerySchema.parse(request.query);
    // Quem não é admin só enxerga os próprios pagamentos, mesmo pedindo outro userId.
    const userId = isAdmin(request) ? query.userId : authUser(request).id;
    const payments = await controller.listPayments(query.matchId, userId, query.status);
    return reply.send(payments);
  });

  app.get("/payments/:id", { preHandler: authOnly }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const payment = await controller.getPaymentById(id);
    if (!payment) {
      return reply.code(404).send({ message: "Payment not found" });
    }
    if (payment.userId !== authUser(request).id && !isAdmin(request)) {
      return forbidden(reply, "You can only view your own payments");
    }
    return reply.send(payment);
  });

  app.patch("/payments/:id", { preHandler: adminOnly }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = updatePaymentSchema.parse(request.body) as UpdatePaymentData;

    const payment = await controller.updatePayment(id, data);
    if (!payment) {
      return reply.code(404).send({ message: "Payment not found" });
    }
    return reply.send(payment);
  });

  app.delete("/payments/:id", { preHandler: adminOnly }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const deleted = await controller.deletePayment(id);
    if (!deleted) {
      return reply.code(404).send({ message: "Payment not found" });
    }
    return reply.code(204).send();
  });
}
