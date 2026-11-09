import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, createTestApp, resetDatabase, seeded } from './e2e/helpers.js';

describe('Lookups (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists active categories, signed out', async () => {
    await app.get(PrismaService).resourceCategory.create({
      data: { code: 'RETIRED', name: 'Retired', supportedType: 'GOODS', allowedUnits: ['box'], active: false },
    });

    const res = await request(app.getHttpServer()).get(`${API}/categories`).expect(200);

    expect(res.body.items).toEqual([
      { id: seeded.water, code: 'WATER', name: 'Drinking water', supportedType: 'GOODS', allowedUnits: ['litre', 'bottle'] },
      { id: seeded.food, code: 'FOOD', name: 'Food', supportedType: 'GOODS', allowedUnits: ['kg', 'pack'] },
    ]);
  });

  it('lists public places with numeric coordinates, signed out', async () => {
    const res = await request(app.getHttpServer()).get(`${API}/locations`).expect(200);

    expect(res.body.items).toHaveLength(4);
    expect(res.body.items[0]).toEqual({
      id: seeded.bukitJalil,
      name: 'Bukit Jalil National Stadium',
      publicAddress: 'Jalan Barat, Bukit Jalil, 57000 Kuala Lumpur',
      latitude: 3.054722,
      longitude: 101.691389,
    });
  });
});
