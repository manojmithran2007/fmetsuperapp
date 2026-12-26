/**
 * Student Portal Controller (student-dashboard.html)
 */

document.addEventListener('DOMContentLoaded', async () => {
  const profile = await window.Guards.protectStudentPage();
  if (!profile) return;

  document.getElementById('student-logout-btn')?.addEventListener('click', () => window.Auth.logout());
  document.getElementById('refresh-attendance-btn')?.addEventListener('click', loadStudentPortal);
  document.getElementById('student-trip-filter')?.addEventListener('change', loadStudentPortal);

  async function loadStudentPortal() {
    window.Ui.hideAlert('student-alert');
    const tbody = document.getElementById('student-attendance-tbody');
    const passEl = document.getElementById('stu-pass-details');
    const tripFilter = document.getElementById('student-trip-filter')?.value || 'all';
    const esc = window.Ui.escapeHtml;

    try {
      const [meRes, attRes] = await Promise.all([
        window.Api.getStudentMe(),
        window.Api.getStudentAttendance({ tripType: tripFilter })
      ]);

      const prof = meRes.profile || profile;
      document.getElementById('student-name').textContent = prof.fullName || 'Student Dashboard';
      document.getElementById('student-meta').textContent = prof.email || '';

      const collegeBadge = document.getElementById('student-college-badge');
      if (collegeBadge && prof.collegeName) {
        collegeBadge.textContent = prof.collegeName;
        collegeBadge.style.display = 'inline-flex';
      }

      if (!meRes.linked || !meRes.student) {
        window.Ui.showAlert(
          'student-alert',
          meRes.message || 'Your account is not yet linked to a bus roster record. Please contact your College Admin.',
          'warning'
        );
        passEl.textContent = 'No bus assignment linked yet.';
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: var(--spacing-6);">No attendance records available.</td></tr>';
        return;
      }

      const stu = meRes.student;
      document.getElementById('stu-bus-number').textContent = stu.bus?.busNumber || 'Unassigned';
      document.getElementById('stu-seat-number').textContent = stu.seatNumber ?? '—';

      passEl.innerHTML = `
        <div style="display: grid; gap: var(--spacing-2);">
          <div><strong>Roll Number:</strong> ${esc(stu.rollNumber)}</div>
          <div><strong>Assigned Bus:</strong> ${esc(stu.bus ? `${stu.bus.busNumber} (${stu.bus.routeName})` : 'Not assigned to a bus')}</div>
          <div><strong>Seat Number:</strong> ${esc(stu.seatNumber != null ? String(stu.seatNumber) : 'Not assigned')}</div>
        </div>
      `;

      const summary = attRes.summary || { present: 0, absent: 0 };
      document.getElementById('stu-present-count').textContent = summary.present ?? 0;
      document.getElementById('stu-absent-count').textContent = summary.absent ?? 0;

      const records = attRes.attendance || [];
      if (records.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: var(--spacing-6);">No attendance records recorded yet.</td></tr>';
        return;
      }

      tbody.innerHTML = records.map(r => {
        const badge = r.status === 'present' ? 'badge-success' : 'badge-error';
        const tripBadge = r.tripType === 'morning' ? 'badge-primary' : (r.tripType === 'evening' ? 'badge-warning' : 'badge-neutral');
        return `
          <tr>
            <td>${esc(r.date)}</td>
            <td><span class="badge ${tripBadge}">${esc(r.tripType || 'legacy')}</span></td>
            <td><strong>${esc(r.busNumber)}</strong></td>
            <td>${esc(r.routeName)}</td>
            <td><span class="badge ${badge}">${esc(r.status)}</span></td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      window.Ui.showAlert('student-alert', err.message || 'Failed to load student portal data.', 'error');
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: var(--spacing-6);">Unable to load attendance.</td></tr>';
    }
  }

  await loadStudentPortal();
});
