import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { env, requireEnv } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { generateOtp, hashOtp, verifyOtpHash } from '../utils/otp.js';
import { sendOtpEmail, sendPasswordResetOtpEmail } from './emailService.js';
import { formatUserQuotas } from './quotaService.js';

const BCRYPT_ROUNDS = 12;
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_RESEND_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const MAX_OTP_ATTEMPTS = 5;
const MAX_RESENDS_PER_HOUR = 5;

function resolveRole(email) {
  return env.adminEmails.includes(email.toLowerCase()) ? 'admin' : 'user';
}

export function sanitizeUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    isVerified: user.isVerified,
    role: user.role,
    onboardingDone: Boolean(user.onboardingDone),
    usageCounters: user.usageCounters || {
      date: '',
      chatCount: 0,
      uploadCount: 0,
      generationCount: 0,
    },
    quota: formatUserQuotas(user),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function signAuthToken(user) {
  const secret = requireEnv('JWT_SECRET');
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    secret,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

/**
 * Registers a new user or refreshes OTP if the email exists but is still unverified.
 */
export async function signup({ name, email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const now = new Date();

  const existing = await User.findOne({ email: normalizedEmail }).select(
    '+otpLastSentAt +otpResendWindowStart +otpResendCount'
  );

  if (existing && existing.isVerified) {
    throw new AppError(
      'An account with this email already exists. Please log in.',
      409,
      'EMAIL_EXISTS'
    );
  }

  const otp = generateOtp();
  const otpHash = hashOtp(otp);
  const otpExpiresAt = new Date(now.getTime() + OTP_TTL_MS);

  if (existing && !existing.isVerified) {
    if (existing.otpLastSentAt && now.getTime() - existing.otpLastSentAt.getTime() < OTP_COOLDOWN_MS) {
      const waitSeconds = Math.ceil(
        (OTP_COOLDOWN_MS - (now.getTime() - existing.otpLastSentAt.getTime())) / 1000
      );
      throw new AppError(
        `Please wait ${waitSeconds}s before requesting a new verification code.`,
        429,
        'OTP_COOLDOWN'
      );
    }

    existing.name = name.trim();
    existing.passwordHash = passwordHash;
    existing.role = resolveRole(normalizedEmail);
    existing.otpHash = otpHash;
    existing.otpExpiresAt = otpExpiresAt;
    existing.otpAttempts = 0;
    existing.otpLastSentAt = now;
    await existing.save();

    await sendOtpEmail({
      toEmail: existing.email,
      toName: existing.name,
      otp,
    });

    return {
      message: 'Account pending verification. A fresh OTP has been sent to your email.',
      email: existing.email,
      cooldownSeconds: 60,
    };
  }

  const user = await User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash,
    isVerified: false,
    otpHash,
    otpExpiresAt,
    otpAttempts: 0,
    otpLastSentAt: now,
    otpResendWindowStart: now,
    otpResendCount: 0,
    role: resolveRole(normalizedEmail),
  });

  try {
    await sendOtpEmail({
      toEmail: user.email,
      toName: user.name,
      otp,
    });
  } catch (err) {
    // Roll back brand-new unverified user if initial email delivery fails
    await User.deleteOne({ _id: user._id });
    throw err;
  }

  return {
    message: 'Signup successful. Please check your email for the 6-digit OTP.',
    email: user.email,
    cooldownSeconds: 60,
  };
}

/**
 * Verifies a 6-digit OTP and returns a signed JWT on success.
 */
export async function verifyOtp({ email, otp }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+otpHash +otpExpiresAt +otpAttempts'
  );

  if (!user) {
    throw new AppError('Invalid email or OTP.', 400, 'INVALID_OTP');
  }

  if (user.isVerified) {
    throw new AppError('Email is already verified. Please log in.', 400, 'ALREADY_VERIFIED');
  }

  if (user.otpAttempts >= MAX_OTP_ATTEMPTS) {
    throw new AppError(
      'Maximum verification attempts reached. Please request a new OTP.',
      429,
      'OTP_MAX_ATTEMPTS'
    );
  }

  if (!user.otpHash || !user.otpExpiresAt || user.otpExpiresAt.getTime() < Date.now()) {
    throw new AppError('OTP has expired. Please request a new code.', 400, 'OTP_EXPIRED');
  }

  const isMatch = verifyOtpHash(otp, user.otpHash);
  if (!isMatch) {
    user.otpAttempts += 1;
    await user.save();
    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - user.otpAttempts);
    throw new AppError(
      remaining > 0
        ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Maximum verification attempts reached. Please request a new OTP.',
      remaining > 0 ? 400 : 429,
      remaining > 0 ? 'INVALID_OTP' : 'OTP_MAX_ATTEMPTS'
    );
  }

  user.isVerified = true;
  user.otpHash = undefined;
  user.otpExpiresAt = undefined;
  user.otpAttempts = 0;
  user.otpLastSentAt = undefined;
  user.otpResendWindowStart = undefined;
  user.otpResendCount = 0;
  user.role = resolveRole(user.email);
  user.lastLoginAt = new Date();
  await user.save();

  const token = signAuthToken(user);
  return {
    token,
    user: sanitizeUser(user),
  };
}

/**
 * Resends a fresh OTP while enforcing a 60s cooldown and max 5 resends per hour.
 */
export async function resendOtp({ email }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+otpLastSentAt +otpResendWindowStart +otpResendCount'
  );

  if (!user) {
    throw new AppError('No account found for this email.', 404, 'USER_NOT_FOUND');
  }

  if (user.isVerified) {
    throw new AppError('Email is already verified. Please log in.', 400, 'ALREADY_VERIFIED');
  }

  const now = new Date();
  if (user.otpLastSentAt && now.getTime() - user.otpLastSentAt.getTime() < OTP_COOLDOWN_MS) {
    const waitSeconds = Math.ceil(
      (OTP_COOLDOWN_MS - (now.getTime() - user.otpLastSentAt.getTime())) / 1000
    );
    throw new AppError(
      `Please wait ${waitSeconds}s before requesting another OTP.`,
      429,
      'OTP_COOLDOWN'
    );
  }

  const windowExpired =
    !user.otpResendWindowStart ||
    now.getTime() - user.otpResendWindowStart.getTime() >= OTP_RESEND_WINDOW_MS;

  if (windowExpired) {
    user.otpResendWindowStart = now;
    user.otpResendCount = 1;
  } else if (user.otpResendCount >= MAX_RESENDS_PER_HOUR) {
    throw new AppError(
      'Maximum 5 OTP resends per hour reached. Please try again later.',
      429,
      'OTP_HOURLY_LIMIT'
    );
  } else {
    user.otpResendCount += 1;
  }

  const otp = generateOtp();
  user.otpHash = hashOtp(otp);
  user.otpExpiresAt = new Date(now.getTime() + OTP_TTL_MS);
  user.otpAttempts = 0;
  user.otpLastSentAt = now;
  await user.save();

  await sendOtpEmail({
    toEmail: user.email,
    toName: user.name,
    otp,
  });

  return {
    message: 'A new 6-digit OTP has been sent to your email.',
    email: user.email,
    cooldownSeconds: 60,
  };
}

/**
 * Authenticates a verified user and returns a 7-day JWT.
 */
export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.isVerified) {
    throw new AppError(
      'Please verify your email with the OTP sent to you before logging in.',
      403,
      'EMAIL_NOT_VERIFIED'
    );
  }

  user.role = resolveRole(user.email);
  user.lastLoginAt = new Date();
  await user.save();

  const token = signAuthToken(user);
  return {
    token,
    user: sanitizeUser(user),
  };
}

/**
 * Fetches the authenticated user's sanitized profile.
 */
export async function getMe(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }
  const resolvedRole = resolveRole(user.email);
  if (user.role !== resolvedRole) {
    user.role = resolvedRole;
    await user.save();
  }
  return sanitizeUser(user);
}

/**
 * Sends a 6-digit OTP to a verified user's email for resetting their password.
 */
export async function forgotPassword({ email }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+resetOtpLastSentAt +resetOtpResendWindowStart +resetOtpResendCount'
  );

  if (!user) {
    throw new AppError('No account found with this email.', 404, 'USER_NOT_FOUND');
  }

  if (!user.isVerified) {
    throw new AppError(
      'This account is not verified yet. Please verify your email first.',
      403,
      'EMAIL_NOT_VERIFIED'
    );
  }

  const now = new Date();
  if (
    user.resetOtpLastSentAt &&
    now.getTime() - user.resetOtpLastSentAt.getTime() < OTP_COOLDOWN_MS
  ) {
    const waitSeconds = Math.ceil(
      (OTP_COOLDOWN_MS - (now.getTime() - user.resetOtpLastSentAt.getTime())) / 1000
    );
    throw new AppError(
      `Please wait ${waitSeconds}s before requesting another reset OTP.`,
      429,
      'OTP_COOLDOWN'
    );
  }

  const windowExpired =
    !user.resetOtpResendWindowStart ||
    now.getTime() - user.resetOtpResendWindowStart.getTime() >= OTP_RESEND_WINDOW_MS;

  if (windowExpired) {
    user.resetOtpResendWindowStart = now;
    user.resetOtpResendCount = 1;
  } else if (user.resetOtpResendCount >= MAX_RESENDS_PER_HOUR) {
    throw new AppError(
      'Maximum 5 password reset OTP requests per hour reached. Please try again later.',
      429,
      'OTP_HOURLY_LIMIT'
    );
  } else {
    user.resetOtpResendCount += 1;
  }

  const otp = generateOtp();
  user.resetOtpHash = hashOtp(otp);
  user.resetOtpExpiresAt = new Date(now.getTime() + OTP_TTL_MS);
  user.resetOtpAttempts = 0;
  user.resetOtpLastSentAt = now;
  await user.save();

  await sendPasswordResetOtpEmail({
    toEmail: user.email,
    toName: user.name,
    otp,
  });

  return {
    message: 'Password reset OTP sent to your email.',
    email: user.email,
    cooldownSeconds: 60,
  };
}

/**
 * Verifies the password reset OTP and updates the user's password hash.
 */
export async function resetPassword({ email, otp, newPassword }) {
  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+resetOtpHash +resetOtpExpiresAt +resetOtpAttempts'
  );

  if (!user || !user.isVerified) {
    throw new AppError('Invalid email or OTP.', 400, 'INVALID_OTP');
  }

  if (user.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
    throw new AppError(
      'Maximum reset OTP attempts reached. Please request a new OTP.',
      429,
      'OTP_MAX_ATTEMPTS'
    );
  }

  if (
    !user.resetOtpHash ||
    !user.resetOtpExpiresAt ||
    user.resetOtpExpiresAt.getTime() < Date.now()
  ) {
    throw new AppError('Reset OTP has expired or was not requested. Request a new code.', 400, 'OTP_EXPIRED');
  }

  const isMatch = verifyOtpHash(otp, user.resetOtpHash);
  if (!isMatch) {
    user.resetOtpAttempts += 1;
    await user.save();
    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - user.resetOtpAttempts);
    throw new AppError(
      remaining > 0
        ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        : 'Maximum reset OTP attempts reached. Please request a new OTP.',
      remaining > 0 ? 400 : 429,
      remaining > 0 ? 'INVALID_OTP' : 'OTP_MAX_ATTEMPTS'
    );
  }

  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.resetOtpHash = undefined;
  user.resetOtpExpiresAt = undefined;
  user.resetOtpAttempts = 0;
  user.resetOtpLastSentAt = undefined;
  user.resetOtpResendWindowStart = undefined;
  user.resetOtpResendCount = 0;
  await user.save();

  return {
    message: 'Password reset successful! You can now log in with your new password.',
  };
}

/**
 * Updates the onboarding completion status for the authenticated user.
 */
export async function updateOnboarding(userId, onboardingDone = true) {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { onboardingDone: Boolean(onboardingDone) } },
    { new: true }
  );
  if (!user) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }
  return sanitizeUser(user);
}
