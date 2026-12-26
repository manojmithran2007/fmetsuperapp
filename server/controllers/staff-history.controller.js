/**
 * Staff History & Reporting Controller (server/controllers/staff-history.controller.js)
 * Generates Today's Operational Duty Report and Historical Transit Logs.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { isValidUuid, isValidDateString, getLocalTodayDate, normalizeTripType } = require('../utils/validation');
const { verifyStaffBusOwnership } = require('../utils/staff-ownership');
const { scopeToCollege } = require('../utils/tenant');

function getTodayDateString() {
  return getLocalTodayDate();
}

// ---------------------------------------------------------------------------
// GET /api/staff/report/today?busId=&date=
// Returns full operational report for a bus on a specific date
// ---------------------------------------------------------------------------
async function handleGetTodayReport(req, res, next) {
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

    const ownedDuty = await verifyStaffBusOwnership(req.profile.id, busId, date, tripType, req.collegeId);
    if (!ownedDuty) {
      return res.status(403).json({
        success: false,
        error: `Access denied. You can only view reports for a bus assigned to you for the ${tripType} trip on this date.`
      });
    }

    // 1. Fetch bus details (scoped to college)
    const { data: bus, error: busErr } = await scopeToCollege(
      supabaseAdmin
        .from('buses')
        .select('id, bus_number, route_name, seating_capacity')
        .eq('id', busId),
      req.collegeId
    ).maybeSingle();

    if (busErr || !bus) {
      return res.status(404).json({ success: false, error: 'Bus not found.' });
    }

    // 2. Fetch assignment for date & tripType
    const { data: assignmentRows } = await scopeToCollege(
      supabaseAdmin
        .from('daily_bus_assignments')
        .select('id, assignment_date, trip_type, start_time, completed_at, status, staff_profiles(full_name, email)')
        .eq('bus_id', busId)
        .eq('assignment_date', date)
        .eq('trip_type', tripType)
        .order('created_at', { ascending: false })
        .limit(1),
      req.collegeId
    );

    const assignment = assignmentRows && assignmentRows.length > 0 ? assignmentRows[0] : null;

    // 3. Fetch assigned students
    const { data: assignedStudents } = await scopeToCollege(
      supabaseAdmin
        .from('students')
        .select('id, full_name, roll_number, seat_number')
        .eq('bus_id', busId)
        .eq('is_active', true)
        .order('seat_number', { ascending: true, nullsFirst: false }),
      req.collegeId
    );

    // 4. Fetch attendance records for tripType
    const { data: attendanceRows } = await scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select('student_id, status, updated_at')
        .eq('bus_id', busId)
        .eq('attendance_date', date)
        .eq('trip_type', tripType),
      req.collegeId
    );

    const attMap = {};
    if (attendanceRows) {
      for (const row of attendanceRows) {
        attMap[row.student_id] = row.status;
      }
    }

    let presentCount = 0;
    let absentCount = 0;
    let unmarkedCount = 0;

    const studentRoster = (assignedStudents || []).map(s => {
      const status = attMap[s.id] || 'unmarked';
      if (status === 'present') presentCount++;
      else if (status === 'absent') absentCount++;
      else unmarkedCount++;

      return {
        id: s.id,
        fullName: s.full_name,
        rollNumber: s.roll_number,
        seatNumber: s.seat_number,
        attendanceStatus: status
      };
    });

    // 5. Fetch standing students for tripType
    const { data: standingRows } = await scopeToCollege(
      supabaseAdmin
        .from('daily_standing_log')
        .select(`
          id,
          student_name,
          student_roll,
          standing_reason,
          created_at,
          students (
            full_name,
            roll_number
          )
        `)
        .eq('bus_id', busId)
        .eq('log_date', date)
        .eq('trip_type', tripType),
      req.collegeId
    );

    const standingList = (standingRows || []).map(st => ({
      id: st.id,
      fullName: st.student_name || st.students?.full_name || 'Unknown',
      rollNumber: st.student_roll || st.students?.roll_number || 'N/A',
      reason: st.standing_reason,
      createdAt: st.created_at
    }));

    const standingCount = standingList.length;
    const totalTravelling = presentCount + standingCount;

    res.json({
      success: true,
      report: {
        date,
        tripType,
        bus: {
          id: bus.id,
          busNumber: bus.bus_number,
          routeName: bus.route_name,
          seatingCapacity: bus.seating_capacity
        },
        duty: {
          id: assignment?.id || null,
          staffName: assignment?.staff_profiles?.full_name || req.profile.fullName,
          staffEmail: assignment?.staff_profiles?.email || req.profile.email,
          startTime: assignment?.start_time || null,
          completedAt: assignment?.completed_at || null,
          status: assignment?.status || 'available'
        },
        stats: {
          seatingCapacity: bus.seating_capacity,
          assignedStudents: studentRoster.length,
          present: presentCount,
          absent: absentCount,
          unmarked: unmarkedCount,
          standing: standingCount,
          totalTravellingToday: totalTravelling,
          capacityUtilization: Math.round((totalTravelling / bus.seating_capacity) * 100)
        },
        attendanceRoster: studentRoster,
        standingRoster: standingList
      }
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /api/staff/history
// Returns chronological list of all previous duties handled by the staff
// ---------------------------------------------------------------------------
async function handleGetStaffHistory(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const staffId = req.profile.id;
    const { tripType } = req.query;

    // Fetch duties handled by this staff (scoped to college)
    let dutyQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_bus_assignments')
        .select(`
          id,
          assignment_date,
          trip_type,
          start_time,
          completed_at,
          status,
          bus_id,
          buses (
            id,
            bus_number,
            route_name,
            seating_capacity
          )
        `)
        .eq('staff_id', staffId)
        .order('assignment_date', { ascending: false })
        .order('start_time', { ascending: false }),
      req.collegeId
    );

    if (tripType === 'morning' || tripType === 'evening') {
      dutyQuery = dutyQuery.eq('trip_type', tripType);
    } else if (tripType === 'legacy') {
      dutyQuery = dutyQuery.is('trip_type', null);
    }

    const { data: duties, error: dutyErr } = await dutyQuery;

    if (dutyErr) {
      const err = new Error('Failed to fetch duty history: ' + dutyErr.message);
      err.status = 500;
      throw err;
    }

    if (!duties || duties.length === 0) {
      return res.json({ success: true, history: [] });
    }

    // Batch-fetch attendance & standing logs across all duty dates in 2 queries (eliminates N+1)
    const busIds = [...new Set(duties.map(d => d.bus_id).filter(Boolean))];
    const dates = duties.map(d => d.assignment_date).filter(Boolean).sort();
    const minDate = dates[0];
    const maxDate = dates[dates.length - 1];

    const attCountMap = {};
    const standingCountMap = {};

    if (busIds.length > 0 && minDate && maxDate) {
      const [attRes, standingRes] = await Promise.all([
        scopeToCollege(
          supabaseAdmin
            .from('daily_attendance')
            .select('bus_id, attendance_date, trip_type, status')
            .in('bus_id', busIds)
            .gte('attendance_date', minDate)
            .lte('attendance_date', maxDate),
          req.collegeId
        ),
        scopeToCollege(
          supabaseAdmin
            .from('daily_standing_log')
            .select('bus_id, log_date, trip_type')
            .in('bus_id', busIds)
            .gte('log_date', minDate)
            .lte('log_date', maxDate),
          req.collegeId
        )
      ]);

      for (const a of attRes.data || []) {
        const key = `${a.bus_id}|${a.attendance_date}|${a.trip_type || 'legacy'}`;
        if (!attCountMap[key]) attCountMap[key] = { present: 0, absent: 0 };
        if (a.status === 'present') attCountMap[key].present++;
        else if (a.status === 'absent') attCountMap[key].absent++;
      }

      for (const st of standingRes.data || []) {
        const key = `${st.bus_id}|${st.log_date}|${st.trip_type || 'legacy'}`;
        standingCountMap[key] = (standingCountMap[key] || 0) + 1;
      }
    }

    const enhancedHistory = duties.map(d => {
      const tripKey = d.trip_type || 'legacy';
      const key = `${d.bus_id}|${d.assignment_date}|${tripKey}`;
      const att = attCountMap[key] || { present: 0, absent: 0 };
      const standingCount = standingCountMap[key] || 0;
      const totalTravelling = att.present + standingCount;

      return {
        id: d.id,
        date: d.assignment_date,
        tripType: tripKey,
        startTime: d.start_time,
        completedAt: d.completed_at,
        status: d.status,
        busNumber: d.buses?.bus_number || 'N/A',
        routeName: d.buses?.route_name || 'N/A',
        seatingCapacity: d.buses?.seating_capacity || 0,
        stats: {
          present: att.present,
          absent: att.absent,
          totalMarked: att.present + att.absent,
          standing: standingCount,
          totalTravelling
        }
      };
    });

    res.json({
      success: true,
      history: enhancedHistory
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// GET /api/staff/history/:assignmentId
// Returns full attendance & standing details for a past duty
// ---------------------------------------------------------------------------
async function handleGetHistoricalDetail(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { assignmentId } = req.params;
    if (!assignmentId || !isValidUuid(assignmentId)) {
      return res.status(400).json({ success: false, error: 'A valid duty assignment ID is required.' });
    }

    const { data: duty, error: dutyErr } = await scopeToCollege(
      supabaseAdmin
        .from('daily_bus_assignments')
        .select(`
          id,
          assignment_date,
          trip_type,
          start_time,
          completed_at,
          status,
          bus_id,
          staff_id,
          buses (
            id,
            bus_number,
            route_name,
            seating_capacity
          ),
          staff_profiles (
            full_name,
            email
          )
        `)
        .eq('id', assignmentId)
        .eq('staff_id', req.profile.id),
      req.collegeId
    ).maybeSingle();

    if (dutyErr || !duty) {
      return res.status(404).json({ success: false, error: 'Duty record not found.' });
    }

    const busId = duty.bus_id;
    const dutyDate = duty.assignment_date;

    // Fetch attendance records for this duty's tripType (or legacy NULL)
    let attHistQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_attendance')
        .select(`
          id,
          status,
          updated_at,
          students (
            full_name,
            roll_number,
            seat_number
          )
        `)
        .eq('bus_id', busId)
        .eq('attendance_date', dutyDate)
        .order('students(seat_number)', { ascending: true, nullsFirst: false }),
      req.collegeId
    );
    attHistQuery = duty.trip_type ? attHistQuery.eq('trip_type', duty.trip_type) : attHistQuery.is('trip_type', null);
    const { data: attendanceList } = await attHistQuery;

    // Fetch standing students for this duty's tripType (or legacy NULL)
    let standHistQuery = scopeToCollege(
      supabaseAdmin
        .from('daily_standing_log')
        .select(`
          id,
          student_name,
          student_roll,
          standing_reason,
          created_at,
          students (
            full_name,
            roll_number
          )
        `)
        .eq('bus_id', busId)
        .eq('log_date', dutyDate),
      req.collegeId
    );
    standHistQuery = duty.trip_type ? standHistQuery.eq('trip_type', duty.trip_type) : standHistQuery.is('trip_type', null);
    const { data: standingList } = await standHistQuery;

    let present = 0;
    let absent = 0;
    const attendanceRecords = (attendanceList || []).map(a => {
      if (a.status === 'present') present++;
      else if (a.status === 'absent') absent++;

      return {
        id: a.id,
        studentName: a.students?.full_name || 'Unknown',
        rollNumber: a.students?.roll_number || 'N/A',
        seatNumber: a.students?.seat_number || 'N/A',
        status: a.status
      };
    });

    const standingRecords = (standingList || []).map(st => ({
      id: st.id,
      studentName: st.student_name || st.students?.full_name || 'Unknown',
      rollNumber: st.student_roll || st.students?.roll_number || 'N/A',
      reason: st.standing_reason
    }));

    res.json({
      success: true,
      dutyDetail: {
        id: duty.id,
        date: duty.assignment_date,
        tripType: duty.trip_type || 'legacy',
        startTime: duty.start_time,
        completedAt: duty.completed_at,
        status: duty.status,
        bus: duty.buses,
        staff: duty.staff_profiles,
        summary: {
          present,
          absent,
          totalMarked: present + absent,
          standing: standingRecords.length,
          totalTravelling: present + standingRecords.length
        },
        attendance: attendanceRecords,
        standing: standingRecords
      }
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleGetTodayReport,
  handleGetStaffHistory,
  handleGetHistoricalDetail
};
