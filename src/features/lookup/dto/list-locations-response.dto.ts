import { z } from 'zod';

// Public Malaysian places only (seeded lookup data), never a household or beneficiary address.
export const locationSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().meta({ example: 'Darul Makmur Stadium' }),
  publicAddress: z.string().meta({ example: 'Jalan Stadium, Kuantan, Pahang' }),
  area: z.string().nullable().meta({ example: 'Kuantan' }),
  latitude: z.number(),
  longitude: z.number(),
});

export const listLocationsResponseSchema = z.strictObject({
  items: z.array(locationSchema),
});

export type ListLocationsResponseDto = z.output<typeof listLocationsResponseSchema>;
