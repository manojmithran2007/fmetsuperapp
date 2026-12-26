/**
 * Phase 5 PWA Manifest, Service Worker, Security & Static Serving Tests (node --test)
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const clientDir = path.resolve(__dirname, '../../client');

// Stub supabase so server.js boots cleanly without live credentials
const supabaseConfigPath = require.resolve('../config/supabase');
require.cache[supabaseConfigPath] = {
  id: supabaseConfigPath,
  filename: supabaseConfigPath,
  loaded: true,
  exports: { supabaseAdmin: null, supabaseClient: null, isConfigured: false }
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

describe('Phase 5 PWA Foundation & Security', () => {
  it('manifest.webmanifest is valid, uses existing design tokens, and all icon files exist', () => {
    const manifestPath = path.join(clientDir, 'manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/index.html');
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.theme_color, '#cc112b');
    assert.equal(manifest.background_color, '#f8fafc');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

    const sizes = manifest.icons.map(i => i.sizes);
    assert.ok(sizes.includes('192x192'));
    assert.ok(sizes.includes('512x512'));

    for (const icon of manifest.icons) {
      const iconFile = path.join(clientDir, icon.src.replace(/^\//, ''));
      assert.ok(fs.existsSync(iconFile), `Missing icon file: ${icon.src}`);
      if (icon.type === 'image/png') {
        const header = fs.readFileSync(iconFile).subarray(0, 4);
        assert.deepEqual([...header], [0x89, 0x50, 0x4e, 0x47], `${icon.src} must be a valid PNG`);
      }
    }
  });

  it('sw.js never caches /api/* or non-GET requests and handles logout cache cleanup', () => {
    const sw = fs.readFileSync(path.join(clientDir, 'sw.js'), 'utf8');
    assert.ok(sw.includes("url.pathname.startsWith('/api/')"));
    assert.ok(sw.includes("request.method !== 'GET'"));
    assert.ok(sw.includes('CLEAR_USER_CACHE'));
    assert.ok(sw.includes('SKIP_WAITING'));
    assert.ok(sw.includes('/offline.html'));
  });

  it('All HTML pages reference manifest.webmanifest, theme-color, and pwa.js', () => {
    const htmlFiles = fs.readdirSync(clientDir).filter(f => f.endsWith('.html'));
    assert.ok(htmlFiles.length >= 16);
    for (const file of htmlFiles) {
      const html = fs.readFileSync(path.join(clientDir, file), 'utf8');
      assert.ok(html.includes('/manifest.webmanifest'), `${file} missing manifest link`);
      assert.ok(html.includes('name="theme-color" content="#cc112b"'), `${file} missing theme-color`);
      if (file !== 'offline.html') {
        assert.ok(html.includes('js/pwa.js'), `${file} missing js/pwa.js`);
      }
    }
  });

  it('Express serves manifest.webmanifest, sw.js, icons, and offline.html with proper headers', async () => {
    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.ok((manifestRes.headers.get('content-type') || '').includes('manifest+json'));

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.ok((swRes.headers.get('cache-control') || '').includes('no-cache'));
    assert.equal(swRes.headers.get('service-worker-allowed'), '/');

    const iconRes = await fetch(`${baseUrl}/icons/icon-192.png`);
    assert.equal(iconRes.status, 200);

    const offlineRes = await fetch(`${baseUrl}/offline.html`);
    assert.equal(offlineRes.status, 200);
  });
});
