import { z } from 'zod';

// A point picked on the map for a request (2026-12-14), with the address shown publicly. The requester is told to pick
// a public spot near the need (a relief centre, a school, a road), never their home. The point must fall within Malaysia.
export const requestPlaceInputSchema = z.strictObject({
  publicAddress: z.string().trim().min(1).max(500).meta({ example: 'Jalan Hamzah, Kota Bharu, Kelantan' }),
  area: z.string().trim().min(1).max(100).nullable().optional().meta({ example: 'Kota Bharu' }),
  latitude: z.number().min(0.8).max(7.5),
  longitude: z.number().min(99.5).max(119.5),
});

export type RequestPlaceInputDto = z.output<typeof requestPlaceInputSchema>;
