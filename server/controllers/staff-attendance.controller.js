/**
 * Staff Attendance Controller (server/controllers/staff-attendance.controller.js)
 * Manages daily student attendance register, batch saving, editing, and stats.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { isValidUuid, isValidDateString, getLocalTodayDate, normalizeTripType } = require('../utils/validation');
const { verifyStaffBusOwnership } = require('../utils/staff-ownership');
const { scopeToCollege, attachCollegeId } = require('../utils/tenant');

function getTodayDateString() {
  return getLocalTodayDate();
}

// ---------------------------------------------------------------------------
// GET /api/staff/attendance/today?busId=&date=
// Returns the attendance register for a specific bus and date
// ---------------------------------------------------------------------------
async function handleGetTodayAttendance(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { busId } = req.query;
    const date = req.query.date || getTodayDateString();
    const tripType = normalizeTripType(req.query.tripType, 'morning');

    if (!busId || !isValidUuid(busId)) {
      return res.status(400).json({ success: false, error: 'A valid Bus ID is required.' });
    }
    if (!isValidDateString(date)) {
      return res.status(400).json({ success: false, error: 'Invalid date format. Use YYYY-MM-DD.' });
    }
    if (!tripType) {
      return res.status(400).json({ success: false, error: 'Invalid tripType. Allowed values: morning, evening.' });
    }

    const duty = await verifyStaffBusOwnership(req.profile.id, busId, date, tripType, req.collegeId);
    if (!duty) {
      return res.status(403).json({
        success: false,
        error: `Access denied. You are not assigned to this bus for the ${tripType} trip on ${date}.`
      });
    }

    // 1. Fetch all active students assigned to this bus
    const { data: students, error: studErr } = await supabaseAdmin
      .from('students')
      .select('id, full_name, roll_number, seat_number, bus_id')
      .eq('bus_id', busId)
      .eq('is_active', true)
      .order('seat_number', { ascending: true, nullsFirst: false });

    if (studErr) {
      const err = new Error('Failed to fetch students: ' + studErr.message);
      err.status = 500;
      throw err;
    }

    // 2. Fetch existing attendance records for this date, bus, and tripType
    const { data: attendanceRows, error: attErr } = await scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select('id, student_id, status, trip_type, updated_at, recorded_by, staff_profiles(full_name)')
        .eq('bus_id', busId)
        .eq('attendance_date', date)
        .eq('trip_type', tripType),
      req.collegeId
    );

    if (attErr) {
      const err = new Error('Failed to fetch attendance records: ' + attErr.message);
      err.status = 500;
      throw err;
    }

    const attMap = {};
    if (attendanceRows) {
      for (const row of attendanceRows) {
        attMap[row.student_id] = row;
      }
    }

    let presentCount = 0;
    let absentCount = 0;
    let unmarkedCount = 0;

    const studentList = (students || []).map(s => {
      const record = attMap[s.id];
      const status = record ? record.status : null; // 'present' | 'absent' | null

      if (status === 'present') presentCount++;
      else if (status === 'absent') absentCount++;
      else unmarkedCount++;

      return {
        studentId: s.id,
        fullName: s.full_name,
        rollNumber: s.roll_number,
        seatNumber: s.seat_number,
        status: status || 'unmarked',
        isMarked: !!record,
        recordId: record ? record.id : null,
        updatedAt: record ? record.updated_at : null
      };
    });

    res.json({
      success: true,
      date,
      tripType,
      busId,
      students: studentList,
      stats: {
        total: studentList.length,
        present: presentCount,
        absent: absentCount,
        unmarked: unmarkedCount,
        isComplete: unmarkedCount === 0 && studentList.length > 0
      }
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// POST /api/staff/attendance
// Upserts attendance records for students on a specific bus and date
// ---------------------------------------------------------------------------
async function handleSaveAttendance(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { busId, assignmentId, records, date, tripType: rawTripType } = req.body;

    if (!busId || !isValidUuid(busId)) {
      return res.status(400).json({ success: false, error: 'A valid Bus ID is required.' });
    }
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ success: false, error: 'Records array is required.' });
    }

    const attendanceDate = date || getTodayDateString();
    if (!isValidDateString(attendanceDate)) {
      return res.status(400).json({ success: false, error: 'Invalid date format. Use YYYY-MM-DD.' });
    }
    const tripType = normalizeTripType(rawTripType, 'morning');
    if (!tripType) {
      return res.status(400).json({ success: false, error: 'Invalid tripType. Allowed values: morning, evening.' });
    }
    const staffId = req.profile.id;

    // Verify staff owns the bus duty on this date & trip
    const duty = await verifyStaffBusOwnership(staffId, busId, attendanceDate, tripType, req.collegeId);
    if (!duty) {
      return res.status(403).json({
        success: false,
        error: `Access denied. You can only record ${tripType} attendance for a bus assigned to you on this date.`
      });
    }
    const verifiedAssignmentId = duty.id;

    // Validate records
    const validRows = [];
    for (const r of records) {
      if (!r.studentId || !isValidUuid(r.studentId)) continue;
      const status = (r.status || '').toLowerCase().trim();
      if (status !== 'present' && status !== 'absent') {
        return res.status(400).json({
          success: false,
          error: `Invalid status "${r.status}" for student ${r.studentId}. Status must be 'present' or 'absent'.`
        });
      }

      validRows.push(attachCollegeId({
        attendance_date: attendanceDate,
        bus_id: busId,
        student_id: r.studentId,
        daily_assignment_id: verifiedAssignmentId,
        trip_type: tripType,
        status,
        recorded_by: staffId,
        updated_at: new Date().toISOString()
      }, req.collegeId));
    }

    if (validRows.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid attendance rows provided.' });
    }

    // Safe trip-aware upsert compatible with partial unique indexes (WHERE trip_type IS NOT NULL):
    // Fetch existing rows for this date + tripType + studentIds, then update existing & insert new.
    const studentIds = validRows.map(r => r.student_id);
    const { data: existingRows } = await scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select('id, student_id')
        .eq('attendance_date', attendanceDate)
        .eq('trip_type', tripType)
        .in('student_id', studentIds),
      req.collegeId
    );

    const existingByStudent = new Map((existingRows || []).map(row => [row.student_id, row.id]));
    const toInsert = [];
    const toUpdate = [];

    for (const row of validRows) {
      const existingId = existingByStudent.get(row.student_id);
      if (existingId) {
        toUpdate.push({ id: existingId, row });
      } else {
        toInsert.push(row);
      }
    }

    if (toInsert.length > 0) {
      const { error: insertErr } = await supabaseAdmin
        .from('daily_attendance')
        .insert(toInsert);
      if (insertErr) {
        if (insertErr.code === '23505') {
          return res.status(409).json({ success: false, error: `Duplicate ${tripType} attendance record detected.` });
        }
        const err = new Error('Failed to save attendance: ' + insertErr.message);
        err.status = 500;
        throw err;
      }
    }

    if (toUpdate.length > 0) {
      await Promise.all(
        toUpdate.map(async ({ id, row }) => {
          const { error: upErr } = await scopeToCollege(
            supabaseAdmin
              .from('daily_attendance')
              .update({
                bus_id: row.bus_id,
                daily_assignment_id: row.daily_assignment_id,
                status: row.status,
                recorded_by: row.recorded_by,
                updated_at: row.updated_at
              })
              .eq('id', id),
            req.collegeId
          );
          if (upErr) {
            const err = new Error('Failed to update attendance: ' + upErr.message);
            err.status = 500;
            throw err;
          }
        })
      );
    }

    let present = 0;
    let absent = 0;
    for (const r of validRows) {
      if (r.status === 'present') present++;
      else if (r.status === 'absent') absent++;
    }

    res.json({
      success: true,
      tripType,
      message: `${tripType.charAt(0).toUpperCase() + tripType.slice(1)} attendance saved for ${validRows.length} students (${present} present, ${absent} absent).`,
      savedCount: validRows.length,
      stats: {
        total: validRows.length,
        present,
        absent
      }
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleGetTodayAttendance,
  handleSaveAttendance
};
