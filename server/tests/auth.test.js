/**
 * Phase 1 Authentication & RBAC Verification Tests (node --test)
 * Uses in-memory Supabase stubs so zero live database records are modified.
 */

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const superAdminId = '99999999-9999-4999-8999-999999999999';
const studentUserId = '88888888-8888-4888-8888-888888888888';
const adminId = '11111111-1111-4111-8111-111111111111';
const staffApprovedId = '22222222-2222-4222-8222-222222222222';
const staffPendingId = '33333333-3333-4333-8333-333333333333';
const staffRejectedId = '44444444-4444-4444-8444-444444444444';

const auditEvents = [];
const revokedTokens = new Set();

const usersByToken = {
  'tok-super': { id: superAdminId, email: 'super@platform.edu' },
  'tok-student': { id: studentUserId, email: 'student@college.edu' },
  'tok-admin': { id: adminId, email: 'admin@college.edu' },
  'tok-staff': { id: staffApprovedId, email: 'staff@college.edu' },
  'tok-pending': { id: staffPendingId, email: 'pending@college.edu' },
  'tok-rejected': { id: staffRejectedId, email: 'rejected@college.edu' },
  'tok-recovery': { id: staffApprovedId, email: 'staff@college.edu' }
};

const superAdminRows = [
  { id: superAdminId, full_name: 'Platform Super Admin', email: 'super@platform.edu', role: 'super_admin', is_active: true }
];

const studentProfileRows = [
  { id: studentUserId, student_id: null, college_id: null, full_name: 'Campus Student', email: 'student@college.edu', role: 'student', is_active: true }
];

const adminRows = [
  { id: adminId, full_name: 'Campus Admin', email: 'admin@college.edu', role: 'admin', is_active: true }
];

const staffRows = [
  { id: staffApprovedId, full_name: 'Approved Staff', email: 'staff@college.edu', role: 'staff', approval_status: 'approved', is_active: true },
  { id: staffPendingId, full_name: 'Pending Staff', email: 'pending@college.edu', role: 'staff', approval_status: 'pending', is_active: true },
  { id: staffRejectedId, full_name: 'Rejected Staff', email: 'rejected@college.edu', role: 'staff', approval_status: 'rejected', is_active: true }
];

function makeQuery(table) {
  const filters = [];
  const builder = {
    select() { return builder; },
    eq(col, val) { filters.push({ col, val }); return builder; },
    insert(payload) {
      if (table === 'audit_logs') {
        auditEvents.push(payload);
        return Promise.resolve({ data: payload, error: null });
      }
      if (table === 'staff_profiles') {
        const row = Array.isArray(payload) ? payload[0] : payload;
        const created = { ...row, created_at: new Date().toISOString() };
        staffRows.push(created);
        return {
          select() { return this; },
          single() { return Promise.resolve({ data: created, error: null }); }
        };
      }
      return Promise.resolve({ data: payload, error: null });
    },
    maybeSingle() {
      const source =
        table === 'super_admin_profiles' ? superAdminRows :
        table === 'admin_profiles' ? adminRows :
        table === 'staff_profiles' ? staffRows :
        table === 'student_profiles' ? studentProfileRows : [];
      const hit = source.find(row => filters.every(f => row[f.col] === f.val)) || null;
      return Promise.resolve({ data: hit, error: null });
    }
  };
  return builder;
}

const mockSupabase = {
  from: makeQuery,
  auth: {
    getUser: async (token) => {
      if (revokedTokens.has(token) || !usersByToken[token]) {
        return { data: { user: null }, error: { message: 'Invalid token' } };
      }
      return { data: { user: usersByToken[token] }, error: null };
    },
    signInWithPassword: async ({ email, password }) => {
      if (password !== 'CorrectPass1') {
        return { data: null, error: { message: 'Invalid login credentials' } };
      }
      const tokenMap = {
        'super@platform.edu': ['tok-super', superAdminId],
        'student@college.edu': ['tok-student', studentUserId],
        'admin@college.edu': ['tok-admin', adminId],
        'staff@college.edu': ['tok-staff', staffApprovedId],
        'pending@college.edu': ['tok-pending', staffPendingId],
        'rejected@college.edu': ['tok-rejected', staffRejectedId]
      };
      const entry = tokenMap[email];
      if (!entry) return { data: null, error: { message: 'Invalid login credentials' } };
      return {
        data: {
          user: { id: entry[1], email },
          session: { access_token: entry[0], refresh_token: `ref-${entry[0]}` }
        },
        error: null
      };
    },
    refreshSession: async ({ refresh_token }) => {
      if (refresh_token === 'ref-tok-staff') {
        return {
          data: {
            user: { id: staffApprovedId, email: 'staff@college.edu' },
            session: { access_token: 'tok-staff', refresh_token: 'ref-tok-staff-2' }
          },
          error: null
        };
      }
      return { data: null, error: { message: 'Invalid refresh token' } };
    },
    resetPasswordForEmail: async () => ({ data: {}, error: null }),
    admin: {
      createUser: async ({ email }) => ({
        data: { user: { id: '55555555-5555-4555-8555-555555555555', email } },
        error: null
      }),
      deleteUser: async () => ({ error: null }),
      updateUserById: async () => ({ data: {}, error: null }),
      signOut: async (token) => {
        revokedTokens.add(token);
        return { error: null };
      }
    }
  }
};

// Inject stub before requiring Express app
const supabaseConfigPath = require.resolve('../config/supabase');
require.cache[supabaseConfigPath] = {
  id: supabaseConfigPath,
  filename: supabaseConfigPath,
  loaded: true,
  exports: {
    supabaseAdmin: mockSupabase,
    supabaseClient: mockSupabase,
    isConfigured: true
  }
};

const app = require('../server');

let server;
let baseUrl;

before(async () => {
  await new Promise(resolve => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
});

beforeEach(() => {
  auditEvents.length = 0;
  revokedTokens.clear();
});

async function api(method, path, body = null, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  return { status: res.status, body: json };
}

describe('Phase 1 Authentication & Security Workflows', () => {
  it('Admin login, /me, /admin-check allowed, /staff-check denied, login activity logged', async () => {
    const login = await api('POST', '/api/auth/login', {
      email: 'admin@college.edu',
      password: 'CorrectPass1'
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.profile.role, 'admin');
    assert.ok(auditEvents.some(e => e.action === 'auth_login_success'));
    assert.ok(!JSON.stringify(auditEvents).includes('CorrectPass1'));

    const adminCheck = await api('GET', '/api/auth/admin-check', null, login.body.session.access_token);
    assert.equal(adminCheck.status, 200);

    const staffCheck = await api('GET', '/api/auth/staff-check', null, login.body.session.access_token);
    assert.equal(staffCheck.status, 403);
  });

  it('Approved Staff login, /staff-check allowed, /admin-check denied', async () => {
    const login = await api('POST', '/api/auth/login', {
      email: 'staff@college.edu',
      password: 'CorrectPass1'
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.profile.role, 'staff');

    const staffCheck = await api('GET', '/api/auth/staff-check', null, login.body.session.access_token);
    assert.equal(staffCheck.status, 200);

    const adminCheck = await api('GET', '/api/auth/admin-check', null, login.body.session.access_token);
    assert.equal(adminCheck.status, 403);
  });

  it('Pending and Rejected Staff cannot log in', async () => {
    const pending = await api('POST', '/api/auth/login', {
      email: 'pending@college.edu',
      password: 'CorrectPass1'
    });
    assert.equal(pending.status, 403);
    assert.equal(pending.body.approvalStatus, 'pending');

    const rejected = await api('POST', '/api/auth/login', {
      email: 'rejected@college.edu',
      password: 'CorrectPass1'
    });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.body.approvalStatus, 'rejected');
  });

  it('Weak password is rejected on registration; strong password creates pending staff', async () => {
    const weak = await api('POST', '/api/auth/register', {
      fullName: 'New Staff',
      email: 'newstaff@college.edu',
      password: 'password',
      confirmPassword: 'password'
    });
    assert.equal(weak.status, 400);

    const strong = await api('POST', '/api/auth/register', {
      fullName: 'New Staff',
      email: 'newstaff@college.edu',
      password: 'StrongPass1',
      confirmPassword: 'StrongPass1'
    });
    assert.equal(strong.status, 201);
    assert.equal(strong.body.user.role, 'staff');
    assert.equal(strong.body.user.approvalStatus, 'pending');
    assert.ok(auditEvents.some(e => e.action === 'auth_register_staff'));
  });

  it('Session refresh rotates session and rejects invalid refresh token', async () => {
    const ok = await api('POST', '/api/auth/refresh', { refreshToken: 'ref-tok-staff' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.session.refresh_token, 'ref-tok-staff-2');

    const bad = await api('POST', '/api/auth/refresh', { refreshToken: 'bad-token' });
    assert.equal(bad.status, 401);
  });

  it('Logout revokes token server-side and logs auth_logout', async () => {
    const out = await api('POST', '/api/auth/logout', null, 'tok-staff');
    assert.equal(out.status, 200);
    assert.ok(auditEvents.some(e => e.action === 'auth_logout'));

    const meAfter = await api('GET', '/api/auth/me', null, 'tok-staff');
    assert.equal(meAfter.status, 401);
  });

  it('Forgot password is enumeration-safe and reset/change password enforce strength', async () => {
    const forgot = await api('POST', '/api/auth/forgot-password', { email: 'nonexistent@college.edu' });
    assert.equal(forgot.status, 200);
    assert.ok(auditEvents.some(e => e.action === 'auth_password_reset_requested'));

    const weakReset = await api('POST', '/api/auth/reset-password', {
      password: 'weak',
      confirmPassword: 'weak'
    }, 'tok-recovery');
    assert.equal(weakReset.status, 400);

    const okReset = await api('POST', '/api/auth/reset-password', {
      password: 'NewStrongPass9',
      confirmPassword: 'NewStrongPass9'
    }, 'tok-recovery');
    assert.equal(okReset.status, 200);
    assert.ok(auditEvents.some(e => e.action === 'auth_password_reset_completed'));

    const badChange = await api('POST', '/api/auth/change-password', {
      currentPassword: 'WrongPassword1',
      newPassword: 'AnotherStrong1',
      confirmPassword: 'AnotherStrong1'
    }, 'tok-staff');
    assert.equal(badChange.status, 401);

    const okChange = await api('POST', '/api/auth/change-password', {
      currentPassword: 'CorrectPass1',
      newPassword: 'AnotherStrong1',
      confirmPassword: 'AnotherStrong1'
    }, 'tok-staff');
    assert.equal(okChange.status, 200);
    assert.ok(auditEvents.some(e => e.action === 'auth_password_changed'));
  });

  it('Super Admin logs in via common endpoint, ignores client-supplied role, and is separated from College Admin', async () => {
    const login = await api('POST', '/api/auth/login', {
      email: 'super@platform.edu',
      password: 'CorrectPass1',
      role: 'staff' // spoofed client role must be ignored
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.profile.role, 'super_admin');

    const adminDenied = await api('GET', '/api/auth/admin-check', null, 'tok-super');
    assert.equal(adminDenied.status, 403);
    const staffDenied = await api('GET', '/api/auth/staff-check', null, 'tok-super');
    assert.equal(staffDenied.status, 403);
  });

  it('Student logs in via common endpoint and is denied from Super Admin, Admin, and Staff routes', async () => {
    const login = await api('POST', '/api/auth/login', {
      email: 'student@college.edu',
      password: 'CorrectPass1',
      role: 'super_admin' // spoofed client role must be ignored
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.profile.role, 'student');

    const saDenied = await api('GET', '/api/super-admin/colleges', null, 'tok-student');
    assert.equal(saDenied.status, 403);
    const adminDenied = await api('GET', '/api/auth/admin-check', null, 'tok-student');
    assert.equal(adminDenied.status, 403);
    const staffDenied = await api('GET', '/api/auth/staff-check', null, 'tok-student');
    assert.equal(staffDenied.status, 403);
  });

  it('Public registration ignores client-supplied super_admin role', async () => {
    const res = await api('POST', '/api/auth/register', {
      fullName: 'Sneaky User',
      email: 'sneaky@college.edu',
      password: 'StrongPass1',
      confirmPassword: 'StrongPass1',
      role: 'super_admin',
      approvalStatus: 'approved'
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'staff');
    assert.equal(res.body.user.approvalStatus, 'pending');
  });
});
