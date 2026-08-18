import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  MatchParticipantController,
  type MatchParticipantControllerContract,
} from "../controllers/match-participant-controller";
import type { JoinMatchData, UpdateParticipantStatusData } from "../services/match-participant-service";
import { ParticipantStatus } from "../../generated/prisma/client";
import { authOnly, authUser, forbidden, isAdmin } from "../auth/guards";

const participantStatusSchema = z.enum(
  ["CONFIRMED", "WAITING", "LEFT", "NO_SHOW"],
  { message: "Status must be CONFIRMED, WAITING, LEFT, or NO_SHOW" },
);

const updateStatusSchema = z.object({
  status: participantStatusSchema,
});

const matchIdParamSchema = z.object({
  matchId: z.string().uuid("Invalid match id"),
});

const participantIdParamSchema = z.object({
  id: z.string().uuid("Invalid participant id"),
});

const userIdParamSchema = z.object({
  userId: z.string().uuid("Invalid user id"),
});

type RegisterMatchParticipantRoutesDeps = {
  controller?: MatchParticipantControllerContract;
};

export async function registerMatchParticipantRoutes(
  app: FastifyInstance,
  deps?: RegisterMatchParticipantRoutesDeps,
) {
  const controller = deps?.controller ?? MatchParticipantController.resolve();

  // Entrar numa partida é sempre uma ação sobre si mesmo: o `userId` vem do token e o
  // status entra como WAITING. Quem confirma é o organizador, via PATCH de status —
  // senão qualquer um se auto-confirmaria e lotaria a partida sem aprovação.
  app.post("/matches/:matchId/participants", { preHandler: authOnly }, async (request, reply) => {
    const { matchId } = matchIdParamSchema.parse(request.params);

    const joinData: JoinMatchData = {
      matchId,
      userId: authUser(request).id,
      status: ParticipantStatus.WAITING,
    };

    try {
      const participant = await controller.joinMatch(joinData);
      return reply.code(201).send(participant);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "Match not found") {
          return reply.code(404).send({ message: error.message });
        }
        if (error.message === "User not found") {
          return reply.code(404).send({ message: error.message });
        }
        if (error.message === "User already joined this match") {
          return reply.code(409).send({ message: error.message });
        }
        if (error.message === "Match is full") {
          return reply.code(409).send({ message: error.message });
        }
      }
      throw error;
    }
  });

  app.get("/matches/:matchId/participants", { preHandler: authOnly }, async (request, reply) => {
    const { matchId } = matchIdParamSchema.parse(request.params);
    const participants = await controller.listParticipantsByMatch(matchId);
    return reply.send(participants);
  });

  app.patch("/participants/:id/status", { preHandler: authOnly }, async (request, reply) => {
    const { id } = participantIdParamSchema.parse(request.params);
    const data = updateStatusSchema.parse(request.body);

    const participant = await controller.getParticipantById(id);
    if (!participant) {
      return reply.code(404).send({ message: "Participant not found" });
    }

    // Organizador (e admin) aprova/recusa qualquer participante; o próprio participante
    // só consegue registrar a própria saída.
    const actor = authUser(request);
    const isOrganizer = participant.match.organizerId === actor.id || isAdmin(request);
    const isLeavingSelf =
      participant.userId === actor.id && data.status === "LEFT";

    if (!isOrganizer && !isLeavingSelf) {
      return forbidden(
        reply,
        "Only the organizer can change a participant's status",
      );
    }

    const updateData: UpdateParticipantStatusData = {
      status: data.status as ParticipantStatus,
    };

    try {
      const participant = await controller.updateParticipantStatus(id, updateData);
      if (!participant) {
        return reply.code(404).send({ message: "Participant not found" });
      }
      return reply.send(participant);
    } catch (error) {
      if (error instanceof Error && error.message === "Match is full") {
        return reply.code(409).send({ message: error.message });
      }
      throw error;
    }
  });

  const leaveQuerySchema = z.object({
    reason: z.string().optional(),
  });

  // Sair da partida (você mesmo) ou remover alguém (organizador/admin).
  app.delete("/matches/:matchId/participants/:userId", { preHandler: authOnly }, async (request, reply) => {
    const { matchId } = matchIdParamSchema.parse(request.params);
    const { userId } = userIdParamSchema.parse(request.params);
    const { reason } = leaveQuerySchema.parse(request.query);

    const actor = authUser(request);
    if (userId !== actor.id && !isAdmin(request)) {
      const organizerId = await controller.getMatchOrganizerId(matchId);
      if (organizerId === null) {
        return reply.code(404).send({ message: "Match not found" });
      }
      if (organizerId !== actor.id) {
        return forbidden(
          reply,
          "Only the organizer can remove another participant",
        );
      }
    }

    const removed = await controller.leaveMatch(matchId, userId);
    if (!removed) {
      return reply.code(404).send({ message: "Participant not found" });
    }
    if (reason) {
      request.log.info(
        { matchId, userId, reason },
        "Participant removed with reason",
      );
    }
    return reply.code(204).send();
  });
}
