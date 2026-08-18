import type { JoinMatchData, UpdateParticipantStatusData } from "../services/match-participant-service";
import { MatchParticipantService } from "../services/match-participant-service";
import type { MatchParticipant } from "../../generated/prisma/client";

/** O que as rotas precisam saber para autorizar uma alteração de participante. */
export type ParticipantWithMatch = MatchParticipant & {
  match: { id: string; organizerId: string };
};

export interface MatchParticipantControllerContract {
  joinMatch(data: JoinMatchData): Promise<MatchParticipant>;
  listParticipantsByMatch(matchId: string): Promise<MatchParticipant[]>;
  getParticipantById(id: string): Promise<ParticipantWithMatch | null>;
  getMatchOrganizerId(matchId: string): Promise<string | null>;
  updateParticipantStatus(id: string, data: UpdateParticipantStatusData): Promise<MatchParticipant | null>;
  leaveMatch(matchId: string, userId: string): Promise<boolean>;
}

export class MatchParticipantController implements MatchParticipantControllerContract {
  private constructor(private readonly service: MatchParticipantService) {}

  static resolve(): MatchParticipantControllerContract {
    const service = MatchParticipantService.resolve();
    return new MatchParticipantController(service);
  }

  async joinMatch(data: JoinMatchData) {
    return this.service.joinMatch(data);
  }

  async listParticipantsByMatch(matchId: string) {
    return this.service.listParticipantsByMatch(matchId);
  }

  async getParticipantById(id: string) {
    return this.service.getParticipantById(id);
  }

  async getMatchOrganizerId(matchId: string) {
    return this.service.getMatchOrganizerId(matchId);
  }

  async updateParticipantStatus(id: string, data: UpdateParticipantStatusData) {
    return this.service.updateParticipantStatus(id, data.status);
  }

  async leaveMatch(matchId: string, userId: string) {
    return this.service.leaveMatch(matchId, userId);
  }
}
