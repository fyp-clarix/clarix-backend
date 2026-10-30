import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase } from './e2e/helpers.js';

describe('Auth (e2e)', () => {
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

  it('registers, signs in, and reads the current account', async () => {
    const created = await register(app).expect(201);
    expect(created.body).not.toHaveProperty('encryptedPrivateKey');

    const { cookie } = await login(app);
    const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', cookie).expect(200);

    expect(me.body.walletAddress).toBe(created.body.walletAddress);
  });

  it('rejects a cookie-authenticated write without a valid CSRF token', async () => {
    await register(app).expect(201);
    const { cookie, csrfToken } = await login(app);
    const logout = () =>
      request(app.getHttpServer()).post(`${API}/auth/logout`).set('Cookie', cookie).set('Origin', ORIGIN);

    await logout().expect(403);
    await logout().set('X-CSRF-Token', 'wrong').expect(403);
    await logout().set('X-CSRF-Token', csrfToken).expect(204);
    await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', cookie).expect(401);
  });
});
