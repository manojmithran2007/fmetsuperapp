/**
 * Tenant scoping helpers for multi-college SaaS isolation.
 * Safe and backward-compatible when college_id is null (pre-backfill).
 */

function scopeToCollege(query, collegeId) {
  if (collegeId) {
    return query.eq('college_id', collegeId);
  }
  return query;
}

function attachCollegeId(payload, collegeId) {
  if (!collegeId) return payload;
  if (Array.isArray(payload)) {
    return payload.map(row => ({ ...row, college_id: collegeId }));
  }
  return { ...payload, college_id: collegeId };
}

function isMissingSchemaError(err) {
  if (!err || typeof err.code !== 'string') return false;
  return err.code === '42P01' || err.code === '42703' || err.code === 'PGRST204' || err.code === 'PGRST205';
}

function sanitizeSlug(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

module.exports = {
  scopeToCollege,
  attachCollegeId,
  isMissingSchemaError,
  sanitizeSlug
};
