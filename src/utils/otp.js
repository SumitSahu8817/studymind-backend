import crypto from 'node:crypto';
import { requireEnv } from '../config/env.js';

/**
 * Generates a cryptographically secure 6-digit numeric OTP string.
 */
export function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Computes an HMAC-SHA256 hash of the OTP so plaintext OTPs are never persisted.
 */
export function hashOtp(otp) {
  const secret = requireEnv('JWT_SECRET');
  return crypto.createHmac('sha256', secret).update(String(otp)).digest('hex');
}

/**
 * Constant-time comparison between a candidate OTP and a stored OTP hash.
 */
export function verifyOtpHash(candidateOtp, storedHash) {
  if (!candidateOtp || !storedHash) return false;
  const candidateHash = hashOtp(candidateOtp);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
