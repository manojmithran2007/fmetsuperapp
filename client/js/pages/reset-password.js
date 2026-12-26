/**
 * Reset Password Page Controller (reset-password.html)
 * Extracts Supabase recovery access_token from URL hash fragment and submits new password.
 */

document.addEventListener('DOMContentLoaded', () => {
  window.Ui.initPasswordToggle('toggle-password-btn', 'password-input');
  window.Ui.initPasswordToggle('toggle-confirm-password-btn', 'confirm-password-input');

  const form = document.getElementById('reset-form');
  const passwordInput = document.getElementById('password-input');
  const confirmInput = document.getElementById('confirm-password-input');
  const submitBtn = document.getElementById('reset-submit-btn');
  const alertId = 'reset-alert';

  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const recoveryToken = hashParams.get('access_token');
  const tokenType = hashParams.get('type');

  // Remove token from URL bar immediately for security
  if (window.location.hash && recoveryToken) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  if (!recoveryToken || (tokenType && tokenType !== 'recovery')) {
    window.Ui.showAlert(
      alertId,
      'This password reset link is invalid or has expired. Please request a new reset link.',
      'error'
    );
    submitBtn.disabled = true;
    return;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    window.Ui.hideAlert(alertId);

    const password = passwordInput.value;
    const confirmPassword = confirmInput.value;

    if (!password || password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
      window.Ui.showAlert(
        alertId,
        'Password must be at least 8 characters and include uppercase, lowercase, and a number.',
        'error'
      );
      passwordInput.focus();
      return;
    }

    if (password !== confirmPassword) {
      window.Ui.showAlert(alertId, 'Passwords do not match.', 'error');
      confirmInput.focus();
      return;
    }

    window.Ui.setButtonLoading(submitBtn, true, 'Updating Password...');

    try {
      const res = await window.Api.resetPassword(recoveryToken, { password, confirmPassword });
      form.style.display = 'none';
      window.Ui.showAlert(
        alertId,
        res.message || 'Your password has been updated. You can now sign in.',
        'success'
      );
    } catch (err) {
      window.Ui.showAlert(alertId, err.message || 'Failed to update password. Please try again.', 'error');
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });
});
