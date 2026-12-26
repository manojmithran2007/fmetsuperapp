/**
 * Phase 1 Security & Secrets Remediation Verification Suite (node --test)
 * Tests: IDOR ownership protection, unauthorized access, security headers,
 * CORS restriction, CSV formula-injection neutralization, UUID validation,
 * and oversized JSON body rejection.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const adminId = '11111111-1111-4111-8111-111111111111';
const staffAId = '22222222-2222-4222-8222-222222222222';
const staffBId = '33333333-3333-4333-8333-333333333333';
const busAId = 'aaaa1111-1111-4111-8111-111111111111';
const busBId = 'bbbb2222-2222-4222-8222-222222222222';
const dutyBId = 'dddd2222-2222-4222-8222-222222222222';
const standingBId = 'eeee2222-2222-4222-8222-222222222222';
const studentAId = '99991111-1111-4111-8111-111111111111';

const { getLocalTodayDate } = require('../utils/validation');
const today = getLocalTodayDate();

const db = {
  admin_profiles: [
    { id: adminId, full_name: 'Admin User', email: 'admin@college.edu', role: 'admin', is_active: true }
  ],
  staff_profiles: [
    { id: staffAId, full_name: 'Staff A', email: 'a@college.edu', role: 'staff', approval_status: 'approved', is_active: true },
    { id: staffBId, full_name: 'Staff B', email: 'b@college.edu', role: 'staff', approval_status: 'approved', is_active: true }
  ],
  daily_bus_assignments: [
    { id: dutyBId, bus_id: busBId, staff_id: staffBId, assignment_date: today, status: 'in_service', buses: { id: busBId, bus_number: 'BUS-B', route_name: 'North', seating_capacity: 40 }, staff_profiles: { full_name: 'Staff B', email: 'b@college.edu' } }
  ],
  daily_standing_log: [
    { id: standingBId, bus_id: busBId, log_date: today, recorded_by: staffBId, student_name: '=CMD()', student_roll: 'R1', standing_reason: 'temporary', created_at: new Date().toISOString(), buses: { id: busBId, bus_number: 'BUS-B', route_name: 'North' }, students: null, staff_profiles: { id: staffBId, full_name: 'Staff B' } }
  ],
  daily_attendance: [
    { id: 'att-1', attendance_date: today, status: 'present', updated_at: new Date().toISOString(), buses: { id: busAId, bus_number: 'BUS-A', route_name: 'South "Main"' }, students: { id: studentAId, full_name: '=HYPERLINK("http://evil")', roll_number: 'CS01', seat_number: 1 }, staff_profiles: { id: staffAId, full_name: 'Staff A' } }
  ],
  students: [],
  audit_logs: []
};

const tokens = {
  'tok-admin': { id: adminId, email: 'admin@college.edu' },
  'tok-staff-a': { id: staffAId, email: 'a@college.edu' }
};

function makeQuery(table) {
  const filters = [];
  const builder = {
    select() { return builder; },
    order() { return builder; },
    limit() { return builder; },
    gte() { return builder; },
    lte() { return builder; },
    eq(col, val) { filters.push({ col, val }); return builder; },
    delete() { return builder; },
    insert(payload) {
      if (table === 'audit_logs') return Promise.resolve({ data: payload, error: null });
      return builder;
    },
    maybeSingle() {
      const rows = db[table] || [];
      const hit = rows.find(r => filters.every(f => r[f.col] === f.val)) || null;
      return Promise.resolve({ data: hit, error: null });
    },
    then(resolve, reject) {
      const rows = db[table] || [];
      const data = rows.filter(r => filters.every(f => r[f.col] === f.val));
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

describe('Phase 1 Security & Secrets Remediation Checks', () => {
  it('Security headers are set and x-powered-by is disabled', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  it('CORS does not allow untrusted external origins', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  it('Unauthorized requests to protected APIs return 401', async () => {
    const r1 = await fetch(`${baseUrl}/api/admin/buses`);
    assert.equal(r1.status, 401);
    const r2 = await fetch(`${baseUrl}/api/staff/buses/active`, {
      headers: { Authorization: 'Bearer invalid-token' }
    });
    assert.equal(r2.status, 401);
  });

  it('Staff A cannot access or modify Staff B bus, attendance, standing, report, or history (IDOR)', async () => {
    const auth = { Authorization: 'Bearer tok-staff-a', 'Content-Type': 'application/json' };

    const attGet = await fetch(`${baseUrl}/api/staff/attendance/today?busId=${busBId}&date=${today}`, { headers: auth });
    assert.equal(attGet.status, 403);

    const attPost = await fetch(`${baseUrl}/api/staff/attendance`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ busId: busBId, date: today, records: [{ studentId: studentAId, status: 'present' }] })
    });
    assert.equal(attPost.status, 403);

    const busStud = await fetch(`${baseUrl}/api/staff/buses/students?busId=${busBId}`, { headers: auth });
    assert.equal(busStud.status, 403);

    const addStud = await fetch(`${baseUrl}/api/staff/students`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ fullName: 'Intruder', rollNumber: 'X99', busId: busBId })
    });
    assert.equal(addStud.status, 403);

    const stGet = await fetch(`${baseUrl}/api/staff/standing/today?busId=${busBId}&date=${today}`, { headers: auth });
    assert.equal(stGet.status, 403);

    const stPost = await fetch(`${baseUrl}/api/staff/standing`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ busId: busBId, studentName: 'X', rollNumber: 'X1', reason: 'temporary', date: today })
    });
    assert.equal(stPost.status, 403);

    const stDel = await fetch(`${baseUrl}/api/staff/standing/${standingBId}`, { method: 'DELETE', headers: auth });
    assert.equal(stDel.status, 403);

    const repGet = await fetch(`${baseUrl}/api/staff/report/today?busId=${busBId}&date=${today}`, { headers: auth });
    assert.equal(repGet.status, 403);

    const histGet = await fetch(`${baseUrl}/api/staff/history/${dutyBId}`, { headers: auth });
    assert.equal(histGet.status, 404);
  });

  it('CSV export neutralizes formula injection, escapes quotes, and rejects invalid type', async () => {
    const auth = { Authorization: 'Bearer tok-admin' };

    const bad = await fetch(`${baseUrl}/api/admin/reports/export?type=unknown`, { headers: auth });
    assert.equal(bad.status, 400);

    const ok = await fetch(`${baseUrl}/api/admin/reports/export?type=attendance&from=${today}&to=${today}`, { headers: auth });
    assert.equal(ok.status, 200);
    const csv = await ok.text();
    assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), 'Formula injection should be prefixed with single quote and quotes doubled');
    assert.ok(csv.includes(`"South ""Main"""`), 'Embedded quotes should be RFC 4180 escaped');
  });

  it('Oversized JSON body (>1mb) is rejected with 413', async () => {
    const huge = JSON.stringify({ data: 'a'.repeat(1024 * 1024 + 1024) });
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge
    });
    assert.equal(res.status, 413);
  });
});
