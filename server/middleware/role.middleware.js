const { isValidUuid } = require('../utils/validation');

/**
 * Role-based, Tenant-based, and Approval-based Authorization Middlewares
 */

function requireSuperAdmin(req, res, next) {
  if (!req.profile) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required.'
    });
  }

  if (req.profile.role !== 'super_admin') {
    return res.status(403).json({
      success: false,
      error: 'Access denied. Super Administrator privileges required.'
    });
  }

  if (!req.profile.isActive) {
    return res.status(403).json({
      success: false,
      error: 'Super Administrator account is deactivated.'
    });
  }

  next();
}

/**
 * Resolves req.collegeId securely:
 *  - College Admin & Staff: ALWAYS bound to req.profile.collegeId (never trusts client params/body).
 *  - Super Admin: may optionally pass x-college-id header or ?collegeId= to inspect a specific college.
 *  - Backward compatibility: if req.profile.collegeId is undefined/null (pre-migration), req.collegeId is null.
 */
function requireTenant(req, res, next) {
  if (!req.profile) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required.'
    });
  }

  if (req.profile.role === 'super_admin') {
    const requestedCollegeId = req.headers['x-college-id'] || req.query?.collegeId || null;
    if (requestedCollegeId && !isValidUuid(String(requestedCollegeId))) {
      return res.status(400).json({
        success: false,
        error: 'Invalid college ID format.'
      });
    }
    req.collegeId = requestedCollegeId ? String(requestedCollegeId).trim() : null;
    return next();
  }

  if (req.profile.collegeStatus === 'suspended') {
    return res.status(403).json({
      success: false,
      error: 'Your college account is currently suspended. Please contact the platform administrator.'
    });
  }

  req.collegeId = req.profile.collegeId || null;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.profile) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required.'
    });
  }

  if (req.profile.role !== 'admin' && req.profile.role !== 'college_admin') {
    return res.status(403).json({
      success: false,
      error: 'Access denied. Administrator privileges required.'
    });
  }

  if (!req.profile.isActive) {
    return res.status(403).json({
      success: false,
      error: 'Administrator account is deactivated.'
    });
  }

  if (req.profile.collegeStatus === 'suspended') {
    return res.status(403).json({
      success: false,
      error: 'Your college account is currently suspended.'
    });
  }

  next();
}

function requireApprovedStaff(req, res, next) {
  if (!req.profile) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required.'
    });
  }

  if (req.profile.role !== 'staff') {
    return res.status(403).json({
      success: false,
      error: 'Access denied. Staff privileges required.'
    });
  }

  if (!req.profile.isActive) {
    return res.status(403).json({
      success: false,
      error: 'Your account has been deactivated.'
    });
  }

  if (req.profile.approvalStatus === 'pending') {
    return res.status(403).json({
      success: false,
      approvalStatus: 'pending',
      error: 'Your staff account is waiting for Admin approval.'
    });
  }

  if (req.profile.approvalStatus === 'rejected') {
    return res.status(403).json({
      success: false,
      approvalStatus: 'rejected',
      error: 'Your staff account has not been approved.'
    });
  }

  if (req.profile.approvalStatus !== 'approved') {
    return res.status(403).json({
      success: false,
      error: 'Staff account has not been approved.'
    });
  }

  next();
}

function requireStudent(req, res, next) {
  if (!req.profile) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required.'
    });
  }

  if (req.profile.role !== 'student') {
    return res.status(403).json({
      success: false,
      error: 'Access denied. Student privileges required.'
    });
  }

  if (!req.profile.isActive) {
    return res.status(403).json({
      success: false,
      error: 'Your student account has been deactivated.'
    });
  }

  if (req.profile.collegeStatus === 'suspended') {
    return res.status(403).json({
      success: false,
      error: 'Your college account is currently suspended.'
    });
  }

  next();
}

module.exports = {
  requireSuperAdmin,
  requireTenant,
  requireAdmin,
  requireApprovedStaff,
  requireStudent
};
