/**
 * Student Portal Controller (server/controllers/student-portal.controller.js)
 * Read-only self-service endpoints for authenticated students.
 * Identity is bound strictly to req.profile.studentId and req.collegeId;
 * client-supplied studentId or collegeId parameters are never used.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { isValidDateString } = require('../utils/validation');
const { scopeToCollege } = require('../utils/tenant');

// ---------------------------------------------------------------------------
// GET /api/student/me
// Returns the authenticated student's own profile & assigned bus/seat details.
// ---------------------------------------------------------------------------
async function handleGetStudentMe(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const baseProfile = {
      id: req.profile.id,
      fullName: req.profile.fullName,
      email: req.profile.email,
      collegeId: req.collegeId || null,
      collegeName: req.profile.collegeName || null
    };

    if (!req.profile.studentId) {
      return res.status(200).json({
        success: true,
        linked: false,
        profile: baseProfile,
        student: null,
        message: 'Your account is not yet linked to a campus bus roster record.'
      });
    }

    const { data: student, error } = await scopeToCollege(
      supabaseAdmin
        .from('students')
        .select('id, full_name, roll_number, bus_id, seat_number, is_active, buses(id, bus_number, route_name, seating_capacity)')
        .eq('id', req.profile.studentId),
      req.collegeId
    ).maybeSingle();

    if (error) {
      const err = new Error('Failed to load student record.');
      err.status = 500;
      throw err;
    }

    if (!student) {
      return res.status(200).json({
        success: true,
        linked: false,
        profile: baseProfile,
        student: null,
        message: 'Assigned student roster record could not be found in your college.'
      });
    }

    return res.status(200).json({
      success: true,
      linked: true,
      profile: baseProfile,
      student: {
        id: student.id,
        fullName: student.full_name,
        rollNumber: student.roll_number,
        seatNumber: student.seat_number,
        isActive: student.is_active,
        bus: student.buses ? {
          id: student.buses.id,
          busNumber: student.buses.bus_number,
          routeName: student.buses.route_name,
          seatingCapacity: student.buses.seating_capacity
        } : null
      }
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /api/student/attendance?from=&to=
// Returns only the authenticated student's own attendance history.
// ---------------------------------------------------------------------------
async function handleGetStudentAttendance(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    if (!req.profile.studentId) {
      return res.status(200).json({
        success: true,
        linked: false,
        attendance: [],
        summary: { total: 0, present: 0, absent: 0 }
      });
    }

    const { from, to, tripType } = req.query;
    if (from && !isValidDateString(from)) {
      return res.status(400).json({ success: false, error: 'Invalid "from" date format. Use YYYY-MM-DD.' });
    }
    if (to && !isValidDateString(to)) {
      return res.status(400).json({ success: false, error: 'Invalid "to" date format. Use YYYY-MM-DD.' });
    }
    if (tripType && !['all', 'morning', 'evening', 'legacy'].includes(String(tripType).toLowerCase())) {
      return res.status(400).json({ success: false, error: 'Invalid tripType filter.' });
    }

    let query = scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select('id, attendance_date, trip_type, status, updated_at, buses(bus_number, route_name)')
        .eq('student_id', req.profile.studentId)
        .order('attendance_date', { ascending: false })
        .limit(90),
      req.collegeId
    );

    if (from) query = query.gte('attendance_date', from);
    if (to) query = query.lte('attendance_date', to);

    const { data: rows, error } = await query;
    if (error) {
      const err = new Error('Failed to load attendance history.');
      err.status = 500;
      throw err;
    }

    const allRecords = (rows || []).map(r => ({
      id: r.id,
      date: r.attendance_date,
      tripType: r.trip_type || 'legacy',
      status: r.status,
      busNumber: r.buses?.bus_number || 'N/A',
      routeName: r.buses?.route_name || 'N/A',
      updatedAt: r.updated_at
    }));

    const buildStats = (list) => ({
      total: list.length,
      present: list.filter(r => r.status === 'present').length,
      absent: list.filter(r => r.status === 'absent').length
    });

    const filterTrip = tripType ? String(tripType).toLowerCase() : 'all';
    const filteredRecords = filterTrip === 'all'
      ? allRecords
      : allRecords.filter(r => r.tripType === filterTrip);

    return res.status(200).json({
      success: true,
      linked: true,
      tripType: filterTrip,
      attendance: filteredRecords,
      summary: {
        ...buildStats(filteredRecords),
        morning: buildStats(allRecords.filter(r => r.tripType === 'morning')),
        evening: buildStats(allRecords.filter(r => r.tripType === 'evening')),
        legacy: buildStats(allRecords.filter(r => r.tripType === 'legacy'))
      }
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleGetStudentMe,
  handleGetStudentAttendance
};
