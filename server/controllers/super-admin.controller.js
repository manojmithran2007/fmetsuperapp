/**
 * Super Admin & College Profile Controller
 * Platform-wide college management (Super Admin only) and own-college settings (College Admin).
 * Billing and payment processing are intentionally excluded.
 */

const { supabaseAdmin, isConfigured } = require('../config/supabase');
const { isValidUuid, EMAIL_REGEX, validatePasswordStrength, escapePostgrestTerm } = require('../utils/validation');
const { sanitizeSlug, isMissingSchemaError } = require('../utils/tenant');
const { logAuditEvent } = require('./audit.controller');

// ---------------------------------------------------------------------------
// Super Admin: GET /api/super-admin/colleges?status=&search=
// ---------------------------------------------------------------------------
async function handleListColleges(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { status, search } = req.query;
    let query = supabaseAdmin
      .from('colleges')
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .order('created_at', { ascending: false });

    if (status && ['active', 'suspended', 'pending'].includes(String(status).toLowerCase())) {
      query = query.eq('status', String(status).toLowerCase());
    }

    if (search && String(search).trim()) {
      const term = escapePostgrestTerm(String(search));
      if (term) {
        query = query.or(`name.ilike.%${term}%,slug.ilike.%${term}%,code.ilike.%${term}%`);
      }
    }

    const { data: colleges, error } = await query;
    if (error) {
      if (isMissingSchemaError(error)) {
        return res.status(503).json({
          success: false,
          error: 'Multi-college schema is not yet installed. Run database/phase7_multitenant.sql first.'
        });
      }
      const err = new Error('Failed to fetch colleges.');
      err.status = 500;
      throw err;
    }

    const collegeList = colleges || [];
    const collegeIds = collegeList.map(c => c.id);

    const busCountMap = {};
    const studentCountMap = {};
    const staffCountMap = {};
    const adminCountMap = {};

    if (collegeIds.length > 0) {
      const [busRes, stuRes, staffRes, adminRes] = await Promise.all([
        supabaseAdmin.from('buses').select('college_id').in('college_id', collegeIds),
        supabaseAdmin.from('students').select('college_id').in('college_id', collegeIds).eq('is_active', true),
        supabaseAdmin.from('staff_profiles').select('college_id').in('college_id', collegeIds),
        supabaseAdmin.from('admin_profiles').select('college_id').in('college_id', collegeIds)
      ]);

      for (const r of busRes.data || []) busCountMap[r.college_id] = (busCountMap[r.college_id] || 0) + 1;
      for (const r of stuRes.data || []) studentCountMap[r.college_id] = (studentCountMap[r.college_id] || 0) + 1;
      for (const r of staffRes.data || []) staffCountMap[r.college_id] = (staffCountMap[r.college_id] || 0) + 1;
      for (const r of adminRes.data || []) adminCountMap[r.college_id] = (adminCountMap[r.college_id] || 0) + 1;
    }

    const enriched = collegeList.map(c => ({
      ...c,
      counts: {
        buses: busCountMap[c.id] || 0,
        students: studentCountMap[c.id] || 0,
        staff: staffCountMap[c.id] || 0,
        admins: adminCountMap[c.id] || 0
      }
    }));

    const summary = {
      totalColleges: enriched.length,
      activeColleges: enriched.filter(c => c.status === 'active').length,
      suspendedColleges: enriched.filter(c => c.status === 'suspended').length,
      pendingColleges: enriched.filter(c => c.status === 'pending').length,
      totalBuses: enriched.reduce((sum, c) => sum + c.counts.buses, 0),
      totalStudents: enriched.reduce((sum, c) => sum + c.counts.students, 0)
    };

    return res.status(200).json({
      success: true,
      colleges: enriched,
      summary,
      total: enriched.length
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: POST /api/super-admin/colleges
// ---------------------------------------------------------------------------
async function handleCreateCollege(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { name, slug, code, contactEmail, contactPhone, address, timezone, settings } = req.body || {};

    if (!name || String(name).trim().length < 2) {
      return res.status(400).json({ success: false, error: 'College name is required (min 2 characters).' });
    }

    const cleanName = String(name).trim();
    const cleanSlug = sanitizeSlug(slug || cleanName);
    if (!cleanSlug) {
      return res.status(400).json({ success: false, error: 'A valid college slug is required.' });
    }

    if (contactEmail && !EMAIL_REGEX.test(String(contactEmail).trim())) {
      return res.status(400).json({ success: false, error: 'Invalid contact email address.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('colleges')
      .select('id')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (existing) {
      return res.status(409).json({ success: false, error: `College slug "${cleanSlug}" is already in use.` });
    }

    const payload = {
      name: cleanName,
      slug: cleanSlug,
      code: code ? String(code).trim().toUpperCase() : null,
      contact_email: contactEmail ? String(contactEmail).trim().toLowerCase() : null,
      contact_phone: contactPhone ? String(contactPhone).trim() : null,
      address: address ? String(address).trim() : null,
      timezone: timezone ? String(timezone).trim() : 'Asia/Kolkata',
      status: 'active',
      settings: settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}
    };

    const { data: created, error } = await supabaseAdmin
      .from('colleges')
      .insert([payload])
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .single();

    if (error) {
      const err = new Error('Failed to create college.');
      err.status = 500;
      throw err;
    }

    await logAuditEvent({
      action: 'COLLEGE_CREATED',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'college',
      entityId: created.id,
      details: { name: created.name, slug: created.slug }
    });

    return res.status(201).json({
      success: true,
      message: `College "${created.name}" created successfully.`,
      college: created
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: GET /api/super-admin/colleges/:id
// ---------------------------------------------------------------------------
async function handleGetCollegeDetails(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { id } = req.params;
    if (!id || !isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'A valid college ID is required.' });
    }

    const { data: college, error } = await supabaseAdmin
      .from('colleges')
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .eq('id', id)
      .maybeSingle();

    if (error || !college) {
      return res.status(404).json({ success: false, error: 'College not found.' });
    }

    const [busRes, stuRes, staffRes, adminRes] = await Promise.all([
      supabaseAdmin.from('buses').select('id', { count: 'exact', head: true }).eq('college_id', id),
      supabaseAdmin.from('students').select('id', { count: 'exact', head: true }).eq('college_id', id),
      supabaseAdmin.from('staff_profiles').select('id', { count: 'exact', head: true }).eq('college_id', id),
      supabaseAdmin.from('admin_profiles').select('id', { count: 'exact', head: true }).eq('college_id', id)
    ]);

    return res.status(200).json({
      success: true,
      college,
      counts: {
        buses: busRes.count || 0,
        students: stuRes.count || 0,
        staff: staffRes.count || 0,
        admins: adminRes.count || 0
      }
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: PUT /api/super-admin/colleges/:id
// ---------------------------------------------------------------------------
async function handleUpdateCollege(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { id } = req.params;
    if (!id || !isValidUuid(id)) {
      return res.status(400).json({ success: false, error: 'A valid college ID is required.' });
    }

    const { name, code, contactEmail, contactPhone, address, timezone, status, settings } = req.body || {};
    const updates = {};

    if (name !== undefined) {
      if (String(name).trim().length < 2) {
        return res.status(400).json({ success: false, error: 'College name must be at least 2 characters.' });
      }
      updates.name = String(name).trim();
    }
    if (code !== undefined) updates.code = code ? String(code).trim().toUpperCase() : null;
    if (contactEmail !== undefined) {
      if (contactEmail && !EMAIL_REGEX.test(String(contactEmail).trim())) {
        return res.status(400).json({ success: false, error: 'Invalid contact email address.' });
      }
      updates.contact_email = contactEmail ? String(contactEmail).trim().toLowerCase() : null;
    }
    if (contactPhone !== undefined) updates.contact_phone = contactPhone ? String(contactPhone).trim() : null;
    if (address !== undefined) updates.address = address ? String(address).trim() : null;
    if (timezone !== undefined) updates.timezone = String(timezone).trim() || 'Asia/Kolkata';
    if (status !== undefined) {
      if (!['active', 'suspended', 'pending'].includes(status)) {
        return res.status(400).json({ success: false, error: 'Invalid status. Allowed: active, suspended, pending.' });
      }
      updates.status = status;
    }
    if (settings !== undefined) {
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return res.status(400).json({ success: false, error: 'Settings must be a JSON object.' });
      }
      updates.settings = settings;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: 'No valid update fields provided.' });
    }

    const { data: updated, error } = await supabaseAdmin
      .from('colleges')
      .update(updates)
      .eq('id', id)
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .maybeSingle();

    if (error) {
      const err = new Error('Failed to update college.');
      err.status = 500;
      throw err;
    }
    if (!updated) {
      return res.status(404).json({ success: false, error: 'College not found.' });
    }

    await logAuditEvent({
      action: 'COLLEGE_UPDATED',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'college',
      entityId: updated.id,
      details: { updatedFields: Object.keys(updates), status: updated.status }
    });

    return res.status(200).json({
      success: true,
      message: `College "${updated.name}" updated successfully.`,
      college: updated
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: POST /api/super-admin/colleges/:id/admins
// Provision a College Admin scoped strictly to the target college.
// ---------------------------------------------------------------------------
async function handleCreateCollegeAdmin(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const { id: collegeId } = req.params;
    if (!collegeId || !isValidUuid(collegeId)) {
      return res.status(400).json({ success: false, error: 'A valid college ID is required.' });
    }

    const { fullName, email, password } = req.body || {};
    if (!fullName || String(fullName).trim().length < 2) {
      return res.status(400).json({ success: false, error: 'Full name is required.' });
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'A valid email address is required.' });
    }
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.isValid) {
      return res.status(400).json({ success: false, error: pwCheck.errors.join(' ') });
    }

    const { data: college } = await supabaseAdmin
      .from('colleges')
      .select('id, name')
      .eq('id', collegeId)
      .maybeSingle();

    if (!college) {
      return res.status(404).json({ success: false, error: 'College not found.' });
    }

    const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: String(fullName).trim(), role: 'admin', college_id: collegeId }
    });

    if (authErr || !authData?.user) {
      return res.status(400).json({ success: false, error: authErr?.message || 'Failed to create admin user.' });
    }

    const { data: profile, error: profErr } = await supabaseAdmin
      .from('admin_profiles')
      .insert([{
        id: authData.user.id,
        full_name: String(fullName).trim(),
        email: cleanEmail,
        role: 'admin',
        is_active: true,
        college_id: collegeId
      }])
      .select('id, full_name, email, role, is_active, college_id, created_at')
      .single();

    if (profErr) {
      await supabaseAdmin.auth.admin.deleteUser(authData.user.id).catch(() => {});
      const err = new Error('Failed to create college admin profile.');
      err.status = 500;
      throw err;
    }

    await logAuditEvent({
      action: 'COLLEGE_ADMIN_CREATED',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'admin',
      entityId: profile.id,
      details: { email: cleanEmail, collegeId, collegeName: college.name }
    });

    return res.status(201).json({
      success: true,
      message: `College Admin "${profile.full_name}" created for "${college.name}".`,
      admin: profile
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// College Admin: GET /api/admin/college
// Always returns ONLY the authenticated admin's own college.
// ---------------------------------------------------------------------------
async function handleGetOwnCollege(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const collegeId = req.collegeId || req.profile?.collegeId;
    if (!collegeId) {
      return res.status(200).json({
        success: true,
        college: null,
        message: 'College profile is not yet linked. Run phase7_multitenant.sql backfill to assign a college.'
      });
    }

    const { data: college, error } = await supabaseAdmin
      .from('colleges')
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .eq('id', collegeId)
      .maybeSingle();

    if (error || !college) {
      return res.status(404).json({ success: false, error: 'College profile not found.' });
    }

    return res.status(200).json({
      success: true,
      college
    });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------------------------------------
// College Admin: PUT /api/admin/college
// Strictly scoped to own college; cannot change status or slug.
// ---------------------------------------------------------------------------
async function handleUpdateOwnCollege(req, res, next) {
  try {
    if (!isConfigured || !supabaseAdmin) {
      return res.status(503).json({ success: false, error: 'Backend not configured.' });
    }

    const collegeId = req.collegeId || req.profile?.collegeId;
    if (!collegeId) {
      return res.status(400).json({
        success: false,
        error: 'College profile is not yet linked to your account.'
      });
    }

    const { name, contactEmail, contactPhone, address, timezone, settings } = req.body || {};
    const updates = {};

    if (name !== undefined) {
      if (String(name).trim().length < 2) {
        return res.status(400).json({ success: false, error: 'College name must be at least 2 characters.' });
      }
      updates.name = String(name).trim();
    }
    if (contactEmail !== undefined) {
      if (contactEmail && !EMAIL_REGEX.test(String(contactEmail).trim())) {
        return res.status(400).json({ success: false, error: 'Invalid contact email address.' });
      }
      updates.contact_email = contactEmail ? String(contactEmail).trim().toLowerCase() : null;
    }
    if (contactPhone !== undefined) updates.contact_phone = contactPhone ? String(contactPhone).trim() : null;
    if (address !== undefined) updates.address = address ? String(address).trim() : null;
    if (timezone !== undefined) updates.timezone = String(timezone).trim() || 'Asia/Kolkata';
    if (settings !== undefined) {
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return res.status(400).json({ success: false, error: 'Settings must be a JSON object.' });
      }
      updates.settings = settings;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, error: 'No valid fields provided to update.' });
    }

    const { data: updated, error } = await supabaseAdmin
      .from('colleges')
      .update(updates)
      .eq('id', collegeId)
      .select('id, name, slug, code, contact_email, contact_phone, address, timezone, status, settings, created_at, updated_at')
      .maybeSingle();

    if (error || !updated) {
      const err = new Error('Failed to update college profile.');
      err.status = 500;
      throw err;
    }

    await logAuditEvent({
      action: 'COLLEGE_PROFILE_UPDATED',
      performedBy: req.profile.id,
      performedByName: req.profile.fullName,
      entityType: 'college',
      entityId: collegeId,
      details: { updatedFields: Object.keys(updates) }
    });

    return res.status(200).json({
      success: true,
      message: 'College profile updated successfully.',
      college: updated
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  handleListColleges,
  handleCreateCollege,
  handleGetCollegeDetails,
  handleUpdateCollege,
  handleCreateCollegeAdmin,
  handleGetOwnCollege,
  handleUpdateOwnCollege
};
