/**
 * PWA Lifecycle, Offline Indicator, Safe Update Prompt & Install Helper
 */

(function initPwa() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  let deferredPrompt = null;
  let swRegistration = null;
  let refreshing = false;

  // 1. Offline / Online Status Banner
  function updateNetworkBanner(showOnlineToast = false) {
    let banner = document.getElementById('pwa-offline-banner');
    if (!navigator.onLine) {
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'pwa-offline-banner';
        banner.setAttribute('role', 'status');
        banner.style.cssText = [
          'background: var(--color-warning-light)',
          'color: var(--color-warning-dark)',
          'border-bottom: 1px solid var(--color-warning-border)',
          'padding: var(--spacing-2) var(--spacing-4)',
          'font-size: var(--font-size-xs)',
          'font-weight: var(--font-weight-medium)',
          'text-align: center'
        ].join(';');
        banner.textContent = 'Offline mode: Live fleet, attendance, and roster changes require an internet connection.';
        document.body.prepend(banner);
      }
    } else {
      if (banner) banner.remove();
      if (showOnlineToast && window.Ui?.showToast) {
        window.Ui.showToast('Internet connection restored.', 'success');
      }
    }
  }

  window.addEventListener('offline', () => updateNetworkBanner(false));
  window.addEventListener('online', () => updateNetworkBanner(true));

  // 2. Service Worker Update Banner
  function showUpdateBanner(worker) {
    if (!worker || document.getElementById('pwa-update-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'pwa-update-banner';
    bar.setAttribute('role', 'status');
    bar.style.cssText = [
      'position: fixed',
      'bottom: var(--spacing-4)',
      'right: var(--spacing-4)',
      'z-index: 9998',
      'background: var(--color-secondary-900)',
      'color: #ffffff',
      'padding: var(--spacing-3) var(--spacing-4)',
      'border-radius: var(--radius-lg)',
      'box-shadow: var(--shadow-lg)',
      'display: flex',
      'align-items: center',
      'gap: var(--spacing-3)',
      'font-size: var(--font-size-sm)',
      'max-width: calc(100vw - var(--spacing-8))'
    ].join(';');

    const label = document.createElement('span');
    label.textContent = 'A new version of Bus Transit is ready.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-sm';
    btn.textContent = 'Update Now';
    btn.addEventListener('click', () => {
      worker.postMessage({ type: 'SKIP_WAITING' });
      bar.remove();
    });

    bar.appendChild(label);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  // 3. Non-Intrusive Install Prompt (Android Chrome / Desktop + iOS Safari guidance)
  function isIosSafari() {
    const ua = window.navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua);
    const isStandalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
    const isSafari = /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
    return isIos && isSafari && !isStandalone;
  }

  function showInstallBanner(mode) {
    if (sessionStorage.getItem('pwa_install_dismissed') === '1') return;
    if (document.getElementById('pwa-install-banner')) return;
    if (window.matchMedia('(display-mode: standalone)').matches) return;

    const bar = document.createElement('div');
    bar.id = 'pwa-install-banner';
    bar.style.cssText = [
      'position: fixed',
      'bottom: var(--spacing-4)',
      'left: var(--spacing-4)',
      'z-index: 9997',
      'background: #ffffff',
      'color: var(--color-neutral-900)',
      'border: 1px solid var(--color-neutral-200)',
      'border-left: 4px solid var(--color-primary-600)',
      'padding: var(--spacing-3) var(--spacing-4)',
      'border-radius: var(--radius-lg)',
      'box-shadow: var(--shadow-lg)',
      'display: flex',
      'align-items: center',
      'gap: var(--spacing-3)',
      'font-size: var(--font-size-xs)',
      'max-width: min(380px, calc(100vw - var(--spacing-8)))'
    ].join(';');

    const text = document.createElement('span');
    text.style.flex = '1';
    if (mode === 'ios') {
      text.textContent = 'Install Bus Transit: tap Share and choose "Add to Home Screen".';
    } else {
      text.textContent = 'Install Bus Transit for faster mobile access.';
    }
    bar.appendChild(text);

    if (mode === 'prompt' && deferredPrompt) {
      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.className = 'btn btn-primary btn-sm';
      installBtn.textContent = 'Install';
      installBtn.addEventListener('click', async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice.catch(() => {});
        deferredPrompt = null;
        bar.remove();
      });
      bar.appendChild(installBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close-btn';
    closeBtn.setAttribute('aria-label', 'Dismiss install prompt');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      sessionStorage.setItem('pwa_install_dismissed', '1');
      bar.remove();
    });
    bar.appendChild(closeBtn);

    document.body.appendChild(bar);
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    showInstallBanner('prompt');
  });

  // 4. Register Service Worker on DOM ready
  document.addEventListener('DOMContentLoaded', () => {
    updateNetworkBanner(false);

    if (isIosSafari()) {
      showInstallBanner('ios');
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      navigator.serviceWorker.register('/sw.js', { scope: '/' })
        .then((reg) => {
          swRegistration = reg;
          if (reg.waiting) {
            showUpdateBanner(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateBanner(newWorker);
              }
            });
          });
        })
        .catch((err) => {
          console.warn('[PWA] Service Worker registration skipped:', err.message);
        });
    }
  });

  window.Pwa = {
    clearUserCache() {
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_USER_CACHE' });
      }
      return swRegistration;
    }
  };
})();
