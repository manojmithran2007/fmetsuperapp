const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireAdmin, requireApprovedStaff } = require('../middleware/role.middleware');
const { createRateLimiter } = require('../middleware/security.middleware');

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: 'Too many authentication attempts. Please wait a few minutes and try again.'
});

// Public route: Staff registration
router.post('/register', authRateLimiter, authController.handleRegister);

// Public route: User sign-in (Admin and Staff)
router.post('/login', authRateLimiter, authController.handleLogin);

// Public route: Refresh expired access token using refresh token
router.post('/refresh', authRateLimiter, authController.handleRefresh);

// Public route: Request password reset email (enumeration-safe)
router.post('/forgot-password', authRateLimiter, authController.handleForgotPassword);

// Recovery route: Reset password with valid Supabase recovery Bearer token
router.post('/reset-password', authRateLimiter, authController.handleResetPassword);

// Protected route: Server-side logout & audit logging
router.post('/logout', requireAuth, authController.handleLogout);

// Protected route: Authenticated password change
router.post('/change-password', requireAuth, authRateLimiter, authController.handleChangePassword);

// Protected route: Current authenticated user profile
router.get('/me', requireAuth, authController.handleGetMe);

// Verification test endpoints for Phase 1 authorization verification
router.get('/admin-check', requireAuth, requireAdmin, (req, res) => {
  res.json({
    success: true,
    message: 'Authorized as Administrator',
    profile: req.profile
  });
});

router.get('/staff-check', requireAuth, requireApprovedStaff, (req, res) => {
  res.json({
    success: true,
    message: 'Authorized as Approved Staff',
    profile: req.profile
  });
});

module.exports = router;
