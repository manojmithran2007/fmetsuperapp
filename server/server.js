const express = require('express');
const cors = require('cors');
const path = require('path');
const env = require('./config/env');
const healthRoutes = require('./routes/health.routes');
const authRoutes = require('./routes/auth.routes');
const adminRoutes = require('./routes/admin.routes');
const staffRoutes = require('./routes/staff.routes');
const superAdminRoutes = require('./routes/super-admin.routes');
const studentPortalRoutes = require('./routes/student-portal.routes');
const { errorHandler, notFoundHandler } = require('./middleware/error.middleware');
const { securityHeaders } = require('./middleware/security.middleware');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security & Parsing Middlewares
app.use(securityHeaders);
app.use(cors({
  origin(origin, callback) {
    // Allow same-origin / non-browser requests with no Origin header
    if (!origin) return callback(null, true);
    if (env.CORS_ORIGINS.length === 0) return callback(null, false);
    if (env.CORS_ORIGINS.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Serve frontend static files from /client with proper PWA headers
const clientPath = path.join(__dirname, '../client');
app.use(express.static(clientPath, {
  extensions: ['html'],
  setHeaders(res, filePath) {
    if (filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
    } else if (filePath.endsWith('manifest.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    }
  }
}));

// API Routes
app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/student', studentPortalRoutes);

// Fallback to serve index.html for root or handle 404s for API
app.get('/', (req, res) => {
  res.sendFile(path.join(clientPath, 'index.html'));
});

// 404 Handler for API
app.use(['/api/*', '/api'], notFoundHandler);

// Centralized Error Handler
app.use(errorHandler);

// Start Server locally if run directly (preserves npm start / dev and prevents EADDRINUSE in serverless)
if (require.main === module) {
  const server = app.listen(env.PORT, () => {
    console.log('================================================================');
    console.log(`  COLLEGE BUS MANAGEMENT PLATFORM - PRODUCTION SERVER`);
    console.log(`  Running on: http://localhost:${env.PORT}`);
    console.log(`  Health API: http://localhost:${env.PORT}/api/health`);
    console.log(`  Supabase:   ${env.isConfigured ? 'CONNECTED' : 'WAITING FOR CREDENTIALS IN .env'}`);
    console.log('================================================================');
  });
}

module.exports = app;
