/**
 * Ownership verification helper for Staff endpoints.
 * Prevents IDOR by ensuring approved staff can only read/mutate data for a bus
 * assigned to them on the target calendar date, college, and trip session.
 */

const { supabaseAdmin } = require('../config/supabase');
const { scopeToCollege } = require('./tenant');

async function verifyStaffBusOwnership(staffId, busId, date, tripType = null, collegeId = null) {
  let query = scopeToCollege(
    supabaseAdmin
      .from('daily_bus_assignments')
      .select('id, status, staff_id, bus_id, assignment_date, trip_type')
      .eq('staff_id', staffId)
      .eq('bus_id', busId)
      .eq('assignment_date', date),
    collegeId
  );

  if (tripType === 'morning' || tripType === 'evening') {
    query = query.eq('trip_type', tripType);
  }

  const { data: rows, error } = await query.limit(1);

  if (error) {
    const err = new Error('Failed to verify duty assignment.');
    err.status = 500;
    throw err;
  }

  return rows && rows.length > 0 ? rows[0] : null;
}

module.exports = {
  verifyStaffBusOwnership
};
