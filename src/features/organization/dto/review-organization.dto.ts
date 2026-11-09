import { z } from "zod";
import { reviewReasonSchema } from "../../../common/schemas.js";

// Body of both approve and reject; the reason is required either way.
export const orgReviewSchema = z.strictObject({
  reason: reviewReasonSchema,
});

export type OrgReviewDto = z.output<typeof orgReviewSchema>;
