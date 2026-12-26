import mongoose from 'mongoose';

const usageCountersSchema = new mongoose.Schema(
  {
    date: { type: String, default: '' }, // YYYY-MM-DD (UTC)
    chatCount: { type: Number, default: 0 },
    uploadCount: { type: Number, default: 0 },
    generationCount: { type: Number, default: 0 },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    otpHash: {
      type: String,
      select: false,
    },
    otpExpiresAt: {
      type: Date,
      select: false,
    },
    otpAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    otpLastSentAt: {
      type: Date,
      select: false,
    },
    otpResendWindowStart: {
      type: Date,
      select: false,
    },
    otpResendCount: {
      type: Number,
      default: 0,
      select: false,
    },
    resetOtpHash: {
      type: String,
      select: false,
    },
    resetOtpExpiresAt: {
      type: Date,
      select: false,
    },
    resetOtpAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    resetOtpLastSentAt: {
      type: Date,
      select: false,
    },
    resetOtpResendWindowStart: {
      type: Date,
      select: false,
    },
    resetOtpResendCount: {
      type: Number,
      default: 0,
      select: false,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
    },
    onboardingDone: {
      type: Boolean,
      default: false,
    },
    usageCounters: {
      type: usageCountersSchema,
      default: () => ({}),
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
  }
);

export const User = mongoose.model('User', userSchema);
