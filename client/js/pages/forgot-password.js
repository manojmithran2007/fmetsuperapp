/**
 * Forgot Password Page Controller (forgot-password.html)
 */

document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('forgot-form');
  const emailInput = document.getElementById('email-input');
  const submitBtn = document.getElementById('forgot-submit-btn');
  const alertId = 'forgot-alert';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    window.Ui.hideAlert(alertId);

    const email = emailInput.value.trim();
    if (!email) {
      window.Ui.showAlert(alertId, 'Please enter your registered email address.', 'error');
      emailInput.focus();
      return;
    }

    window.Ui.setButtonLoading(submitBtn, true, 'Sending Link...');

    try {
      const res = await window.Api.forgotPassword(email);
      window.Ui.showAlert(
        alertId,
        res.message || 'If an account exists for that email address, a password reset link has been sent.',
        'success'
      );
      form.reset();
    } catch (err) {
      window.Ui.showAlert(alertId, err.message || 'Could not process request. Please try again.', 'error');
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });
});
