import { env, requireEnv } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Shared helper to dispatch a transactional email via Brevo v3 API.
 */
async function dispatchBrevoEmail({ toEmail, toName, subject, htmlContent, textContent }) {
  const apiKey = requireEnv('BREVO_API_KEY');
  const senderEmail = requireEnv('BREVO_SENDER_EMAIL');
  const senderName = env.BREVO_SENDER_NAME || 'StudyMind';

  const payload = {
    sender: {
      name: senderName,
      email: senderEmail,
    },
    to: [
      {
        email: toEmail,
        name: toName || toEmail,
      },
    ],
    subject,
    htmlContent,
    textContent,
  };

  let response;
  try {
    response = await fetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    logger.error('Brevo network error', { error: err.message });
    throw new AppError('Could not reach email service. Please try again.', 502, 'EMAIL_SEND_FAILED');
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    logger.error('Brevo API error', { status: response.status, body: errorText.slice(0, 300) });
    throw new AppError('Failed to send verification email. Please verify email configuration.', 502, 'EMAIL_SEND_FAILED');
  }
}

/**
 * Sends a 6-digit verification OTP email via the Brevo transactional email API.
 */
export async function sendOtpEmail({ toEmail, toName, otp }) {
  const safeName = escapeHtml(toName || 'Student');
  const safeOtp = escapeHtml(otp);

  return dispatchBrevoEmail({
    toEmail,
    toName,
    subject: 'Your StudyMind Verification Code',
    htmlContent: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="margin: 0 0 12px; color: #1e293b;">Verify your StudyMind email</h2>
        <p style="margin: 0 0 16px; color: #475569; font-size: 15px;">Hi ${safeName},</p>
        <p style="margin: 0 0 16px; color: #475569; font-size: 15px;">Use the 6-digit verification code below to activate your StudyMind account:</p>
        <div style="background: #f1f5f9; border-radius: 8px; padding: 16px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #4f46e5; margin: 0 0 16px;">
          ${safeOtp}
        </div>
        <p style="margin: 0; color: #64748b; font-size: 13px;">This code expires in <strong>10 minutes</strong>. If you did not request this, you can safely ignore this email.</p>
      </div>
    `,
    textContent: `Hi ${toName || 'Student'},\n\nYour StudyMind verification code is: ${otp}\n\nThis code expires in 10 minutes.`,
  });
}

/**
 * Sends a 6-digit password reset OTP email via the Brevo transactional email API.
 */
export async function sendPasswordResetOtpEmail({ toEmail, toName, otp }) {
  const safeName = escapeHtml(toName || 'Student');
  const safeOtp = escapeHtml(otp);

  return dispatchBrevoEmail({
    toEmail,
    toName,
    subject: 'Reset your StudyMind password',
    htmlContent: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="margin: 0 0 12px; color: #1e293b;">Reset your StudyMind password</h2>
        <p style="margin: 0 0 16px; color: #475569; font-size: 15px;">Hi ${safeName},</p>
        <p style="margin: 0 0 16px; color: #475569; font-size: 15px;">Use this 6-digit OTP to reset your StudyMind password:</p>
        <div style="background: #f1f5f9; border-radius: 8px; padding: 16px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #4f46e5; margin: 0 0 16px;">
          ${safeOtp}
        </div>
        <p style="margin: 0; color: #64748b; font-size: 13px;">This code expires in <strong>10 minutes</strong>. If you didn&apos;t request a password reset, you can safely ignore this email.</p>
      </div>
    `,
    textContent: `Hi ${toName || 'Student'},\n\nYour StudyMind password reset OTP is: ${otp}\n\nThis code expires in 10 minutes.`,
  });
}
