import { z } from "zod";
import { memberResponseSchema } from "../member-response.dto.js";

export const listMembersResponseSchema = z.strictObject({
  items: z.array(memberResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type ListMembersResponseDto = z.output<typeof listMembersResponseSchema>;
