const dotenv = require('dotenv');
const path = require('path');

// Load .env from process.cwd() and fallback to explicit project root path
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function sanitizeSupabaseUrl(url) {
  if (!url) return '';
  return url
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/auth\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

const env = {
  PORT: process.env.PORT || 5000,
  APP_URL: (process.env.APP_URL || '').trim().replace(/\/+$/, ''),
  APP_TIMEZONE: (process.env.APP_TIMEZONE || 'Asia/Kolkata').trim(),
  CORS_ORIGINS: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean),
  SUPABASE_URL: sanitizeSupabaseUrl(process.env.SUPABASE_URL),
  SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY || '').trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  NODE_ENV: (process.env.NODE_ENV || 'development').trim()
};

// Check if configuration is using placeholder values
const isConfigured = Boolean(
  env.SUPABASE_URL &&
  !env.SUPABASE_URL.includes('your-project-id') &&
  env.SUPABASE_ANON_KEY &&
  !env.SUPABASE_ANON_KEY.includes('your-supabase-public-anon-key') &&
  env.SUPABASE_SERVICE_ROLE_KEY &&
  !env.SUPABASE_SERVICE_ROLE_KEY.includes('your-supabase-service-role-key')
);

module.exports = {
  ...env,
  isConfigured
};
