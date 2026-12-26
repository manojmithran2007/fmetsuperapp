/**
 * Controlled Server-Side Super Admin Bootstrap Script
 *
 * Usage (run manually ONLY after database/phase7_multitenant.sql Sections 1-4):
 *   SUPER_ADMIN_NAME="Platform Owner" \
 *   SUPER_ADMIN_EMAIL="owner@yourdomain.edu" \
 *   SUPER_ADMIN_PASSWORD="<strong-unique-password>" \
 *   node server/scripts/bootstrap-super-admin.js --confirm
 *
 * Security guarantees:
 *   - Zero hardcoded credentials; reads strictly from environment variables.
 *   - Requires explicit --confirm flag so it cannot run accidentally.
 *   - Never promotes existing admin or staff users.
 *   - Never prints passwords or secret tokens.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { EMAIL_REGEX, validatePasswordStrength } = require('../utils/validation');

async function main() {
  if (!process.argv.includes('--confirm')) {
    console.error('Refusing to run without explicit --confirm flag.');
    console.error('Set SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD and pass --confirm.');
    process.exit(1);
  }

  if (!isConfigured || !supabaseAdmin) {
    console.error('Supabase credentials are not configured in environment/.env.');
    process.exit(1);
  }

  const fullName = (process.env.SUPER_ADMIN_NAME || '').trim();
  const email = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || '';

  if (fullName.length < 2) {
    console.error('SUPER_ADMIN_NAME must be at least 2 characters.');
    process.exit(1);
  }
  if (!EMAIL_REGEX.test(email)) {
    console.error('SUPER_ADMIN_EMAIL must be a valid email address.');
    process.exit(1);
  }
  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.isValid) {
    console.error('SUPER_ADMIN_PASSWORD does not meet policy:', pwCheck.errors.join(' '));
    process.exit(1);
  }

  // Ensure email is not already bound to any existing profile (no auto-promotion)
  const [saCheck, adminCheck, staffCheck] = await Promise.all([
    supabaseAdmin.from('super_admin_profiles').select('id').eq('email', email).maybeSingle(),
    supabaseAdmin.from('admin_profiles').select('id').eq('email', email).maybeSingle(),
    supabaseAdmin.from('staff_profiles').select('id').eq('email', email).maybeSingle()
  ]);

  if (saCheck.error) {
    console.error('super_admin_profiles query failed. Ensure database/phase7_multitenant.sql Sections 1-4 have been executed.');
    process.exit(1);
  }
  if (saCheck.data) {
    console.error('A Super Admin profile with this email already exists.');
    process.exit(1);
  }
  if (adminCheck.data || staffCheck.data) {
    console.error('Refusing to auto-promote an existing Admin or Staff email. Use a dedicated Super Admin email.');
    process.exit(1);
  }

  // Create dedicated Supabase Auth user
  const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, role: 'super_admin' }
  });

  if (authErr || !authData?.user) {
    console.error('Failed to create Supabase Auth user:', authErr?.message || 'Unknown error');
    process.exit(1);
  }

  const userId = authData.user.id;

  // Insert corresponding super_admin_profiles row
  const { error: profErr } = await supabaseAdmin
    .from('super_admin_profiles')
    .insert([{
      id: userId,
      full_name: fullName,
      email,
      role: 'super_admin',
      is_active: true
    }]);

  if (profErr) {
    await supabaseAdmin.auth.admin.deleteUser(userId).catch(() => {});
    console.error('Failed to insert super_admin_profiles row (Auth user rolled back):', profErr.message);
    process.exit(1);
  }

  console.log(`Super Admin created successfully. User ID: ${userId} | Email: ${email}`);
  console.log('Remove SUPER_ADMIN_PASSWORD from your shell history/environment immediately.');
}

main().catch(err => {
  console.error('Bootstrap failed:', err.message);
  process.exit(1);
});
