import { ParticipantStatus, type Prisma } from "../../generated/prisma/client";
import { container, TOKENS } from "../../lib/container";
import type { DatabaseClient } from "../../lib/prisma";

export type JoinMatchData = {
  matchId: string;
  userId: string;
  status: ParticipantStatus;
};

export type UpdateParticipantStatusData = {
  status: ParticipantStatus;
};

export class MatchParticipantService {
  private constructor(private readonly prisma: DatabaseClient) {}

  static resolve() {
    const prisma = container.resolve<DatabaseClient>(TOKENS.prisma);
    return new MatchParticipantService(prisma);
  }

  async joinMatch(data: JoinMatchData) {
    const match = await this.prisma.match.findUnique({
      where: { id: data.matchId },
      include: {
        participants: true,
      },
    });

    if (!match) {
      throw new Error("Match not found");
    }

    const user = await this.prisma.user.findUnique({
      where: { id: data.userId },
    });

    if (!user) {
      throw new Error("User not found");
    }

    const existingParticipant = await this.prisma.matchParticipant.findFirst({
      where: {
        matchId: data.matchId,
        userId: data.userId,
      },
    });

    if (existingParticipant) {
      throw new Error("User already joined this match");
    }

    const confirmedCount = match.participants.filter(
      (p) => p.status === ParticipantStatus.CONFIRMED
    ).length;

    if (data.status === ParticipantStatus.CONFIRMED && confirmedCount >= match.maxPlayers) {
      throw new Error("Match is full");
    }

    const payload: Prisma.MatchParticipantCreateInput = {
      status: data.status,
      match: {
        connect: { id: data.matchId },
      },
      user: {
        connect: { id: data.userId },
      },
    };

    return this.prisma.matchParticipant.create({ data: payload });
  }

  /**
   * Participante + o `organizerId` da partida a que ele pertence. Usado pelas rotas
   * para decidir quem pode mexer no status (o próprio participante ou o organizador).
   */
  async getParticipantById(id: string) {
    return this.prisma.matchParticipant.findUnique({
      where: { id },
      include: {
        match: {
          select: { id: true, organizerId: true },
        },
      },
    });
  }

  /** `null` quando a partida não existe. */
  async getMatchOrganizerId(matchId: string) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { organizerId: true },
    });
    return match?.organizerId ?? null;
  }

  async listParticipantsByMatch(matchId: string) {
    return this.prisma.matchParticipant.findMany({
      where: { matchId },
      include: {
        user: true,
      },
      orderBy: { joinedAt: "asc" },
    });
  }

  async updateParticipantStatus(id: string, status: ParticipantStatus) {
    const participant = await this.prisma.matchParticipant.findUnique({
      where: { id },
      include: {
        match: {
          include: {
            participants: true,
          },
        },
      },
    });

    if (!participant) {
      return null;
    }

    if (status === ParticipantStatus.CONFIRMED && participant.status !== ParticipantStatus.CONFIRMED) {
      const confirmedCount = participant.match.participants.filter(
        (p) => p.status === ParticipantStatus.CONFIRMED
      ).length;

      if (confirmedCount >= participant.match.maxPlayers) {
        throw new Error("Match is full");
      }
    }

    return this.prisma.matchParticipant.update({
      where: { id },
      data: { status },
    });
  }

  async leaveMatch(matchId: string, userId: string) {
    const participant = await this.prisma.matchParticipant.findFirst({
      where: {
        matchId,
        userId,
      },
    });

    if (!participant) {
      return false;
    }

    await this.prisma.matchParticipant.delete({
      where: { id: participant.id },
    });

    return true;
  }
}
