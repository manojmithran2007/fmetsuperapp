/**
 * Student Portal Routes (/api/student/*)
 * Strictly restricted to authenticated students within their own college.
 */

const express = require('express');
const router = express.Router();

const { requireAuth } = require('../middleware/auth.middleware');
const { requireStudent, requireTenant } = require('../middleware/role.middleware');
const {
  handleGetStudentMe,
  handleGetStudentAttendance
} = require('../controllers/student-portal.controller');

router.use(requireAuth, requireStudent, requireTenant);

router.get('/me', handleGetStudentMe);
router.get('/attendance', handleGetStudentAttendance);

module.exports = router;
