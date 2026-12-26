const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { isMissingSchemaError } = require('../utils/tenant');

/**
 * Resolve optional college metadata (backward-compatible if college_id column/table not yet migrated).
 */
async function fetchCollegeMeta(collegeId) {
  if (!collegeId) return { collegeId: null, collegeName: null, collegeSlug: null, collegeStatus: null };
  const { data: college, error } = await supabaseAdmin
    .from('colleges')
    .select('id, name, slug, status')
    .eq('id', collegeId)
    .maybeSingle();

  if (error || !college) {
    return { collegeId, collegeName: null, collegeSlug: null, collegeStatus: null };
  }
  return {
    collegeId: college.id,
    collegeName: college.name,
    collegeSlug: college.slug,
    collegeStatus: college.status
  };
}

/**
 * Authentication Middleware:
 * Verifies Supabase JWT token from Authorization header,
 * retrieves the corresponding application profile (admin or staff),
 * and attaches both req.user and req.profile.
 */
async function requireAuth(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({
        success: false,
        error: 'Backend is waiting for Supabase credentials in .env. Please configure them.'
      });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Authentication token is required.'
      });
    }

    const token = authHeader.split(' ')[1].trim();
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Invalid authentication token.'
      });
    }

    // Verify token with Supabase Auth
    const { data: userData, error: authError } = await supabaseAdmin.auth.getUser(token);

    if (authError || !userData?.user) {
      return res.status(401).json({
        success: false,
        error: 'Session expired or invalid token. Please log in again.'
      });
    }

    const authUser = userData.user;

    // 1. Check if user is a Platform Super Admin (gracefully skipped if table not yet migrated)
    const { data: superAdminProfile, error: superAdminErr } = await supabaseAdmin
      .from('super_admin_profiles')
      .select('id, full_name, email, role, is_active, created_at')
      .eq('id', authUser.id)
      .maybeSingle();

    if (superAdminErr && !isMissingSchemaError(superAdminErr)) {
      return next(superAdminErr);
    }

    if (superAdminProfile) {
      req.user = authUser;
      req.profile = {
        id: superAdminProfile.id,
        fullName: superAdminProfile.full_name,
        email: superAdminProfile.email,
        role: 'super_admin',
        isActive: superAdminProfile.is_active,
        approvalStatus: 'approved',
        collegeId: null
      };
      return next();
    }

    // 2. Check if user is a College Admin (strictly bound to Supabase auth.users.id)
    let adminProfile = null;
    let adminErr = null;
    ({ data: adminProfile, error: adminErr } = await supabaseAdmin
      .from('admin_profiles')
      .select('id, full_name, email, role, is_active, college_id, created_at')
      .eq('id', authUser.id)
      .maybeSingle());

    if (adminErr && isMissingSchemaError(adminErr)) {
      ({ data: adminProfile, error: adminErr } = await supabaseAdmin
        .from('admin_profiles')
        .select('id, full_name, email, role, is_active, created_at')
        .eq('id', authUser.id)
        .maybeSingle());
    }

    if (adminErr) {
      return next(adminErr);
    }

    if (adminProfile) {
      const collegeMeta = await fetchCollegeMeta(adminProfile.college_id);
      req.user = authUser;
      req.profile = {
        id: adminProfile.id,
        fullName: adminProfile.full_name,
        email: adminProfile.email,
        role: 'admin',
        isActive: adminProfile.is_active,
        approvalStatus: 'approved', // Admins are always implicitly approved
        ...collegeMeta
      };
      req.collegeId = collegeMeta.collegeId;
      return next();
    }

    // 3. Check if user is a Staff member (strictly bound to Supabase auth.users.id)
    let staffProfile = null;
    let staffErr = null;
    ({ data: staffProfile, error: staffErr } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, full_name, email, role, approval_status, is_active, approved_at, approved_by, college_id, created_at')
      .eq('id', authUser.id)
      .maybeSingle());

    if (staffErr && isMissingSchemaError(staffErr)) {
      ({ data: staffProfile, error: staffErr } = await supabaseAdmin
        .from('staff_profiles')
        .select('id, full_name, email, role, approval_status, is_active, approved_at, approved_by, created_at')
        .eq('id', authUser.id)
        .maybeSingle());
    }

    if (staffErr) {
      return next(staffErr);
    }

    if (staffProfile) {
      const collegeMeta = await fetchCollegeMeta(staffProfile.college_id);
      req.user = authUser;
      req.profile = {
        id: staffProfile.id,
        fullName: staffProfile.full_name,
        email: staffProfile.email,
        role: 'staff',
        approvalStatus: staffProfile.approval_status,
        isActive: staffProfile.is_active,
        approvedAt: staffProfile.approved_at,
        approvedBy: staffProfile.approved_by,
        ...collegeMeta
      };
      req.collegeId = collegeMeta.collegeId;
      return next();
    }

    // 4. Check if user is a Student (gracefully skipped if student_profiles table not yet migrated)
    const { data: studentProfile, error: studentErr } = await supabaseAdmin
      .from('student_profiles')
      .select('id, student_id, college_id, full_name, email, role, is_active, created_at')
      .eq('id', authUser.id)
      .maybeSingle();

    if (studentErr && !isMissingSchemaError(studentErr)) {
      return next(studentErr);
    }

    if (studentProfile) {
      const collegeMeta = await fetchCollegeMeta(studentProfile.college_id);
      req.user = authUser;
      req.profile = {
        id: studentProfile.id,
        studentId: studentProfile.student_id,
        fullName: studentProfile.full_name,
        email: studentProfile.email,
        role: 'student',
        isActive: studentProfile.is_active,
        approvalStatus: 'approved',
        ...collegeMeta
      };
      req.collegeId = collegeMeta.collegeId;
      return next();
    }

    // User authenticated in Auth, but has no application profile
    return res.status(403).json({
      success: false,
      error: 'User profile not found in system records.'
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  requireAuth
};
