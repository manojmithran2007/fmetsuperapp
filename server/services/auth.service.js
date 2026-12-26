const { supabaseAdmin, supabaseClient, isConfigured } = require('../config/supabase');
const { EMAIL_REGEX, validatePasswordStrength, validateRegistrationInput } = require('../utils/validation');
const { isMissingSchemaError } = require('../utils/tenant');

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
 * Service to register a new Staff member.
 * Strictly controlled server-side: forces role = 'staff' and approval_status = 'pending'.
 */
async function registerStaff({ fullName, email, password, confirmPassword }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env. Please configure your project credentials.');
    error.status = 503;
    throw error;
  }

  // 1. Validate input
  const validation = validateRegistrationInput({ fullName, email, password, confirmPassword });
  if (!validation.isValid) {
    const error = new Error(validation.errors.join(' '));
    error.status = 400;
    throw error;
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanFullName = fullName.trim();

  // 2. Check if email already exists in admin_profiles or staff_profiles
  const [adminCheck, staffCheck] = await Promise.all([
    supabaseAdmin.from('admin_profiles').select('id').eq('email', cleanEmail).maybeSingle(),
    supabaseAdmin.from('staff_profiles').select('id').eq('email', cleanEmail).maybeSingle()
  ]);

  if (adminCheck.data || staffCheck.data) {
    const error = new Error('An account with this email address already exists.');
    error.status = 409;
    throw error;
  }

  // 3. Create user in Supabase Auth via Admin API
  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email: cleanEmail,
    password: password,
    email_confirm: true, // Mark confirmed so they do not get blocked by email confirmation, but blocked by approval_status
    user_metadata: {
      full_name: cleanFullName,
      role: 'staff'
    }
  });

  if (authError || !authData?.user) {
    const error = new Error(authError?.message || 'Failed to create user authentication record.');
    error.status = authError?.status || 400;
    throw error;
  }

  const newUserId = authData.user.id;

  // 4. Create the Staff profile record in public.staff_profiles
  const { data: profileData, error: profileError } = await supabaseAdmin
    .from('staff_profiles')
    .insert([
      {
        id: newUserId,
        full_name: cleanFullName,
        email: cleanEmail,
        role: 'staff',
        approval_status: 'pending',
        is_active: true
      }
    ])
    .select('id, full_name, email, role, approval_status, is_active, created_at')
    .single();

  if (profileError) {
    // Rollback auth user creation if profile insert fails
    await supabaseAdmin.auth.admin.deleteUser(newUserId).catch((delErr) => {
      console.error('Failed to rollback orphaned auth user:', delErr);
    });

    const error = new Error('Failed to initialize staff application profile. ' + (profileError.message || ''));
    error.status = 500;
    throw error;
  }

  return {
    id: profileData.id,
    fullName: profileData.full_name,
    email: profileData.email,
    role: profileData.role,
    approvalStatus: profileData.approval_status,
    isActive: profileData.is_active,
    createdAt: profileData.created_at
  };
}

/**
 * Service to authenticate user (Admin or Staff) using Supabase Auth,
 * retrieve their application profile, and validate approval and active statuses.
 */
async function loginUser({ email, password }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env. Please configure your project credentials.');
    error.status = 503;
    throw error;
  }

  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail || !password) {
    const error = new Error('Institutional email and password are required.');
    error.status = 400;
    throw error;
  }

  // 1. Authenticate with Supabase Auth
  const authClient = supabaseClient || supabaseAdmin;
  const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
    email: cleanEmail,
    password: password
  });

  if (authError || !authData?.user || !authData?.session) {
    const error = new Error(authError?.message || 'Invalid email or password. Please try again.');
    error.status = 401;
    throw error;
  }

  const authUser = authData.user;
  const session = authData.session;

  // 2. Resolve verified role & tenant profile strictly by auth.users.id (ignores any client-supplied role/collegeId)
  const profile = await resolveUserProfile(authUser.id);

  return {
    session,
    user: authUser,
    profile
  };
}

/**
 * Shared profile lookup strictly bound to Supabase auth.users.id.
 * Checks: super_admin_profiles -> admin_profiles -> staff_profiles -> student_profiles.
 */
async function resolveUserProfile(authUserId) {
  // 1. Platform Super Admin (gracefully skipped if phase7_multitenant.sql not yet executed)
  const { data: superAdminProfile, error: superAdminErr } = await supabaseAdmin
    .from('super_admin_profiles')
    .select('id, full_name, email, role, is_active, created_at')
    .eq('id', authUserId)
    .maybeSingle();

  if (superAdminErr && !isMissingSchemaError(superAdminErr)) {
    const error = new Error('Failed to verify administrator profile.');
    error.status = 500;
    throw error;
  }

  if (superAdminProfile) {
    if (!superAdminProfile.is_active) {
      const error = new Error('Super Administrator account is deactivated.');
      error.status = 403;
      error.reason = 'account_inactive';
      throw error;
    }

    return {
      id: superAdminProfile.id,
      fullName: superAdminProfile.full_name,
      email: superAdminProfile.email,
      role: 'super_admin',
      isActive: superAdminProfile.is_active,
      approvalStatus: 'approved',
      collegeId: null
    };
  }

  // 2. College Admin (compatible with existing role='admin' and future role='college_admin')
  let adminProfile = null;
  let adminErr = null;
  ({ data: adminProfile, error: adminErr } = await supabaseAdmin
    .from('admin_profiles')
    .select('id, full_name, email, role, is_active, college_id, created_at')
    .eq('id', authUserId)
    .maybeSingle());

  if (adminErr && isMissingSchemaError(adminErr)) {
    ({ data: adminProfile, error: adminErr } = await supabaseAdmin
      .from('admin_profiles')
      .select('id, full_name, email, role, is_active, created_at')
      .eq('id', authUserId)
      .maybeSingle());
  }

  if (adminErr) {
    const error = new Error('Failed to verify administrator profile.');
    error.status = 500;
    throw error;
  }

  if (adminProfile) {
    if (!adminProfile.is_active) {
      const error = new Error('Administrator account is deactivated.');
      error.status = 403;
      error.reason = 'account_inactive';
      throw error;
    }
    const collegeMeta = await fetchCollegeMeta(adminProfile.college_id);
    if (collegeMeta.collegeStatus === 'suspended') {
      const error = new Error('Your college account is currently suspended.');
      error.status = 403;
      error.reason = 'college_suspended';
      throw error;
    }

    return {
      id: adminProfile.id,
      fullName: adminProfile.full_name,
      email: adminProfile.email,
      role: adminProfile.role === 'college_admin' ? 'college_admin' : 'admin',
      isActive: adminProfile.is_active,
      approvalStatus: 'approved',
      ...collegeMeta
    };
  }

  // 3. Staff Member
  let staffProfile = null;
  let staffErr = null;
  ({ data: staffProfile, error: staffErr } = await supabaseAdmin
    .from('staff_profiles')
    .select('id, full_name, email, role, approval_status, is_active, approved_at, approved_by, college_id, created_at')
    .eq('id', authUserId)
    .maybeSingle());

  if (staffErr && isMissingSchemaError(staffErr)) {
    ({ data: staffProfile, error: staffErr } = await supabaseAdmin
      .from('staff_profiles')
      .select('id, full_name, email, role, approval_status, is_active, approved_at, approved_by, created_at')
      .eq('id', authUserId)
      .maybeSingle());
  }

  if (staffErr) {
    const error = new Error('Failed to verify staff profile.');
    error.status = 500;
    throw error;
  }

  if (staffProfile) {
    if (!staffProfile.is_active) {
      const error = new Error('Your account has been deactivated.');
      error.status = 403;
      error.reason = 'account_inactive';
      throw error;
    }
    if (staffProfile.approval_status === 'pending') {
      const error = new Error('Your staff account is waiting for Admin approval.');
      error.status = 403;
      error.approvalStatus = 'pending';
      error.reason = 'pending_approval';
      throw error;
    }
    if (staffProfile.approval_status === 'rejected') {
      const error = new Error('Your staff account has not been approved.');
      error.status = 403;
      error.approvalStatus = 'rejected';
      error.reason = 'rejected';
      throw error;
    }
    if (staffProfile.approval_status !== 'approved') {
      const error = new Error('Staff account has not been approved.');
      error.status = 403;
      error.approvalStatus = staffProfile.approval_status;
      error.reason = 'unapproved';
      throw error;
    }
    const collegeMeta = await fetchCollegeMeta(staffProfile.college_id);
    if (collegeMeta.collegeStatus === 'suspended') {
      const error = new Error('Your college account is currently suspended.');
      error.status = 403;
      error.reason = 'college_suspended';
      throw error;
    }

    return {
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
  }

  // 4. Student Profile (foundation; gracefully skipped if student_profiles table not yet migrated)
  const { data: studentProfile, error: studentErr } = await supabaseAdmin
    .from('student_profiles')
    .select('id, student_id, college_id, full_name, email, role, is_active, created_at')
    .eq('id', authUserId)
    .maybeSingle();

  if (studentErr && !isMissingSchemaError(studentErr)) {
    const error = new Error('Failed to verify student profile.');
    error.status = 500;
    throw error;
  }

  if (studentProfile) {
    if (!studentProfile.is_active) {
      const error = new Error('Your account has been deactivated.');
      error.status = 403;
      error.reason = 'account_inactive';
      throw error;
    }
    const collegeMeta = await fetchCollegeMeta(studentProfile.college_id);
    if (collegeMeta.collegeStatus === 'suspended') {
      const error = new Error('Your college account is currently suspended.');
      error.status = 403;
      error.reason = 'college_suspended';
      throw error;
    }

    return {
      id: studentProfile.id,
      studentId: studentProfile.student_id,
      fullName: studentProfile.full_name,
      email: studentProfile.email,
      role: 'student',
      isActive: studentProfile.is_active,
      approvalStatus: 'approved',
      ...collegeMeta
    };
  }

  const error = new Error('User profile record not found in system records.');
  error.status = 403;
  error.reason = 'profile_not_found';
  throw error;
}

/**
 * Refresh an expired Supabase session using a valid refresh token.
 */
async function refreshUserSession({ refreshToken }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env.');
    error.status = 503;
    throw error;
  }

  if (!refreshToken || typeof refreshToken !== 'string' || !refreshToken.trim()) {
    const error = new Error('Refresh token is required.');
    error.status = 400;
    throw error;
  }

  const authClient = supabaseClient || supabaseAdmin;
  const { data, error: refreshError } = await authClient.auth.refreshSession({
    refresh_token: refreshToken.trim()
  });

  if (refreshError || !data?.session || !data?.user) {
    const error = new Error('Session expired. Please sign in again.');
    error.status = 401;
    throw error;
  }

  const profile = await resolveUserProfile(data.user.id);

  return {
    session: data.session,
    user: data.user,
    profile
  };
}

/**
 * Revoke the caller's Supabase session server-side.
 */
async function logoutUser({ accessToken }) {
  if (!isConfigured || !supabaseAdmin || !accessToken) return;
  try {
    await supabaseAdmin.auth.admin.signOut(accessToken);
  } catch (err) {
    // Non-fatal: client clears local session state regardless
    console.warn('[Auth] Server-side signOut warning:', err.message);
  }
}

/**
 * Trigger a Supabase password reset email without leaking whether the account exists.
 */
async function requestPasswordReset({ email, redirectTo }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env.');
    error.status = 503;
    throw error;
  }

  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
    const error = new Error('Please enter a valid email address.');
    error.status = 400;
    throw error;
  }

  const authClient = supabaseClient || supabaseAdmin;
  const { error: resetError } = await authClient.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo
  });

  if (resetError) {
    console.warn('[Auth] resetPasswordForEmail warning:', resetError.message);
  }
}

/**
 * Complete password reset using a valid Supabase recovery access token.
 */
async function resetPasswordWithRecoveryToken({ accessToken, password, confirmPassword }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env.');
    error.status = 503;
    throw error;
  }

  if (!accessToken || typeof accessToken !== 'string') {
    const error = new Error('Invalid or expired password reset link.');
    error.status = 401;
    throw error;
  }

  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.isValid) {
    const error = new Error(pwCheck.errors.join(' '));
    error.status = 400;
    throw error;
  }

  if (!confirmPassword || password !== confirmPassword) {
    const error = new Error('Passwords do not match.');
    error.status = 400;
    throw error;
  }

  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(accessToken.trim());
  if (userErr || !userData?.user) {
    const error = new Error('Password reset link is invalid or has expired. Please request a new one.');
    error.status = 401;
    throw error;
  }

  const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(userData.user.id, {
    password
  });

  if (updateErr) {
    const error = new Error('Failed to update password. Please try again.');
    error.status = 500;
    throw error;
  }

  return userData.user;
}

/**
 * Change password for an authenticated user after verifying current password.
 */
async function changePassword({ authUser, currentPassword, newPassword, confirmPassword }) {
  if (!isConfigured || !supabaseAdmin) {
    const error = new Error('Supabase configuration is not completed in .env.');
    error.status = 503;
    throw error;
  }

  if (!currentPassword || typeof currentPassword !== 'string') {
    const error = new Error('Current password is required.');
    error.status = 400;
    throw error;
  }

  const pwCheck = validatePasswordStrength(newPassword);
  if (!pwCheck.isValid) {
    const error = new Error(pwCheck.errors.join(' '));
    error.status = 400;
    throw error;
  }

  if (!confirmPassword || newPassword !== confirmPassword) {
    const error = new Error('New passwords do not match.');
    error.status = 400;
    throw error;
  }

  if (currentPassword === newPassword) {
    const error = new Error('New password must be different from your current password.');
    error.status = 400;
    throw error;
  }

  const authClient = supabaseClient || supabaseAdmin;
  const { error: verifyErr } = await authClient.auth.signInWithPassword({
    email: authUser.email,
    password: currentPassword
  });

  if (verifyErr) {
    const error = new Error('Current password is incorrect.');
    error.status = 401;
    throw error;
  }

  const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(authUser.id, {
    password: newPassword
  });

  if (updateErr) {
    const error = new Error('Failed to update password. Please try again.');
    error.status = 500;
    throw error;
  }
}

module.exports = {
  registerStaff,
  loginUser,
  refreshUserSession,
  logoutUser,
  requestPasswordReset,
  resetPasswordWithRecoveryToken,
  changePassword
};
