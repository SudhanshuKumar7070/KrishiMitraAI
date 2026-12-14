import { describe, it, expect } from '@jest/globals';
import request from 'supertest';
import app from '../src/app.js';
import { User } from '../src/modules/auth/user.model.js';

describe('Phone + Password Auth (JWT Access & Refresh Tokens)', () => {
  it('registers a user, hashes password with bcrypt, and authenticates protected routes with Bearer token', async () => {
    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Ramesh Patel',
      phone: '+91 98765 43210',
      password: 'secret-password-123',
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.data.user.name).toBe('Ramesh Patel');
    expect(regRes.body.data.user.phone).toBe('+919876543210');
    expect(regRes.body.data.accessToken).toBeTruthy();
    expect(regRes.body.data.refreshToken).toBeTruthy();

    const storedUser = await User.findById(regRes.body.data.user.id)
      .select('+passwordHash +refreshTokenHash')
      .lean();
    expect(storedUser.passwordHash).toBeTruthy();
    expect(storedUser.passwordHash).not.toBe('secret-password-123');
    expect(storedUser.passwordHash.startsWith('$2')).toBe(true);

    // Duplicate phone registration is rejected
    const dupRes = await request(app).post('/api/auth/register').send({
      name: 'Duplicate User',
      phone: '+919876543210',
      password: 'another-password',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('PHONE_ALREADY_REGISTERED');

    // Missing credentials rejected
    const unauthRes = await request(app).get('/api/farms');
    expect(unauthRes.status).toBe(401);

    // Valid Bearer token accesses protected routes
    const farmsRes = await request(app)
      .get('/api/farms')
      .set('Authorization', `Bearer ${regRes.body.data.accessToken}`);
    expect(farmsRes.status).toBe(200);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${regRes.body.data.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.phone).toBe('+919876543210');
    expect(meRes.body.data.passwordHash).toBeUndefined();
  });

  it('logs in with phone/password, rotates refresh tokens, and revokes on logout', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Sita Devi',
      phone: '9988776655',
      password: 'mypassword99',
    });

    const badLogin = await request(app).post('/api/auth/login').send({
      phone: '9988776655',
      password: 'wrong-password',
    });
    expect(badLogin.status).toBe(401);

    const loginRes = await request(app).post('/api/auth/login').send({
      phone: '9988776655',
      password: 'mypassword99',
    });
    expect(loginRes.status).toBe(200);
    const oldRefresh = loginRes.body.data.refreshToken;

    // Refresh issues new token pair and invalidates old refresh token
    const refreshRes = await request(app).post('/api/auth/refresh').send({
      refreshToken: oldRefresh,
    });
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.accessToken).toBeTruthy();
    expect(refreshRes.body.data.refreshToken).toBeTruthy();

    const reusedOldRefresh = await request(app).post('/api/auth/refresh').send({
      refreshToken: oldRefresh,
    });
    expect(reusedOldRefresh.status).toBe(401);

    // Logout revokes active refresh token
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${refreshRes.body.data.accessToken}`);
    expect(logoutRes.status).toBe(200);

    const afterLogoutRefresh = await request(app).post('/api/auth/refresh').send({
      refreshToken: refreshRes.body.data.refreshToken,
    });
    expect(afterLogoutRefresh.status).toBe(401);
  });
});
