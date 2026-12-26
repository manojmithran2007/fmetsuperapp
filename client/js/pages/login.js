/**
 * Login Page Controller (login.html)
 */

document.addEventListener('DOMContentLoaded', async () => {
  // Check if user is already authenticated
  await window.Guards.redirectIfAuthenticated();

  // Setup password toggle
  window.Ui.initPasswordToggle('toggle-password-btn', 'password-input');

  const loginForm = document.getElementById('login-form');
  const submitBtn = document.getElementById('login-submit-btn');
  const alertContainerId = 'login-alert';

  // Check URL query params for reasons (e.g. logged out, session expired, or access denied)
  const urlParams = new URLSearchParams(window.location.search);
  const reason = urlParams.get('reason');

  // Allow only same-origin relative redirects to prevent open-redirect attacks
  function getSafeRedirectTarget(rawRedirect, allowedRole) {
    if (!rawRedirect || typeof rawRedirect !== 'string') return null;
    const trimmed = rawRedirect.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
    try {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.origin !== window.location.origin) return null;
      const safePath = parsed.pathname + parsed.search + parsed.hash;
      if (allowedRole === 'admin') {
        return parsed.pathname.includes('admin') ? safePath : null;
      }
      if (
        parsed.pathname.includes('admin') ||
        parsed.pathname.includes('login') ||
        parsed.pathname.includes('register')
      ) {
        return null;
      }
      return safePath;
    } catch (err) {
      return null;
    }
  }
  if (reason === 'pending') {
    window.Ui.showAlert(alertContainerId, 'Your staff account is waiting for Admin approval.', 'warning');
  } else if (reason === 'rejected') {
    window.Ui.showAlert(alertContainerId, 'Your staff account has not been approved.', 'error');
  } else if (reason === 'admin_required') {
    window.Ui.showAlert(alertContainerId, 'Access denied. Administrator privileges required.', 'error');
  } else if (reason === 'staff_required') {
    window.Ui.showAlert(alertContainerId, 'Access restricted to approved staff members.', 'error');
  } else if (reason === 'session_expired') {
    window.Ui.showAlert(alertContainerId, 'Your session has expired. Please sign in again.', 'warning');
  } else if (reason === 'logged_out') {
    window.Ui.showAlert(alertContainerId, 'You have been signed out successfully.', 'success');
  } else if (reason === 'account_inactive') {
    window.Ui.showAlert(alertContainerId, 'Your account has been deactivated.', 'error');
  }

  // Handle Form Submission
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    window.Ui.hideAlert(alertContainerId);

    const emailInput = document.getElementById('email-input');
    const passwordInput = document.getElementById('password-input');

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email || !password) {
      window.Ui.showAlert(alertContainerId, 'Please enter both your email and password.', 'error');
      return;
    }

    window.Ui.setButtonLoading(submitBtn, true, 'Signing In...');

    try {
      // 1. Authenticate with credentials and fetch verified profile
      const result = await window.Auth.login(email, password);
      const profile = result.profile;

      if (!profile) {
        throw new Error('User profile record could not be retrieved from the server.');
      }

      // 2. Enforce Role & Approval rules strictly
      if (profile.role === 'super_admin') {
        if (!profile.isActive) {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Super Administrator account has been deactivated.', 'error');
          return;
        }
        window.location.href = 'super-admin-dashboard.html';
        return;
      }

      if (profile.role === 'admin' || profile.role === 'college_admin') {
        if (!profile.isActive) {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Administrator account has been deactivated.', 'error');
          return;
        }
        // Admin Access Granted
        const safeRedirect = getSafeRedirectTarget(urlParams.get('redirect'), 'admin');
        window.location.href = safeRedirect || 'admin-dashboard.html';
        return;
      }

      if (profile.role === 'student') {
        if (!profile.isActive) {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Your student account has been deactivated.', 'error');
          return;
        }
        window.location.href = 'student-dashboard.html';
        return;
      }

      if (profile.role === 'staff') {
        if (!profile.isActive) {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Your account has been deactivated.', 'error');
          return;
        }

        if (profile.approvalStatus === 'pending') {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Your staff account is waiting for Admin approval.', 'warning');
          return;
        }

        if (profile.approvalStatus === 'rejected') {
          window.Auth.clearSession();
          window.Ui.showAlert(alertContainerId, 'Your staff account has not been approved.', 'error');
          return;
        }

        if (profile.approvalStatus === 'approved') {
          // Approved Staff Access Granted
          const safeRedirect = getSafeRedirectTarget(urlParams.get('redirect'), 'staff');
          window.location.href = safeRedirect || 'staff-dashboard.html';
          return;
        }
      }

      // Unrecognized role or state
      window.Auth.clearSession();
      window.Ui.showAlert(alertContainerId, 'Access denied. Unrecognized user role.', 'error');
    } catch (err) {
      console.error('Login failed:', err);
      window.Auth.clearSession();
      let msg = err.message || 'Login failed. Please try again.';
      if (msg.includes('Invalid login credentials') || msg.includes('invalid_grant')) {
        msg = 'Invalid email or password. Please try again.';
      }
      const alertType = (err.approvalStatus === 'pending') ? 'warning' : 'error';
      window.Ui.showAlert(alertContainerId, msg, alertType);
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });
});
