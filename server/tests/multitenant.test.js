/**
 * Phase 2 Multi-College SaaS Isolation Tests (node --test)
 * Verifies Super Admin controls, strict cross-tenant isolation, and suspended-college blocking.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const collegeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const collegeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const collegeSuspended = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const superAdminId = '99999999-9999-4999-8999-999999999999';
const adminAId = '11111111-1111-4111-8111-111111111111';
const adminBId = '22222222-2222-4222-8222-222222222222';
const adminSuspId = '33333333-3333-4333-8333-333333333333';
const staffAId = '44444444-4444-4444-8444-444444444444';
const studentUserAId = '55555555-5555-4555-8555-555555555555';
const studentUserUnlinkedId = '66666666-6666-4666-8666-666666666666';
const busAId = 'a1111111-1111-4111-8111-111111111111';
const busBId = 'b1111111-1111-4111-8111-111111111111';
const studentAId = 'c1111111-1111-4111-8111-111111111111';
const studentBId = 'c2222222-2222-4222-8222-222222222222';

const db = {
  colleges: [
    { id: collegeA, name: 'Alpha College', slug: 'alpha-college', status: 'active', timezone: 'Asia/Kolkata', settings: {} },
    { id: collegeB, name: 'Beta Institute', slug: 'beta-institute', status: 'active', timezone: 'Asia/Kolkata', settings: {} },
    { id: collegeSuspended, name: 'Suspended College', slug: 'suspended-college', status: 'suspended', timezone: 'Asia/Kolkata', settings: {} }
  ],
  super_admin_profiles: [
    { id: superAdminId, full_name: 'Platform Super Admin', email: 'super@platform.edu', role: 'super_admin', is_active: true }
  ],
  admin_profiles: [
    { id: adminAId, full_name: 'Alpha Admin', email: 'admin@alpha.edu', role: 'admin', is_active: true, college_id: collegeA },
    { id: adminBId, full_name: 'Beta Admin', email: 'admin@beta.edu', role: 'admin', is_active: true, college_id: collegeB },
    { id: adminSuspId, full_name: 'Suspended Admin', email: 'admin@susp.edu', role: 'admin', is_active: true, college_id: collegeSuspended }
  ],
  staff_profiles: [
    { id: staffAId, full_name: 'Alpha Staff', email: 'staff@alpha.edu', role: 'staff', approval_status: 'approved', is_active: true, college_id: collegeA }
  ],
  student_profiles: [
    { id: studentUserAId, student_id: studentAId, college_id: collegeA, full_name: 'Alpha Student', email: 'stu@alpha.edu', role: 'student', is_active: true },
    { id: studentUserUnlinkedId, student_id: null, college_id: collegeA, full_name: 'Unlinked Student', email: 'unlinked@alpha.edu', role: 'student', is_active: true }
  ],
  buses: [
    { id: busAId, bus_number: 'BUS-01', route_name: 'Alpha Route', seating_capacity: 40, is_active: true, college_id: collegeA },
    { id: busBId, bus_number: 'BUS-01', route_name: 'Beta Route', seating_capacity: 50, is_active: true, college_id: collegeB }
  ],
  students: [
    { id: studentAId, full_name: 'Alpha Student', roll_number: 'A001', bus_id: busAId, seat_number: 5, is_active: true, college_id: collegeA, buses: { id: busAId, bus_number: 'BUS-01', route_name: 'Alpha Route', seating_capacity: 40 } },
    { id: studentBId, full_name: 'Beta Student', roll_number: 'B101', bus_id: busBId, seat_number: 1, is_active: true, college_id: collegeB, buses: { id: busBId, bus_number: 'BUS-01', route_name: 'Beta Route', seating_capacity: 50 } }
  ],
  daily_bus_assignments: [],
  daily_attendance: [
    { id: 'att-a1', student_id: studentAId, college_id: collegeA, attendance_date: '2026-12-20', status: 'present', updated_at: '2026-12-20T08:00:00Z', buses: { bus_number: 'BUS-01', route_name: 'Alpha Route' } },
    { id: 'att-b1', student_id: studentBId, college_id: collegeB, attendance_date: '2026-12-20', status: 'absent', updated_at: '2026-12-20T08:00:00Z', buses: { bus_number: 'BUS-01', route_name: 'Beta Route' } }
  ],
  daily_standing_log: [],
  audit_logs: []
};

const tokens = {
  'tok-super': { id: superAdminId, email: 'super@platform.edu' },
  'tok-admin-a': { id: adminAId, email: 'admin@alpha.edu' },
  'tok-admin-b': { id: adminBId, email: 'admin@beta.edu' },
  'tok-admin-susp': { id: adminSuspId, email: 'admin@susp.edu' },
  'tok-staff-a': { id: staffAId, email: 'staff@alpha.edu' },
  'tok-student-a': { id: studentUserAId, email: 'stu@alpha.edu' },
  'tok-student-unlinked': { id: studentUserUnlinkedId, email: 'unlinked@alpha.edu' }
};

function makeQuery(table) {
  const filters = [];
  let pendingInsert = null;
  let pendingUpdate = null;

  const applyFilters = (rows) =>
    rows.filter(r =>
      filters.every(f => {
        if (f.op === 'eq') return r[f.col] === f.val;
        if (f.op === 'neq') return r[f.col] !== f.val;
        if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(r[f.col]);
        if (f.op === 'ilike') return String(r[f.col] || '').toLowerCase().includes(String(f.val).replace(/%/g, '').toLowerCase());
        if (f.op === 'or') return f.val(r);
        if (f.op === 'not_null') return r[f.col] !== null && r[f.col] !== undefined;
        return true;
      })
    );

  const builder = {
    select() { return builder; },
    order() { return builder; },
    limit() { return builder; },
    gte() { return builder; },
    lte() { return builder; },
    eq(col, val) { filters.push({ op: 'eq', col, val }); return builder; },
    neq(col, val) { filters.push({ op: 'neq', col, val }); return builder; },
    in(col, val) { filters.push({ op: 'in', col, val }); return builder; },
    ilike(col, val) { filters.push({ op: 'ilike', col, val }); return builder; },
    or(expr) {
      filters.push({
        op: 'or',
        val: (r) => {
          const parts = expr.split(',');
          return parts.some(p => {
            const [col, op, raw] = p.split('.');
            if (op === 'ilike') {
              return String(r[col] || '').toLowerCase().includes(String(raw || '').replace(/%/g, '').toLowerCase());
            }
            return false;
          });
        }
      });
      return builder;
    },
    not(col, op, val) {
      if (op === 'is' && val === null) filters.push({ op: 'not_null', col });
      return builder;
    },
    upsert(payload) {
      const rows = (db[table] = db[table] || []);
      const items = Array.isArray(payload) ? payload : [payload];
      items.forEach((item, i) => {
        rows.push({ id: `up-${rows.length + i + 1}`, ...item });
      });
      return builder;
    },
    delete() {
      const rows = db[table] || [];
      const toKeep = rows.filter(r => !applyFilters([r]).length);
      db[table] = toKeep;
      return Promise.resolve({ error: null });
    },
    insert(payload) {
      pendingInsert = Array.isArray(payload) ? payload : [payload];
      const rows = (db[table] = db[table] || []);
      pendingInsert.forEach((item, i) => {
        rows.push({ id: item.id || `00000000-0000-4000-8000-${String(rows.length + i + 1).padStart(12, '0')}`, ...item });
      });
      return builder;
    },
    update(patch) {
      pendingUpdate = patch;
      return builder;
    },
    maybeSingle() {
      const rows = db[table] || [];
      if (pendingUpdate) {
        const matches = applyFilters(rows);
        if (matches[0]) Object.assign(matches[0], pendingUpdate);
        return Promise.resolve({ data: matches[0] || null, error: null });
      }
      const matches = applyFilters(rows);
      return Promise.resolve({ data: matches[0] || null, error: null });
    },
    single() {
      const rows = db[table] || [];
      if (pendingInsert) {
        return Promise.resolve({ data: rows[rows.length - 1], error: null });
      }
      const matches = applyFilters(rows);
      return Promise.resolve({ data: matches[0] || null, error: matches[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = db[table] || [];
      const data = applyFilters(rows);
      return Promise.resolve({ data, error: null, count: data.length }).then(resolve, reject);
    }
  };
  return builder;
}

const mockSupabase = {
  from: makeQuery,
  auth: {
    getUser: async (token) => {
      if (!tokens[token]) return { data: { user: null }, error: { message: 'Invalid token' } };
      return { data: { user: tokens[token] }, error: null };
    }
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

describe('Phase 2 Multi-College SaaS Isolation', () => {
  it('Super Admin can list and create colleges; College Admin is denied', async () => {
    const denied = await api('GET', '/api/super-admin/colleges', null, 'tok-admin-a');
    assert.equal(denied.status, 403);

    const list = await api('GET', '/api/super-admin/colleges', null, 'tok-super');
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 3);
    assert.equal(list.body.summary.totalColleges, 3);

    const search = await api('GET', '/api/super-admin/colleges?search=alpha', null, 'tok-super');
    assert.equal(search.status, 200);
    assert.equal(search.body.colleges.length, 1);
    assert.equal(search.body.colleges[0].id, collegeA);

    const created = await api('POST', '/api/super-admin/colleges', {
      name: 'Gamma University',
      code: 'GAM01'
    }, 'tok-super');
    assert.equal(created.status, 201);
    assert.equal(created.body.college.slug, 'gamma-university');
  });

  it('College A Admin only sees College A buses and cannot access College B bus details', async () => {
    const listA = await api('GET', '/api/admin/buses?collegeId=' + collegeB, null, 'tok-admin-a');
    assert.equal(listA.status, 200);
    assert.equal(listA.body.buses.length, 1);
    assert.equal(listA.body.buses[0].route_name, 'Alpha Route');

    const crossDetail = await api('GET', `/api/admin/buses/${busBId}`, null, 'tok-admin-a');
    assert.equal(crossDetail.status, 404);

    const crossBusPut = await api('PUT', `/api/admin/buses/${busBId}`, {
      busNumber: 'HACK-01', routeName: 'Evil', seatingCapacity: 40
    }, 'tok-admin-a');
    assert.equal(crossBusPut.status, 404);

    const crossBusDel = await api('DELETE', `/api/admin/buses/${busBId}`, null, 'tok-admin-a');
    assert.equal(crossBusDel.status, 404);

    const crossStuPut = await api('PUT', `/api/admin/students/${studentBId}`, {
      fullName: 'Hijacked', rollNumber: 'B101'
    }, 'tok-admin-a');
    assert.equal(crossStuPut.status, 404);

    const crossStuDel = await api('DELETE', `/api/admin/students/${studentBId}`, null, 'tok-admin-a');
    assert.equal(crossStuDel.status, 404);
  });

  it('Staff A only sees College A buses and cannot access Super Admin APIs', async () => {
    const denied = await api('GET', '/api/super-admin/colleges', null, 'tok-staff-a');
    assert.equal(denied.status, 403);

    const avail = await api('GET', '/api/staff/buses/available', null, 'tok-staff-a');
    assert.equal(avail.status, 200);
    assert.equal(avail.body.buses.length, 1);
    assert.equal(avail.body.buses[0].routeName, 'Alpha Route');
  });

  it('Super Admin can view details, suspend, and reactivate a college', async () => {
    const details = await api('GET', `/api/super-admin/colleges/${collegeB}`, null, 'tok-super');
    assert.equal(details.status, 200);
    assert.equal(details.body.college.id, collegeB);
    assert.equal(details.body.counts.buses, 1);

    const susp = await api('PUT', `/api/super-admin/colleges/${collegeB}`, { status: 'suspended' }, 'tok-super');
    assert.equal(susp.status, 200);
    assert.equal(susp.body.college.status, 'suspended');

    const react = await api('PUT', `/api/super-admin/colleges/${collegeB}`, { status: 'active' }, 'tok-super');
    assert.equal(react.status, 200);
    assert.equal(react.body.college.status, 'active');
  });

  it('College Admin can read/update own college profile only', async () => {
    const own = await api('GET', '/api/admin/college', null, 'tok-admin-a');
    assert.equal(own.status, 200);
    assert.equal(own.body.college.id, collegeA);

    const updated = await api('PUT', '/api/admin/college', {
      name: 'Alpha College of Engineering',
      status: 'suspended' // ignored for college admin
    }, 'tok-admin-a');
    assert.equal(updated.status, 200);
    assert.equal(updated.body.college.name, 'Alpha College of Engineering');
    assert.equal(updated.body.college.status, 'active');
  });

  it('Suspended college admin is blocked from accessing tenant APIs', async () => {
    const blocked = await api('GET', '/api/admin/buses', null, 'tok-admin-susp');
    assert.equal(blocked.status, 403);
  });

  it('Existing Bus CRUD, Student CRUD, Claiming, Attendance, Standing, History & Reports work within own college', async () => {
    const newBus = await api('POST', '/api/admin/buses', {
      busNumber: 'BUS-99',
      routeName: 'East Express',
      seatingCapacity: 45
    }, 'tok-admin-a');
    assert.equal(newBus.status, 201);
    const createdBusId = newBus.body.bus.id;

    const newStu = await api('POST', '/api/admin/students', {
      fullName: 'Alice Student',
      rollNumber: 'A101',
      busId: createdBusId,
      seatNumber: 1
    }, 'tok-admin-a');
    assert.equal(newStu.status, 201);
    const createdStuId = newStu.body.student.id;

    const claim = await api('POST', '/api/staff/buses/claim', { busId: createdBusId }, 'tok-staff-a');
    assert.equal(claim.status, 201);

    const attSave = await api('POST', '/api/staff/attendance', {
      busId: createdBusId,
      records: [{ studentId: createdStuId, status: 'present' }]
    }, 'tok-staff-a');
    assert.equal(attSave.status, 200);

    const standingAdd = await api('POST', '/api/staff/standing', {
      busId: createdBusId,
      studentName: 'Bob Standing',
      rollNumber: 'A999',
      reason: 'temporary'
    }, 'tok-staff-a');
    assert.equal(standingAdd.status, 201);

    const staffHist = await api('GET', '/api/staff/history', null, 'tok-staff-a');
    assert.equal(staffHist.status, 200);
    assert.equal(staffHist.body.history.length, 1);

    const dailyRep = await api('GET', '/api/admin/reports/daily', null, 'tok-admin-a');
    assert.equal(dailyRep.status, 200);
    assert.equal(dailyRep.body.reports.length, 1);
  });

  it('Student accesses only own bus/attendance, ignores spoofed studentId/collegeId, and handles unlinked safely', async () => {
    const me = await api('GET', `/api/student/me?studentId=${studentBId}&collegeId=${collegeB}`, null, 'tok-student-a');
    assert.equal(me.status, 200);
    assert.equal(me.body.linked, true);
    assert.equal(me.body.student.id, studentAId);
    assert.equal(me.body.student.rollNumber, 'A001');

    const att = await api('GET', `/api/student/attendance?studentId=${studentBId}&collegeId=${collegeB}`, null, 'tok-student-a');
    assert.equal(att.status, 200);
    assert.equal(att.body.attendance.length, 1);
    assert.equal(att.body.attendance[0].status, 'present');
    assert.equal(att.body.summary.present, 1);

    const unlinked = await api('GET', '/api/student/me', null, 'tok-student-unlinked');
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.body.linked, false);
    assert.equal(unlinked.body.student, null);

    // Non-student roles cannot access student portal routes
    const staffDenied = await api('GET', '/api/student/me', null, 'tok-staff-a');
    assert.equal(staffDenied.status, 403);
    const adminDenied = await api('GET', '/api/student/attendance', null, 'tok-admin-a');
    assert.equal(adminDenied.status, 403);

    // Non-admin roles cannot update college profile
    const stuColDenied = await api('PUT', '/api/admin/college', { name: 'Hacked' }, 'tok-student-a');
    assert.equal(stuColDenied.status, 403);
    const staffColDenied = await api('PUT', '/api/admin/college', { name: 'Hacked' }, 'tok-staff-a');
    assert.equal(staffColDenied.status, 403);
  });

  it('College Admin cannot escalate slug, status, code, or collegeId via own-college update; Super Admin retains full control', async () => {
    const attempt = await api('PUT', `/api/admin/college?collegeId=${collegeB}`, {
      name: 'Alpha Updated',
      slug: 'hijacked-slug',
      status: 'suspended',
      code: 'HACK',
      collegeId: collegeB
    }, 'tok-admin-a');
    assert.equal(attempt.status, 200);
    assert.equal(attempt.body.college.id, collegeA);
    assert.equal(attempt.body.college.slug, 'alpha-college');
    assert.equal(attempt.body.college.status, 'active');

    // Super Admin can still legitimately edit status & code
    const saEdit = await api('PUT', `/api/super-admin/colleges/${collegeA}`, {
      code: 'ALP01',
      status: 'active'
    }, 'tok-super');
    assert.equal(saEdit.status, 200);
    assert.equal(saEdit.body.college.code, 'ALP01');
  });
});
