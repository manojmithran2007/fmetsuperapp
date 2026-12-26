/**
 * Super Admin Routes (/api/super-admin/*)
 * Platform-wide college management restricted strictly to super_admin role.
 */

const express = require('express');
const router = express.Router();

const superAdminController = require('../controllers/super-admin.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { requireSuperAdmin } = require('../middleware/role.middleware');

router.use(requireAuth, requireSuperAdmin);

router.get('/colleges', superAdminController.handleListColleges);
router.post('/colleges', superAdminController.handleCreateCollege);
router.get('/colleges/:id', superAdminController.handleGetCollegeDetails);
router.put('/colleges/:id', superAdminController.handleUpdateCollege);
router.post('/colleges/:id/admins', superAdminController.handleCreateCollegeAdmin);

module.exports = router;
