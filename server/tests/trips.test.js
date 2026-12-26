/**
 * Phase 3 Morning & Evening Trip Management Tests (node --test)
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { getLocalTodayDate } = require('../utils/validation');

const today = getLocalTodayDate();

const collegeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const collegeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const adminAId = '11111111-1111-4111-8111-111111111111';
const staffA1Id = '22222222-2222-4222-8222-222222222222';
const staffA2Id = '33333333-3333-4333-8333-333333333333';
const staffBId = '44444444-4444-4444-8444-444444444444';
const studentUserAId = '55555555-5555-4555-8555-555555555555';

const busAId = 'a1111111-1111-4111-8111-111111111111';
const busBId = 'b1111111-1111-4111-8111-111111111111';
const studentAId = 'c1111111-1111-4111-8111-111111111111';
const studentBId = 'c2222222-2222-4222-8222-222222222222';

const db = {
  colleges: [
    { id: collegeA, name: 'FME College', slug: 'fme-college', status: 'active' },
    { id: collegeB, name: 'Beta College', slug: 'beta-college', status: 'active' }
  ],
  super_admin_profiles: [],
  admin_profiles: [
    { id: adminAId, full_name: 'FME Admin', email: 'admin@fme.edu', role: 'admin', is_active: true, college_id: collegeA }
  ],
  staff_profiles: [
    { id: staffA1Id, full_name: 'Staff A1', email: 'a1@fme.edu', role: 'staff', approval_status: 'approved', is_active: true, college_id: collegeA },
    { id: staffA2Id, full_name: 'Staff A2', email: 'a2@fme.edu', role: 'staff', approval_status: 'approved', is_active: true, college_id: collegeA },
    { id: staffBId, full_name: 'Staff B', email: 'b@beta.edu', role: 'staff', approval_status: 'approved', is_active: true, college_id: collegeB }
  ],
  student_profiles: [
    { id: studentUserAId, student_id: studentAId, college_id: collegeA, full_name: 'Student A', email: 'stu@fme.edu', role: 'student', is_active: true }
  ],
  buses: [
    { id: busAId, bus_number: 'BUS-01', route_name: 'FME Main', seating_capacity: 40, is_active: true, college_id: collegeA },
    { id: busBId, bus_number: 'BUS-B1', route_name: 'Beta Main', seating_capacity: 40, is_active: true, college_id: collegeB }
  ],
  students: [
    { id: studentAId, full_name: 'Student A', roll_number: 'FME01', bus_id: busAId, seat_number: 1, is_active: true, college_id: collegeA, buses: { id: busAId, bus_number: 'BUS-01', route_name: 'FME Main', seating_capacity: 40 } },
    { id: studentBId, full_name: 'Student B', roll_number: 'BET01', bus_id: busBId, seat_number: 1, is_active: true, college_id: collegeB, buses: { id: busBId, bus_number: 'BUS-B1', route_name: 'Beta Main', seating_capacity: 40 } }
  ],
  daily_bus_assignments: [
    // Legacy historical assignment (trip_type = null)
    { id: 'leg-assign-1', college_id: collegeA, bus_id: busAId, staff_id: staffA1Id, assignment_date: '2026-12-01', trip_type: null, status: 'completed', start_time: '2026-12-01T08:00:00Z', completed_at: '2026-12-01T09:00:00Z', buses: { id: busAId, bus_number: 'BUS-01', route_name: 'FME Main', seating_capacity: 40 }, staff_profiles: { id: staffA1Id, full_name: 'Staff A1', email: 'a1@fme.edu' } }
  ],
  daily_attendance: [
    // Legacy historical attendance (trip_type = null)
    { id: 'leg-att-1', college_id: collegeA, bus_id: busAId, student_id: studentAId, attendance_date: '2026-12-01', trip_type: null, status: 'present', updated_at: '2026-12-01T08:30:00Z', buses: { bus_number: 'BUS-01', route_name: 'FME Main' } },
    // Cross-college student B attendance
    { id: 'att-b-1', college_id: collegeB, bus_id: busBId, student_id: studentBId, attendance_date: today, trip_type: 'morning', status: 'absent', updated_at: new Date().toISOString(), buses: { bus_number: 'BUS-B1', route_name: 'Beta Main' } }
  ],
  daily_standing_log: [],
  audit_logs: []
};

const tokens = {
  'tok-admin-a': { id: adminAId, email: 'admin@fme.edu' },
  'tok-staff-a1': { id: staffA1Id, email: 'a1@fme.edu' },
  'tok-staff-a2': { id: staffA2Id, email: 'a2@fme.edu' },
  'tok-staff-b': { id: staffBId, email: 'b@beta.edu' },
  'tok-student-a': { id: studentUserAId, email: 'stu@fme.edu' }
};

function makeQuery(table) {
  const filters = [];
  let pendingInsert = null;
  let pendingUpdate = null;

  const applyFilters = (rows) =>
    rows.filter(r =>
      filters.every(f => {
        if (f.op === 'eq') return r[f.col] === f.val;
        if (f.op === 'is_null') return r[f.col] === null || r[f.col] === undefined;
        if (f.op === 'not_null') return r[f.col] !== null && r[f.col] !== undefined;
        if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(r[f.col]);
        if (f.op === 'gte') return String(r[f.col]) >= String(f.val);
        if (f.op === 'lte') return String(r[f.col]) <= String(f.val);
        if (f.op === 'ilike') return String(r[f.col] || '').toLowerCase().includes(String(f.val).replace(/%/g, '').toLowerCase());
        if (f.op === 'or') return f.val(r);
        return true;
      })
    );

  const builder = {
    select() { return builder; },
    order() { return builder; },
    limit() { return builder; },
    eq(col, val) { filters.push({ op: 'eq', col, val }); return builder; },
    is(col, val) { if (val === null) filters.push({ op: 'is_null', col }); return builder; },
    not(col, op, val) { if (op === 'is' && val === null) filters.push({ op: 'not_null', col }); return builder; },
    in(col, val) { filters.push({ op: 'in', col, val }); return builder; },
    gte(col, val) { filters.push({ op: 'gte', col, val }); return builder; },
    lte(col, val) { filters.push({ op: 'lte', col, val }); return builder; },
    ilike(col, val) { filters.push({ op: 'ilike', col, val }); return builder; },
    or(expr) {
      filters.push({
        op: 'or',
        val: (r) => expr.split(',').some(part => {
          const [col, op, raw] = part.split('.');
          if (op === 'eq') return r[col] === raw;
          if (op === 'ilike') return String(r[col] || '').toLowerCase().includes(String(raw || '').replace(/%/g, '').toLowerCase());
          return false;
        })
      });
      return builder;
    },
    insert(payload) {
      const rows = (db[table] = db[table] || []);
      const items = Array.isArray(payload) ? payload : [payload];
      for (const item of items) {
        if (table === 'daily_bus_assignments') {
          const dup = rows.find(r => r.college_id === item.college_id && r.bus_id === item.bus_id && r.assignment_date === item.assignment_date && r.trip_type === item.trip_type);
          if (dup) {
            return {
              select() { return this; },
              single() { return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key uq_bus_assign_college_date_trip' } }); }
            };
          }
        }
        if (table === 'daily_attendance') {
          const dup = rows.find(r => r.college_id === item.college_id && r.attendance_date === item.attendance_date && r.student_id === item.student_id && r.trip_type === item.trip_type);
          if (dup) {
            return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key uq_attendance_college_date_student_trip' } });
          }
        }
        const busObj = db.buses.find(b => b.id === item.bus_id) || null;
        const staffObj = db.staff_profiles.find(s => s.id === item.staff_id) || null;
        const newRow = {
          id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`,
          created_at: new Date().toISOString(),
          buses: busObj,
          staff_profiles: staffObj,
          ...item
        };
        rows.push(newRow);
        pendingInsert = newRow;
      }
      return builder;
    },
    update(patch) { pendingUpdate = patch; return builder; },
    delete() {
      const rows = db[table] || [];
      const toRemove = new Set(applyFilters(rows));
      db[table] = rows.filter(r => !toRemove.has(r));
      return Promise.resolve({ error: null });
    },
    maybeSingle() {
      const rows = db[table] || [];
      const matches = applyFilters(rows);
      return Promise.resolve({ data: matches[0] || null, error: null });
    },
    single() {
      if (pendingInsert) return Promise.resolve({ data: pendingInsert, error: null });
      const rows = db[table] || [];
      const matches = applyFilters(rows);
      if (pendingUpdate && matches[0]) Object.assign(matches[0], pendingUpdate);
      return Promise.resolve({ data: matches[0] || null, error: matches[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = db[table] || [];
      const data = applyFilters(rows);
      if (pendingUpdate) data.forEach(r => Object.assign(r, pendingUpdate));
      return Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject);
    }
  };
  return builder;
}

const mockSupabase = {
  from: makeQuery,
  auth: {
    getUser: async (token) => tokens[token]
      ? { data: { user: tokens[token] }, error: null }
      : { data: { user: null }, error: { message: 'Invalid token' } }
  }
};

const supabaseConfigPath = require.resolve('../config/supabase');
require.cache[supabaseConfigPath] = {
  id: supabaseConfigPath,
  filename: supabaseConfigPath,
  loaded: true,
  exports: { supabaseAdmin: mockSupabase, supabaseClient: mockSupabase, isConfigured: true }
};

const app = require('../server');

let server;
let baseUrl;

before(async () => {
  await new Promise(resolve => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
});

async function api(method, path, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, body: await res.json() };
}

describe('Phase 3 Morning & Evening Trip Management', () => {
  it('Morning and Evening bus claims are independent; duplicate morning claim is blocked', async () => {
    // Staff A1 claims BUS-01 for Morning
    const claimM = await api('POST', '/api/staff/buses/claim', { busId: busAId, tripType: 'morning' }, 'tok-staff-a1');
    assert.equal(claimM.status, 201);
    assert.equal(claimM.body.assignment.tripType, 'morning');

    // Staff A2 cannot claim BUS-01 for Morning again (duplicate claim blocked)
    const dupM = await api('POST', '/api/staff/buses/claim', { busId: busAId, tripType: 'morning' }, 'tok-staff-a2');
    assert.equal(dupM.status, 409);

    // BUS-01 MUST still be available for Evening!
    const availE = await api('GET', '/api/staff/buses/available?tripType=evening', null, 'tok-staff-a2');
    assert.equal(availE.status, 200);
    assert.equal(availE.body.buses[0].canClaim, true);

    // Staff A2 claims BUS-01 for Evening independently
    const claimE = await api('POST', '/api/staff/buses/claim', { busId: busAId, tripType: 'evening' }, 'tok-staff-a2');
    assert.equal(claimE.status, 201);
    assert.equal(claimE.body.assignment.tripType, 'evening');

    // Cross-college claim denied
    const crossClaim = await api('POST', '/api/staff/buses/claim', { busId: busBId, tripType: 'morning' }, 'tok-staff-a1');
    assert.equal(crossClaim.status, 404);
  });

  it('Morning and Evening attendance are saved independently without overwriting each other', async () => {
    // Staff A1 marks Student A Present in Morning
    const saveM = await api('POST', '/api/staff/attendance', {
      busId: busAId,
      tripType: 'morning',
      records: [{ studentId: studentAId, status: 'present' }]
    }, 'tok-staff-a1');
    assert.equal(saveM.status, 200);

    // Staff A2 marks Student A Absent in Evening
    const saveE = await api('POST', '/api/staff/attendance', {
      busId: busAId,
      tripType: 'evening',
      records: [{ studentId: studentAId, status: 'absent' }]
    }, 'tok-staff-a2');
    assert.equal(saveE.status, 200);

    // Staff A1 cannot modify Staff A2's Evening attendance
    const crossTrip = await api('POST', '/api/staff/attendance', {
      busId: busAId,
      tripType: 'evening',
      records: [{ studentId: studentAId, status: 'present' }]
    }, 'tok-staff-a1');
    assert.equal(crossTrip.status, 403);

    // Verify Morning still reads Present and Evening reads Absent
    const readM = await api('GET', `/api/staff/attendance/today?busId=${busAId}&tripType=morning`, null, 'tok-staff-a1');
    assert.equal(readM.body.students[0].status, 'present');

    const readE = await api('GET', `/api/staff/attendance/today?busId=${busAId}&tripType=evening`, null, 'tok-staff-a2');
    assert.equal(readE.body.students[0].status, 'absent');
  });

  it('Morning and Evening standing records are independent and duplicate-protected per trip', async () => {
    const stM = await api('POST', '/api/staff/standing', {
      busId: busAId,
      tripType: 'morning',
      studentName: 'Rider One',
      rollNumber: 'FME90',
      reason: 'temporary'
    }, 'tok-staff-a1');
    assert.equal(stM.status, 201);

    // Duplicate in Morning blocked
    const stDupM = await api('POST', '/api/staff/standing', {
      busId: busAId,
      tripType: 'morning',
      studentName: 'Rider One',
      rollNumber: 'FME90',
      reason: 'temporary'
    }, 'tok-staff-a1');
    assert.equal(stDupM.status, 409);

    // Same student allowed in Evening
    const stE = await api('POST', '/api/staff/standing', {
      busId: busAId,
      tripType: 'evening',
      studentName: 'Rider One',
      rollNumber: 'FME90',
      reason: 'route_change'
    }, 'tok-staff-a2');
    assert.equal(stE.status, 201);
  });

  it('Student views own Morning, Evening, and Legacy attendance; cross-student denied', async () => {
    const all = await api('GET', `/api/student/attendance?studentId=${studentBId}`, null, 'tok-student-a');
    assert.equal(all.status, 200);
    assert.equal(all.body.summary.morning.present, 1);
    assert.equal(all.body.summary.evening.absent, 1);
    assert.equal(all.body.summary.legacy.present, 1);

    const onlyEvening = await api('GET', '/api/student/attendance?tripType=evening', null, 'tok-student-a');
    assert.equal(onlyEvening.status, 200);
    assert.equal(onlyEvening.body.attendance.length, 1);
    assert.equal(onlyEvening.body.attendance[0].status, 'absent');
  });

  it('Admin reports filter by tripType and preserve legacy records', async () => {
    const repM = await api('GET', `/api/admin/reports/daily?from=${today}&to=${today}&tripType=morning`, null, 'tok-admin-a');
    assert.equal(repM.status, 200);
    assert.equal(repM.body.reports.length, 1);
    assert.equal(repM.body.reports[0].tripType, 'morning');
    assert.equal(repM.body.reports[0].present, 1);

    const repLegacy = await api('GET', '/api/admin/reports/daily?from=2026-12-01&to=2026-12-01&tripType=legacy', null, 'tok-admin-a');
    assert.equal(repLegacy.status, 200);
    assert.equal(repLegacy.body.reports.length, 1);
    assert.equal(repLegacy.body.reports[0].tripType, 'legacy');
    assert.equal(repLegacy.body.reports[0].present, 1);
  });
});
