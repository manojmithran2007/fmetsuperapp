/**
 * Validation, sanitization, and date utilities
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TRIP_TYPES = ['morning', 'evening'];

function normalizeTripType(value, fallback = 'morning') {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const clean = String(value).trim().toLowerCase();
  return VALID_TRIP_TYPES.includes(clean) ? clean : null;
}

/**
 * Validate password strength across registration, reset, and change flows.
 */
function validatePasswordStrength(password) {
  const errors = [];
  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
    return { isValid: false, errors };
  }
  if (password.length < 8) {
    errors.push('Password must be at least 8 characters.');
  }
  if (password.length > 128) {
    errors.push('Password must not exceed 128 characters.');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Password must include at least one uppercase letter.');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Password must include at least one lowercase letter.');
  }
  if (!/\d/.test(password)) {
    errors.push('Password must include at least one number.');
  }
  return {
    isValid: errors.length === 0,
    errors
  };
}

function validateRegistrationInput(data) {
  const errors = [];
  const { fullName, email, password, confirmPassword } = data || {};

  // Full Name validation
  if (!fullName || typeof fullName !== 'string' || fullName.trim().length === 0) {
    errors.push('Full Name is required.');
  } else if (fullName.trim().length < 2) {
    errors.push('Full Name must be at least 2 characters.');
  } else if (fullName.trim().length > 100) {
    errors.push('Full Name must not exceed 100 characters.');
  }

  // Email validation
  if (!email || typeof email !== 'string' || email.trim().length === 0) {
    errors.push('Email is required.');
  } else if (!EMAIL_REGEX.test(email.trim())) {
    errors.push('Please enter a valid email address.');
  }

  // Password validation
  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.isValid) {
    errors.push(...pwCheck.errors);
  }

  // Confirm Password validation
  if (!confirmPassword || typeof confirmPassword !== 'string') {
    errors.push('Password confirmation is required.');
  } else if (password !== confirmPassword) {
    errors.push('Passwords do not match.');
  }

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Validate UUID v1-v5 format before querying PostgreSQL.
 */
function isValidUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Validate YYYY-MM-DD calendar date format.
 */
function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_REGEX.test(value.trim())) {
    return false;
  }
  const d = new Date(`${value.trim()}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value.trim();
}

/**
 * Escape user input before interpolating into PostgREST .or() filter expressions.
 * Prevents filter injection via commas, parentheses, quotes, or backslashes.
 */
function escapePostgrestTerm(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/[\\(),."'%*]/g, '');
}

/**
 * RFC 4180 CSV cell escaping with spreadsheet formula-injection protection.
 */
function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Neutralize spreadsheet formula triggers (=, +, -, @, tab, carriage return)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  // Quote cells containing commas, double quotes, or newlines
  if (/[",\r\n]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Return today's date in YYYY-MM-DD using the configured institutional timezone
 * (defaults to Asia/Kolkata so IST midnight–05:30 AM maps to the correct local day).
 */
function getLocalTodayDate(timeZone = process.env.APP_TIMEZONE || 'Asia/Kolkata') {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    const parts = formatter.formatToParts(new Date());
    const year = parts.find(p => p.type === 'year')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch (err) {
    // Fallback to UTC if an invalid timezone string is configured
  }
  return new Date().toISOString().split('T')[0];
}

module.exports = {
  EMAIL_REGEX,
  VALID_TRIP_TYPES,
  normalizeTripType,
  validatePasswordStrength,
  validateRegistrationInput,
  isValidUuid,
  isValidDateString,
  escapePostgrestTerm,
  sanitizeCsvCell,
  getLocalTodayDate
};
