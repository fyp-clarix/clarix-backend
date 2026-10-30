import { z } from "zod";
import { csrfTokenSchema } from "../../../common/schemas.js";

export const csrfResponseSchema = z.strictObject({ csrfToken: csrfTokenSchema });

export type CsrfResponseDto = z.output<typeof csrfResponseSchema>;
