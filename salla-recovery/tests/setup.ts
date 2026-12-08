process.env.DATABASE_URL ??= 'postgresql://abaya:abaya@localhost:5432/salla_recovery_test';
process.env.APP_URL ??= 'http://localhost:3100';
process.env.SESSION_SECRET ??= 'test-session-secret-test-session-secret-123';
process.env.ENCRYPTION_KEY ??= 'a'.repeat(64);
process.env.DISABLE_JOBS = 'true';
export {};
