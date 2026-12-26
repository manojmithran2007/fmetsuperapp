/**
 * COLLEGE BUS MANAGEMENT PLATFORM - ROUTE GUARDS
 * Enforces client-side navigation protection backed by server verification
 */

const Guards = {
  /**
   * Protect Super Admin Dashboard:
   * Requires authenticated session, role = 'super_admin', isActive = true
   */
  async protectSuperAdminPage() {
    const profile = await window.Auth.getVerifiedProfile();

    if (!profile) {
      window.Auth.clearSession();
      window.location.href = 'login.html?reason=session_expired&redirect=' + encodeURIComponent(window.location.pathname);
      return null;
    }

    if (profile.role !== 'super_admin') {
      window.location.href = 'unauthorized.html?reason=admin_required';
      return null;
    }

    if (!profile.isActive) {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=account_inactive';
      return null;
    }

    return profile;
  },

  /**
   * Protect Student Dashboard:
   * Requires authenticated session, role = 'student', isActive = true
   */
  async protectStudentPage() {
    const profile = await window.Auth.getVerifiedProfile();

    if (!profile) {
      window.Auth.clearSession();
      window.location.href = 'login.html?reason=session_expired&redirect=' + encodeURIComponent(window.location.pathname);
      return null;
    }

    if (profile.role !== 'student') {
      window.location.href = 'unauthorized.html?reason=staff_required';
      return null;
    }

    if (!profile.isActive) {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=account_inactive';
      return null;
    }

    return profile;
  },

  /**
   * Protect Admin Dashboard:
   * Requires authenticated session, role = 'admin', isActive = true
   */
  async protectAdminPage() {
    const profile = await window.Auth.getVerifiedProfile();

    if (!profile) {
      window.Auth.clearSession();
      window.location.href = 'login.html?reason=session_expired&redirect=' + encodeURIComponent(window.location.pathname);
      return null;
    }

    if (profile.role !== 'admin' && profile.role !== 'college_admin') {
      window.location.href = 'unauthorized.html?reason=admin_required';
      return null;
    }

    if (!profile.isActive) {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=account_inactive';
      return null;
    }

    return profile;
  },

  /**
   * Protect Staff Dashboard:
   * Requires authenticated session, role = 'staff', approval_status = 'approved', isActive = true
   */
  async protectStaffPage() {
    const profile = await window.Auth.getVerifiedProfile();

    if (!profile) {
      window.Auth.clearSession();
      window.location.href = 'login.html?reason=session_expired&redirect=' + encodeURIComponent(window.location.pathname);
      return null;
    }

    if (profile.role !== 'staff') {
      // If admin visits staff dashboard, let them through to admin dashboard
      if (profile.role === 'admin') {
        window.location.href = 'admin-dashboard.html';
        return null;
      }
      window.location.href = 'unauthorized.html?reason=staff_required';
      return null;
    }

    if (!profile.isActive) {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=account_inactive';
      return null;
    }

    if (profile.approvalStatus === 'pending') {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=pending';
      return null;
    }

    if (profile.approvalStatus === 'rejected') {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=rejected';
      return null;
    }

    if (profile.approvalStatus !== 'approved') {
      window.Auth.clearSession();
      window.location.href = 'unauthorized.html?reason=unapproved';
      return null;
    }

    return profile;
  },

  /**
   * Used on Login and Register pages:
   * If user already has an active session, forward them to their designated dashboard
   * unless they arrived with a specific reason parameter (e.g. logged_out or session_expired)
   */
  async redirectIfAuthenticated() {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('reason')) return;

    const profile = await window.Auth.getVerifiedProfile();
    if (!profile) return;

    if (profile.role === 'super_admin' && profile.isActive) {
      window.location.href = 'super-admin-dashboard.html';
    } else if ((profile.role === 'admin' || profile.role === 'college_admin') && profile.isActive) {
      window.location.href = 'admin-dashboard.html';
    } else if (profile.role === 'staff' && profile.approvalStatus === 'approved' && profile.isActive) {
      window.location.href = 'staff-dashboard.html';
    } else if (profile.role === 'student' && profile.isActive) {
      window.location.href = 'student-dashboard.html';
    }
  }
};

window.Guards = Guards;
