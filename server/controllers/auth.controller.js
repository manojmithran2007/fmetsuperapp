const authService = require('../services/auth.service');
const { logAuditEvent } = require('./audit.controller');
const env = require('../config/env');

function getClientMeta(req) {
  const ip =
    (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';
  const userAgent = (req.headers['user-agent'] || '').toString().slice(0, 180);
  return { ip, userAgent };
}

function getResetRedirectUrl(req) {
  if (env.APP_URL) {
    return `${env.APP_URL}/reset-password.html`;
  }
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'http').toString().split(',')[0].trim();
  if (host) {
    return `${proto}://${host}/reset-password.html`;
  }
  return 'http://localhost:5000/reset-password.html';
}

function extractBearerToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

/**
 * Handle staff registration request
 */
async function handleRegister(req, res, next) {
  try {
    const { fullName, email, password, confirmPassword } = req.body || {};

    const user = await authService.registerStaff({
      fullName,
      email,
      password,
      confirmPassword
    });

    await logAuditEvent({
      action: 'auth_register_staff',
      performedBy: user.id,
      performedByName: user.fullName,
      entityType: 'auth',
      entityId: user.id,
      details: { email: user.email, status: 'pending', ...getClientMeta(req) }
    });

    return res.status(201).json({
      success: true,
      message: 'Registration successful. Your Staff account has been created and is waiting for Admin approval.',
      user
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handle user login request (Admin and Staff)
 */
async function handleLogin(req, res, next) {
  const meta = getClientMeta(req);
  const attemptedEmail = (req.body?.email || '').toString().trim().toLowerCase();

  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Institutional email and password are required.'
      });
    }

    const authResult = await authService.loginUser({ email, password });

    await logAuditEvent({
      action: 'auth_login_success',
      performedBy: authResult.profile.id,
      performedByName: authResult.profile.fullName,
      entityType: 'auth',
      entityId: authResult.profile.id,
      details: { email: authResult.profile.email, role: authResult.profile.role, ...meta }
    });

    return res.status(200).json({
      success: true,
      message: 'Authentication successful.',
      session: authResult.session,
      user: authResult.user,
      profile: authResult.profile
    });
  } catch (err) {
    await logAuditEvent({
      action: 'auth_login_failed',
      performedBy: null,
      performedByName: attemptedEmail || 'Unknown',
      entityType: 'auth',
      entityId: attemptedEmail || null,
      details: {
        email: attemptedEmail || null,
        status: err.status || 401,
        approvalStatus: err.approvalStatus || null,
        ...meta
      }
    });

    if (err.approvalStatus) {
      return res.status(err.status || 403).json({
        success: false,
        approvalStatus: err.approvalStatus,
        error: err.message
      });
    }
    next(err);
  }
}

/**
 * Handle session token refresh
 */
async function handleRefresh(req, res, next) {
  try {
    const { refreshToken } = req.body || {};
    const authResult = await authService.refreshUserSession({ refreshToken });

    return res.status(200).json({
      success: true,
      session: authResult.session,
      user: authResult.user,
      profile: authResult.profile
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handle explicit logout and server-side token revocation
 */
async function handleLogout(req, res) {
  const token = extractBearerToken(req);
  await authService.logoutUser({ accessToken: token });

  if (req.profile) {
    await logAuditEvent({
      action: 'auth_logout',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'auth',
      entityId: req.profile.id,
      details: { role: req.profile.role, ...getClientMeta(req) }
    });
  }

  return res.status(200).json({
    success: true,
    message: 'Signed out successfully.'
  });
}

/**
 * Handle forgot-password request (always returns generic 200 to prevent enumeration)
 */
async function handleForgotPassword(req, res, next) {
  try {
    const { email } = req.body || {};
    const redirectTo = getResetRedirectUrl(req);
    await authService.requestPasswordReset({ email, redirectTo });

    await logAuditEvent({
      action: 'auth_password_reset_requested',
      performedBy: null,
      performedByName: (email || '').toString().trim().toLowerCase() || 'Unknown',
      entityType: 'auth',
      entityId: (email || '').toString().trim().toLowerCase() || null,
      details: { ...getClientMeta(req) }
    });

    return res.status(200).json({
      success: true,
      message: 'If an account exists for that email address, a password reset link has been sent.'
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handle password reset completion with recovery Bearer token
 */
async function handleResetPassword(req, res, next) {
  try {
    const accessToken = extractBearerToken(req);
    const { password, confirmPassword } = req.body || {};
    const user = await authService.resetPasswordWithRecoveryToken({
      accessToken,
      password,
      confirmPassword
    });

    await logAuditEvent({
      action: 'auth_password_reset_completed',
      performedBy: user.id,
      performedByName: user.email || 'User',
      entityType: 'auth',
      entityId: user.id,
      details: { email: user.email, ...getClientMeta(req) }
    });

    return res.status(200).json({
      success: true,
      message: 'Your password has been updated. You can now sign in with your new password.'
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handle authenticated password change
 */
async function handleChangePassword(req, res, next) {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    await authService.changePassword({
      authUser: req.user,
      currentPassword,
      newPassword,
      confirmPassword
    });

    await logAuditEvent({
      action: 'auth_password_changed',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'auth',
      entityId: req.profile.id,
      details: { role: req.profile.role, ...getClientMeta(req) }
    });

    return res.status(200).json({
      success: true,
      message: 'Your password has been changed successfully.'
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Handle GET /api/auth/me to fetch authenticated profile
 */
async function handleGetMe(req, res, next) {
  try {
    return res.status(200).json({
      success: true,
      user: req.profile
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleRegister,
  handleLogin,
  handleRefresh,
  handleLogout,
  handleForgotPassword,
  handleResetPassword,
  handleChangePassword,
  handleGetMe
};
