/**
 * Admin Live Daily Monitoring Controller (server/controllers/monitoring.controller.js)
 * Real-time cockpit displaying today's transit operations across all active buses.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { getLocalTodayDate, isValidDateString } = require('../utils/validation');
const { scopeToCollege } = require('../utils/tenant');

function getTodayDateString() {
  return getLocalTodayDate();
}

// ---------------------------------------------------------------------------
// GET /api/admin/monitoring/today?date=
// Returns live status of all fleet buses for the selected date (defaults to today)
// ---------------------------------------------------------------------------
async function handleGetTodayMonitoring(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const today = req.query.date || getTodayDateString();
    if (!isValidDateString(today)) {
      return res.status(400).json({ success: false, error: 'Invalid date format. Use YYYY-MM-DD.' });
    }
    const tripType = req.query.tripType ? String(req.query.tripType).toLowerCase() : 'all';
    if (!['all', 'morning', 'evening', 'legacy'].includes(tripType)) {
      return res.status(400).json({ success: false, error: 'Invalid tripType filter.' });
    }

    // 1. Fetch all active buses (scoped to college)
    const { data: buses, error: busErr } = await scopeToCollege(
      supabaseAdmin
        .from('buses')
        .select('id, bus_number, route_name, seating_capacity, is_active')
        .order('bus_number', { ascending: true }),
      req.collegeId
    );

    if (busErr) {
      const err = new Error('Failed to fetch fleet buses: ' + busErr.message);
      err.status = 500;
      throw err;
    }

    // 2. Fetch daily duty assignments for today (scoped to college & optional tripType)
    let assignQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_bus_assignments')
        .select('id, bus_id, staff_id, trip_type, status, start_time, completed_at, staff_profiles(id, full_name, email)')
        .eq('assignment_date', today),
      req.collegeId
    );
    if (tripType === 'morning' || tripType === 'evening') assignQuery = assignQuery.eq('trip_type', tripType);
    else if (tripType === 'legacy') assignQuery = assignQuery.is('trip_type', null);

    const { data: assignments, error: assignErr } = await assignQuery;

    if (assignErr) {
      const err = new Error('Failed to fetch duty assignments: ' + assignErr.message);
      err.status = 500;
      throw err;
    }

    const assignMap = {};
    if (assignments) {
      for (const a of assignments) {
        assignMap[a.bus_id] = a;
      }
    }

    // 3. Fetch student counts per bus (scoped to college)
    const { data: studentList } = await scopeToCollege(
      supabaseAdmin
        .from('students')
        .select('bus_id')
        .eq('is_active', true)
        .not('bus_id', 'is', null),
      req.collegeId
    );

    const studentCountMap = {};
    if (studentList) {
      for (const s of studentList) {
        studentCountMap[s.bus_id] = (studentCountMap[s.bus_id] || 0) + 1;
      }
    }

    // 4. Fetch today's attendance grouped by bus (scoped to college & optional tripType)
    let attQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select('bus_id, status')
        .eq('attendance_date', today),
      req.collegeId
    );
    if (tripType === 'morning' || tripType === 'evening') attQuery = attQuery.eq('trip_type', tripType);
    else if (tripType === 'legacy') attQuery = attQuery.is('trip_type', null);
    const { data: attList } = await attQuery;

    const attMap = {};
    if (attList) {
      for (const att of attList) {
        if (!attMap[att.bus_id]) {
          attMap[att.bus_id] = { present: 0, absent: 0 };
        }
        if (att.status === 'present') attMap[att.bus_id].present++;
        else if (att.status === 'absent') attMap[att.bus_id].absent++;
      }
    }

    // 5. Fetch today's standing students grouped by bus (scoped to college & optional tripType)
    let standQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_standing_log')
        .select('bus_id')
        .eq('log_date', today),
      req.collegeId
    );
    if (tripType === 'morning' || tripType === 'evening') standQuery = standQuery.eq('trip_type', tripType);
    else if (tripType === 'legacy') standQuery = standQuery.is('trip_type', null);
    const { data: standingList } = await standQuery;

    const standingCountMap = {};
    if (standingList) {
      for (const st of standingList) {
        standingCountMap[st.bus_id] = (standingCountMap[st.bus_id] || 0) + 1;
      }
    }

    // 6. Build combined roster and overall summary
    let totalFleetCapacity = 0;
    let totalAssignedStudents = 0;
    let totalPresent = 0;
    let totalAbsent = 0;
    let totalStanding = 0;
    let inServiceCount = 0;
    let completedCount = 0;
    let availableCount = 0;

    const monitoredBuses = (buses || []).map(b => {
      const assignment = assignMap[b.id];
      const assignedCount = studentCountMap[b.id] || 0;
      const attCounts = attMap[b.id] || { present: 0, absent: 0 };
      const standingCount = standingCountMap[b.id] || 0;
      const totalTravelling = attCounts.present + standingCount;

      let status = 'available';
      if (assignment) {
        status = assignment.status; // 'in_service' or 'completed'
      }

      totalFleetCapacity += b.seating_capacity;
      totalAssignedStudents += assignedCount;
      totalPresent += attCounts.present;
      totalAbsent += attCounts.absent;
      totalStanding += standingCount;

      if (status === 'in_service') inServiceCount++;
      else if (status === 'completed') completedCount++;
      else availableCount++;

      return {
        busId: b.id,
        busNumber: b.bus_number,
        routeName: b.route_name,
        seatingCapacity: b.seating_capacity,
        assignedStudents: assignedCount,
        availableSeats: Math.max(0, b.seating_capacity - assignedCount),
        status, // 'available' | 'in_service' | 'completed'
        staffIncharge: assignment?.staff_profiles?.full_name || null,
        staffEmail: assignment?.staff_profiles?.email || null,
        startTime: assignment?.start_time || null,
        completedAt: assignment?.completed_at || null,
        stats: {
          present: attCounts.present,
          absent: attCounts.absent,
          standing: standingCount,
          totalTravelling,
          capacityUtilization: b.seating_capacity > 0 ? Math.round((assignedCount / b.seating_capacity) * 100) : 0
        }
      };
    });

    res.json({
      success: true,
      date: today,
      tripType,
      summary: {
        totalBuses: buses.length,
        availableBuses: availableCount,
        inServiceBuses: inServiceCount,
        completedBuses: completedCount,
        totalFleetCapacity,
        totalAssignedStudents,
        totalPresent,
        totalAbsent,
        totalStanding,
        totalTravellingToday: totalPresent + totalStanding
      },
      buses: monitoredBuses
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleGetTodayMonitoring
};
