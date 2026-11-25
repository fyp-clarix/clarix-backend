import { Injectable } from "@nestjs/common";
import { AssignmentRepository } from "./assignment.repository.js";
import { Account } from "../../../generated/prisma/client.js";
import { ProposeAssignmentDto } from "../dto/propose-assignment.dto.js";

@Injectable()
export class AssignmentService {
  constructor(
    private readonly repository: AssignmentRepository,
  ) {}

  propose(actor: Account, eventId: string, dto: ProposeAssignmentDto) {

  }
}
