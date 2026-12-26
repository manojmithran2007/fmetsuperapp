/**
 * Super Admin Console Controller (super-admin-dashboard.html)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const profile = await window.Guards.protectSuperAdminPage();
  if (!profile) return;

  const nameBadge = document.getElementById('super-admin-name');
  if (nameBadge) nameBadge.textContent = profile.fullName || 'Super Admin';

  document.getElementById('logout-btn')?.addEventListener('click', () => window.Auth.logout());

  const tbody = document.getElementById('colleges-tbody');
  const statusFilter = document.getElementById('college-status-filter');
  const searchInput = document.getElementById('college-search-input');

  let cachedColleges = [];
  let searchTimer = null;

  function openModal(id) {
    document.getElementById(id)?.classList.add('active');
  }
  function closeModal(id) {
    document.getElementById(id)?.classList.remove('active');
  }

  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.getElementById('open-create-college-btn')?.addEventListener('click', () => openModal('create-college-modal'));
  document.getElementById('refresh-colleges-btn')?.addEventListener('click', () => loadColleges());

  function confirmSensitiveAction(title, message, confirmLabel, isDanger) {
    return new Promise(resolve => {
      const titleEl = document.getElementById('confirm-action-title');
      const msgEl = document.getElementById('confirm-action-message');
      const okBtn = document.getElementById('confirm-action-ok');

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = confirmLabel || 'Confirm';
      okBtn.className = isDanger ? 'btn btn-danger' : 'btn btn-primary';

      const cleanup = (result) => {
        closeModal('confirm-action-modal');
        okBtn.removeEventListener('click', onConfirm);
        resolve(result);
      };

      const onConfirm = () => cleanup(true);
      okBtn.addEventListener('click', onConfirm, { once: true });

      document.querySelectorAll('[data-close-modal="confirm-action-modal"]').forEach(btn => {
        btn.addEventListener('click', () => cleanup(false), { once: true });
      });

      openModal('confirm-action-modal');
    });
  }

  function updateSummaryKPIs(summary = {}) {
    document.getElementById('kpi-total-colleges').textContent = summary.totalColleges ?? 0;
    document.getElementById('kpi-active-colleges').textContent = summary.activeColleges ?? 0;
    document.getElementById('kpi-suspended-colleges').textContent = summary.suspendedColleges ?? 0;
    document.getElementById('kpi-total-buses').textContent = summary.totalBuses ?? 0;
    document.getElementById('kpi-total-students').textContent = summary.totalStudents ?? 0;
  }

  async function openDetailsModal(collegeId) {
    const titleEl = document.getElementById('details-college-title');
    const bodyEl = document.getElementById('details-college-body');
    titleEl.textContent = 'College Details';
    bodyEl.innerHTML = '<div style="text-align:center; padding: var(--spacing-6);">Loading details…</div>';
    openModal('college-details-modal');

    try {
      const res = await window.Api.getCollegeDetails(collegeId);
      const col = res.college;
      const counts = res.counts || {};
      const esc = window.Ui.escapeHtml;
      titleEl.textContent = col.name;

      bodyEl.innerHTML = `
        <div class="grid grid-cols-2 gap-4" style="margin-bottom: var(--spacing-4);">
          <div class="duty-stat-box"><div class="duty-stat-num">${counts.buses || 0}</div><div class="duty-stat-title">Buses</div></div>
          <div class="duty-stat-box"><div class="duty-stat-num">${counts.students || 0}</div><div class="duty-stat-title">Students</div></div>
          <div class="duty-stat-box"><div class="duty-stat-num">${counts.staff || 0}</div><div class="duty-stat-title">Staff</div></div>
          <div class="duty-stat-box"><div class="duty-stat-num">${counts.admins || 0}</div><div class="duty-stat-title">Admins</div></div>
        </div>
        <div style="font-size: var(--font-size-sm); display: grid; gap: var(--spacing-2);">
          <div><strong>Slug:</strong> <code>${esc(col.slug)}</code></div>
          <div><strong>Code:</strong> ${esc(col.code || '—')}</div>
          <div><strong>Status:</strong> ${esc(col.status)}</div>
          <div><strong>Timezone:</strong> ${esc(col.timezone || 'Asia/Kolkata')}</div>
          <div><strong>Email:</strong> ${esc(col.contact_email || '—')}</div>
          <div><strong>Phone:</strong> ${esc(col.contact_phone || '—')}</div>
          <div><strong>Address:</strong> ${esc(col.address || '—')}</div>
        </div>
      `;
    } catch (err) {
      bodyEl.innerHTML = `<div class="alert alert-error">${window.Ui.escapeHtml(err.message || 'Failed to load college details.')}</div>`;
    }
  }

  function openEditModal(college) {
    document.getElementById('edit-college-id').value = college.id;
    document.getElementById('edit-college-name').value = college.name || '';
    document.getElementById('edit-college-code').value = college.code || '';
    document.getElementById('edit-college-timezone').value = college.timezone || 'Asia/Kolkata';
    document.getElementById('edit-college-email').value = college.contact_email || '';
    document.getElementById('edit-college-phone').value = college.contact_phone || '';
    document.getElementById('edit-college-address').value = college.address || '';
    openModal('edit-college-modal');
  }

  async function loadColleges() {
    window.Ui.hideAlert('sa-alert');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: var(--spacing-6);">Loading colleges…</td></tr>';
    try {
      const res = await window.Api.getColleges({
        status: statusFilter?.value || '',
        search: searchInput?.value?.trim() || ''
      });
      const colleges = res.colleges || [];
      cachedColleges = colleges;
      updateSummaryKPIs(res.summary || {});

      if (colleges.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6">
              <div class="empty-state">
                <div class="empty-state-title">No Colleges Found</div>
                <p class="empty-state-text">No colleges match your current filter. Click "+ Register College" to onboard one.</p>
              </div>
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = '';
      const esc = window.Ui.escapeHtml;
      colleges.forEach(col => {
        const tr = document.createElement('tr');
        const nextStatus = col.status === 'active' ? 'suspended' : 'active';
        const statusClass = col.status === 'active' ? 'badge-success' : (col.status === 'suspended' ? 'badge-error' : 'badge-warning');
        const counts = col.counts || {};

        tr.innerHTML = `
          <td>
            <strong>${esc(col.name)}</strong>
            <div style="font-size: var(--font-size-xs); color: var(--color-text-subtle);"><code>${esc(col.slug)}</code></div>
          </td>
          <td>${esc(col.code || '—')}</td>
          <td>${counts.buses ?? 0} buses • ${counts.students ?? 0} students</td>
          <td>${esc(col.timezone || 'Asia/Kolkata')}</td>
          <td><span class="badge ${statusClass}">${esc(col.status)}</span></td>
          <td class="flex gap-2 flex-wrap">
            <button type="button" class="btn btn-outline btn-sm btn-details" data-id="${esc(col.id)}">Details</button>
            <button type="button" class="btn btn-outline btn-sm btn-edit-college" data-id="${esc(col.id)}">Edit</button>
            <button type="button" class="btn btn-outline btn-sm btn-add-admin" data-id="${esc(col.id)}" data-name="${esc(col.name)}">+ Admin</button>
            <button type="button" class="btn ${nextStatus === 'suspended' ? 'btn-danger' : 'btn-secondary'} btn-sm btn-toggle-status" data-id="${esc(col.id)}" data-name="${esc(col.name)}" data-status="${nextStatus}">
              ${nextStatus === 'suspended' ? 'Suspend' : 'Activate'}
            </button>
          </td>
        `;
        tbody.appendChild(tr);
      });

      tbody.querySelectorAll('.btn-details').forEach(btn => {
        btn.addEventListener('click', () => openDetailsModal(btn.dataset.id));
      });

      tbody.querySelectorAll('.btn-edit-college').forEach(btn => {
        btn.addEventListener('click', () => {
          const found = cachedColleges.find(c => c.id === btn.dataset.id);
          if (found) openEditModal(found);
        });
      });

      tbody.querySelectorAll('.btn-add-admin').forEach(btn => {
        btn.addEventListener('click', () => {
          document.getElementById('admin-college-id').value = btn.dataset.id;
          document.getElementById('admin-college-label').textContent = `Creating College Admin for: ${btn.dataset.name}`;
          openModal('create-admin-modal');
        });
      });

      tbody.querySelectorAll('.btn-toggle-status').forEach(btn => {
        btn.addEventListener('click', async () => {
          const targetStatus = btn.dataset.status;
          const isSuspend = targetStatus === 'suspended';
          const ok = await confirmSensitiveAction(
            isSuspend ? 'Suspend College?' : 'Activate College?',
            isSuspend
              ? `Suspending "${btn.dataset.name}" will immediately block all its College Admins and Staff from signing in or using the platform.`
              : `Activate "${btn.dataset.name}" so its College Admins and Staff can resume operations?`,
            isSuspend ? 'Suspend College' : 'Activate College',
            isSuspend
          );
          if (!ok) return;

          try {
            await window.Api.updateCollege(btn.dataset.id, { status: targetStatus });
            window.Ui.showToast(`College status updated to ${targetStatus}.`, 'success');
            await loadColleges();
          } catch (err) {
            window.Ui.showAlert('sa-alert', err.message || 'Failed to update college status.', 'error');
          }
        });
      });
    } catch (err) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Unable to load colleges.</td></tr>';
      window.Ui.showAlert('sa-alert', err.message || 'Failed to fetch colleges.', 'error');
    }
  }

  statusFilter?.addEventListener('change', loadColleges);
  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadColleges, 250);
  });

  document.getElementById('create-college-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('create-college-submit');
    window.Ui.setButtonLoading(submitBtn, true, 'Creating…');
    try {
      await window.Api.createCollege({
        name: document.getElementById('college-name').value.trim(),
        slug: document.getElementById('college-slug').value.trim() || undefined,
        code: document.getElementById('college-code').value.trim() || undefined,
        timezone: document.getElementById('college-timezone').value.trim() || 'Asia/Kolkata',
        contactEmail: document.getElementById('college-email').value.trim() || undefined,
        contactPhone: document.getElementById('college-phone').value.trim() || undefined,
        address: document.getElementById('college-address').value.trim() || undefined
      });
      e.target.reset();
      closeModal('create-college-modal');
      window.Ui.showToast('College created successfully.', 'success');
      await loadColleges();
    } catch (err) {
      window.Ui.showAlert('sa-alert', err.message || 'Failed to create college.', 'error');
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });

  document.getElementById('edit-college-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('edit-college-submit');
    const collegeId = document.getElementById('edit-college-id').value;
    window.Ui.setButtonLoading(submitBtn, true, 'Saving…');
    try {
      await window.Api.updateCollege(collegeId, {
        name: document.getElementById('edit-college-name').value.trim(),
        code: document.getElementById('edit-college-code').value.trim(),
        timezone: document.getElementById('edit-college-timezone').value.trim() || 'Asia/Kolkata',
        contactEmail: document.getElementById('edit-college-email').value.trim(),
        contactPhone: document.getElementById('edit-college-phone').value.trim(),
        address: document.getElementById('edit-college-address').value.trim()
      });
      closeModal('edit-college-modal');
      window.Ui.showToast('College updated successfully.', 'success');
      await loadColleges();
    } catch (err) {
      window.Ui.showAlert('sa-alert', err.message || 'Failed to update college.', 'error');
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });

  document.getElementById('create-admin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('create-admin-submit');
    const collegeId = document.getElementById('admin-college-id').value;
    window.Ui.setButtonLoading(submitBtn, true, 'Creating…');
    try {
      await window.Api.createCollegeAdmin(collegeId, {
        fullName: document.getElementById('admin-full-name').value.trim(),
        email: document.getElementById('admin-email').value.trim(),
        password: document.getElementById('admin-password').value
      });
      e.target.reset();
      closeModal('create-admin-modal');
      window.Ui.showToast('College Admin provisioned successfully.', 'success');
      await loadColleges();
    } catch (err) {
      window.Ui.showAlert('sa-alert', err.message || 'Failed to create College Admin.', 'error');
    } finally {
      window.Ui.setButtonLoading(submitBtn, false);
    }
  });

  await loadColleges();
});
