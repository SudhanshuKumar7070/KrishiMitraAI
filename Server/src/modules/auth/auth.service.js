import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import env from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { User } from './user.model.js';

export function normalizePhoneNumber(phone) {
  const cleaned = String(phone || '')
    .trim()
    .replace(/[\s\-().]/g, '');

  if (!/^\+?\d{10,15}$/.test(cleaned)) {
    throw new ApiError(
      400,
      'Please enter a valid 10 to 15 digit phone number',
      'INVALID_PHONE_NUMBER'
    );
  }
  return cleaned;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function serializeUser(userDoc) {
  return {
    id: String(userDoc._id),
    name: userDoc.name,
    phone: userDoc.phone,
    role: userDoc.role || 'farmer',
    createdAt: userDoc.createdAt,
  };
}

function issueTokenPair(userDoc) {
  const payload = {
    sub: String(userDoc._id),
    phone: userDoc.phone,
    name: userDoc.name,
    role: userDoc.role || 'farmer',
  };

  const accessToken = jwt.sign(payload, env.auth.jwtAccessSecret, {
    expiresIn: env.auth.accessTokenExpiresIn,
  });

  const refreshToken = jwt.sign(
    { sub: String(userDoc._id), type: 'refresh', jti: crypto.randomUUID() },
    env.auth.jwtRefreshSecret,
    { expiresIn: env.auth.refreshTokenExpiresIn }
  );

  return { accessToken, refreshToken };
}

export async function registerUser({ name, phone, password }) {
  const normalizedPhone = normalizePhoneNumber(phone);
  const existing = await User.findOne({ phone: normalizedPhone }).lean();
  if (existing) {
    throw new ApiError(
      409,
      'An account with this phone number already exists. Please log in.',
      'PHONE_ALREADY_REGISTERED'
    );
  }

  const passwordHash = await bcrypt.hash(String(password), 10);
  const user = await User.create({
    name: String(name).trim(),
    phone: normalizedPhone,
    passwordHash,
  });

  const { accessToken, refreshToken } = issueTokenPair(user);
  user.refreshTokenHash = hashToken(refreshToken);
  await user.save();

  return {
    user: serializeUser(user),
    accessToken,
    refreshToken,
  };
}

export async function loginUser({ phone, password }) {
  const normalizedPhone = normalizePhoneNumber(phone);
  const user = await User.findOne({ phone: normalizedPhone }).select('+passwordHash');

  if (!user) {
    throw new ApiError(401, 'Invalid phone number or password', 'INVALID_CREDENTIALS');
  }

  const matches = await bcrypt.compare(String(password), user.passwordHash);
  if (!matches) {
    throw new ApiError(401, 'Invalid phone number or password', 'INVALID_CREDENTIALS');
  }

  const { accessToken, refreshToken } = issueTokenPair(user);
  user.refreshTokenHash = hashToken(refreshToken);
  await user.save();

  return {
    user: serializeUser(user),
    accessToken,
    refreshToken,
  };
}

export async function refreshAuthTokens(refreshToken) {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw new ApiError(401, 'Refresh token is required', 'INVALID_REFRESH_TOKEN');
  }

  let decoded;
  try {
    decoded = jwt.verify(refreshToken, env.auth.jwtRefreshSecret);
  } catch {
    throw new ApiError(401, 'Refresh token is invalid or expired', 'INVALID_REFRESH_TOKEN');
  }

  if (!decoded?.sub || decoded?.type !== 'refresh') {
    throw new ApiError(401, 'Invalid refresh token payload', 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokenHash');
  if (!user || !user.refreshTokenHash || user.refreshTokenHash !== hashToken(refreshToken)) {
    throw new ApiError(401, 'Refresh session is invalid or revoked', 'INVALID_REFRESH_TOKEN');
  }

  const nextTokens = issueTokenPair(user);
  user.refreshTokenHash = hashToken(nextTokens.refreshToken);
  await user.save();

  return {
    user: serializeUser(user),
    accessToken: nextTokens.accessToken,
    refreshToken: nextTokens.refreshToken,
  };
}

export async function logoutUser(userId) {
  await User.findByIdAndUpdate(userId, { $set: { refreshTokenHash: null } });
}

export async function getCurrentUser(userId) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  }
  return serializeUser(user);
}
