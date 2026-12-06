import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { env, requireEnv } from '../config/env.js';
import { AppError } from './errorHandler.js';

/**
 * Verifies the Bearer JWT and attaches the authenticated, verified user to req.user.
 */
export async function requireAuth(req, _res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication required.', 401, 'UNAUTHORIZED');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Authentication required.', 401, 'UNAUTHORIZED');
    }

    const secret = requireEnv('JWT_SECRET');
    let payload;
    try {
      payload = jwt.verify(token, secret);
    } catch {
      throw new AppError('Invalid or expired session. Please log in again.', 401, 'INVALID_TOKEN');
    }

    const user = await User.findById(payload.sub);
    if (!user) {
      throw new AppError('Account no longer exists.', 401, 'UNAUTHORIZED');
    }
    if (!user.isVerified) {
      throw new AppError('Email verification required.', 403, 'EMAIL_NOT_VERIFIED');
    }

    const role = env.adminEmails.includes(user.email.toLowerCase()) ? 'admin' : user.role;

    req.user = {
      id: user._id.toString(),
      _id: user._id,
      name: user.name,
      email: user.email,
      role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Restricts access to emails listed in ADMIN_EMAILS env.
 */
export function requireAdmin(req, _res, next) {
  const email = req.user?.email?.toLowerCase();
  if (!email || !env.adminEmails.includes(email) || req.user?.role !== 'admin') {
    return next(new AppError('Admin access required.', 403, 'FORBIDDEN'));
  }
  return next();
}
