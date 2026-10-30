import { inject } from 'vitest';

// Runs in each test worker before the app is imported, so ConfigModule sees these values over .env.
Object.assign(process.env, inject('e2eEnv'));
