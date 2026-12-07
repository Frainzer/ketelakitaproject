(function () {
  const THEME_KEY = 'kk_theme';
  const CART_KEY = 'kk_cart_v1';

  const state = {
    user: null,
    csrfToken: null,
    branding: {
      brand_name: 'KETELA KITA',
      brand_subtitle: 'Ketela Mustofa & Teri',
      brand_logo: '',
    },
  };
  let deferredInstallPrompt = null;

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRp(amount) {
    return 'Rp' + Math.round(Number(amount || 0)).toLocaleString('id-ID');
  }

  function formatPaymentMethod(method) {
    if (method === 'transfer_bank') return 'Transfer Bank';
    if (method === 'qris') return 'QRIS';
    if (method === 'cod') return 'Cash on Delivery (COD)';
    if (method === 'bayar_langsung') return 'Bayar Langsung';
    return method || '-';
  }

  function getTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch (_) {
      return 'light';
    }
  }

  function updateThemeToggleLabels(theme) {
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      const variant = btn.getAttribute('data-theme-variant');
      if (variant === 'sidebar') {
        btn.textContent = theme === 'dark' ? 'Mode Terang' : 'Mode Gelap';
      } else {
        btn.textContent = theme === 'dark' ? 'Terang' : 'Gelap';
      }
    });
  }

  function applyTheme(theme) {
    const mode = theme === 'dark' ? 'dark' : 'light';
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch (_) {}
    if (mode === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.classList.remove('dark');
    }
    const metaTheme = document.getElementById('kk-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', mode === 'dark' ? '#150E0A' : '#F6F2EA');
    }
    updateThemeToggleLabels(mode);
    window.dispatchEvent(new CustomEvent('kk:themechange', { detail: { theme: mode } }));
  }

  function toggleTheme() {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
  }

  function bindThemeToggles() {
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      if (btn.dataset.kkThemeBound) return;
      btn.dataset.kkThemeBound = '1';
      btn.addEventListener('click', toggleTheme);
    });
    updateThemeToggleLabels(getTheme());
  }

  function ensureToastRoot() {
    let root = document.getElementById('kk-toast-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'kk-toast-root';
      document.body.appendChild(root);
    }
    return root;
  }

  function toast(message, type = 'info') {
    const root = ensureToastRoot();
    const el = document.createElement('div');
    const colors = {
      success: 'bg-emerald-700 text-white',
      error: 'bg-red-700 text-white',
      warn: 'bg-amber-600 text-white',
      info: 'bg-[#5C3317] text-[#FEF6E4]',
    };
    el.className = `kk-toast ${colors[type] || colors.info}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  async function api(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    let body = options.body;

    if (body && !(body instanceof FormData) && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && state.csrfToken) {
      headers['X-CSRF-Token'] = state.csrfToken;
    }

    let res;
    try {
      res = await fetch(url, {
        method,
        headers,
        body,
        credentials: 'same-origin',
      });
    } catch (_) {
      throw new Error('Tidak dapat terhubung ke server. Pastikan server KETELA KITA sedang berjalan (jalankan-website.bat / npm start).');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request gagal (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function syncSession() {
    try {
      const data = await api('/api/auth/me');
      state.user = data.authenticated ? data.user : null;
      state.csrfToken = data.csrfToken || null;
      return data;
    } catch (_) {
      state.user = null;
      state.csrfToken = null;
      return { authenticated: false, user: null, csrfToken: null };
    }
  }

  function setSession(user, csrfToken) {
    state.user = user || null;
    state.csrfToken = csrfToken || null;
  }

  function renderBrandLogoHtml(branding, size = 36) {
    const name = branding?.brand_name || 'KETELA KITA';
    const logo = branding?.brand_logo || '';
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || 'KK';

    if (logo) {
      return `<img src="${escapeHtml(logo)}" alt="${escapeHtml(name)}" style="width:${size}px;height:${size}px" class="rounded-xl object-cover border border-amber-500/30 shrink-0" onerror="this.outerHTML='<div style=\\'width:${size}px;height:${size}px\\' class=\\'rounded-xl bg-[#EA580C] text-white font-extrabold text-xs flex items-center justify-center shrink-0\\'>${escapeHtml(initials)}</div>'" />`;
    }
    return `<div style="width:${size}px;height:${size}px" class="rounded-xl bg-gradient-to-br from-[#EA580C] to-[#9A3412] text-[#FEF6E4] font-extrabold text-xs flex items-center justify-center shrink-0 shadow-sm">${escapeHtml(initials)}</div>`;
  }

  function applyBranding(settings = {}) {
    state.branding = {
      brand_name: settings.brand_name || state.branding.brand_name || 'KETELA KITA',
      brand_subtitle: settings.brand_subtitle || state.branding.brand_subtitle || 'Ketela Mustofa & Teri',
      brand_logo: settings.brand_logo ?? state.branding.brand_logo ?? '',
    };

    document.querySelectorAll('[data-brand-name]').forEach((el) => {
      el.textContent = state.branding.brand_name;
    });
    document.querySelectorAll('[data-brand-subtitle]').forEach((el) => {
      el.textContent = state.branding.brand_subtitle;
    });
    document.querySelectorAll('[data-brand-logo]').forEach((el) => {
      const size = Number(el.getAttribute('data-brand-logo-size') || 36);
      el.innerHTML = renderBrandLogoHtml(state.branding, size);
    });
  }

  function getCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCart(items) {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(items || []));
    } catch (_) {}
    updateCartBadge();
  }

  function getCartCount() {
    return getCart().reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  }

  function updateCartBadge() {
    const count = getCartCount();
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(count);
      el.classList.toggle('hidden', count === 0);
    });
  }

  function renderNavbar(activePage = 'home') {
    const nav = document.getElementById('kk-navbar');
    if (!nav) return;

    const links = [
      { id: 'home', href: '/', label: 'Beranda' },
      { id: 'katalog', href: '/#katalog', label: 'Katalog' },
      { id: 'promo', href: '/promo', label: 'Promo' },
      { id: 'akun', href: '/akun', label: state.user ? state.user.name.split(' ')[0] : 'Akun' },
    ];
    if (state.user && (state.user.role === 'admin' || state.user.role === 'staff')) {
      links.push({ id: 'admin', href: '/admin', label: 'Admin' });
    }

    const cartBtn =
      activePage === 'home'
        ? `<button type="button" id="nav-cart-btn" onclick="window.openCartDrawer && window.openCartDrawer()" class="relative kk-btn-primary px-3 sm:px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span>Keranjang</span>
            <span data-cart-count class="hidden px-1.5 py-0.5 rounded-full bg-white text-[#EA580C] text-[10px] font-extrabold leading-none">0</span>
          </button>`
        : `<a href="/#katalog" class="kk-btn-primary px-3 sm:px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center shrink-0">Pesan</a>`;

    nav.innerHTML = `
      <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
        <a href="/" class="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div data-brand-logo data-brand-logo-size="34"></div>
          <div class="min-w-0">
            <div data-brand-name class="kk-display font-semibold text-sm sm:text-base text-[#5C3317] leading-tight truncate">${escapeHtml(state.branding.brand_name)}</div>
            <div data-brand-subtitle class="text-[11px] text-stone-500 truncate hidden sm:block">${escapeHtml(state.branding.brand_subtitle)}</div>
          </div>
        </a>

        <div class="hidden md:flex items-center gap-6 text-sm font-semibold">
          ${links
            .map(
              (l) => `<a href="${l.href}" class="${
                activePage === l.id ? 'text-[#EA580C]' : 'text-[#5C3317] hover:text-[#EA580C]'
              } transition">${escapeHtml(l.label)}</a>`
            )
            .join('')}
        </div>

        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button type="button" data-theme-toggle class="kk-btn-glass px-2.5 sm:px-3.5 py-1.5 rounded-full text-xs !min-h-[38px]" aria-label="Ubah tema terang atau gelap">Gelap</button>
          ${cartBtn}
          <button type="button" id="kk-mobile-menu-btn" aria-expanded="false" aria-controls="kk-mobile-menu" aria-label="Buka menu navigasi" class="md:hidden kk-btn-glass w-9 h-9 !min-h-[38px] rounded-full flex items-center justify-center text-sm font-bold">☰</button>
        </div>
      </div>

      <div id="kk-mobile-menu" class="hidden md:hidden border-t border-[#EAD8BD] px-3 py-2.5 grid grid-cols-2 gap-2 text-xs font-bold">
        ${links
          .map(
            (l) => `<a href="${l.href}" class="px-3 py-2.5 rounded-xl flex items-center justify-between ${
              activePage === l.id
                ? 'bg-[#EA580C] text-white'
                : 'kk-glass-subtle text-[#5C3317]'
            }">${escapeHtml(l.label)}</a>`
          )
          .join('')}
        <button type="button" id="kk-install-app-btn" class="${deferredInstallPrompt ? '' : 'hidden'} col-span-2 px-3 py-2.5 rounded-xl bg-[#5C3317] text-[#FEF6E4] text-xs font-bold text-center">
          + Install Aplikasi di Perangkat
        </button>
      </div>
    `;

    const menuBtn = document.getElementById('kk-mobile-menu-btn');
    const mobileMenu = document.getElementById('kk-mobile-menu');
    if (menuBtn && mobileMenu) {
      menuBtn.addEventListener('click', () => {
        const isHidden = mobileMenu.classList.toggle('hidden');
        menuBtn.setAttribute('aria-expanded', String(!isHidden));
        menuBtn.textContent = isHidden ? '☰' : '✕';
      });
      mobileMenu.querySelectorAll('a').forEach((a) => {
        a.addEventListener('click', () => {
          mobileMenu.classList.add('hidden');
          menuBtn.setAttribute('aria-expanded', 'false');
          menuBtn.textContent = '☰';
        });
      });
    }

    applyBranding(state.branding);
    bindThemeToggles();
    updateCartBadge();
    const installBtn = document.getElementById('kk-install-app-btn');
    if (installBtn) {
      installBtn.addEventListener('click', promptInstall);
    }
  }

  function statusBadge(status) {
    const map = {
      'Selesai': 'bg-emerald-100 text-emerald-800',
      'Berhasil': 'bg-emerald-100 text-emerald-800',
      'Diproses': 'bg-blue-100 text-blue-800',
      'Siap Diambil': 'bg-indigo-100 text-indigo-800',
      'Menunggu Verifikasi': 'bg-amber-100 text-amber-800',
      'Menunggu Pembayaran': 'bg-orange-100 text-orange-800',
      'Pesanan Baru': 'bg-amber-100 text-amber-800',
      'Belum Dibayar': 'bg-stone-200 text-stone-700',
      'Dibatalkan': 'bg-red-100 text-red-700',
      'Ditolak': 'bg-red-100 text-red-700',
    };
    const cls = map[status] || 'bg-stone-200 text-stone-700';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${cls}">${escapeHtml(status)}</span>`;
  }

  function refreshReveals() {
    document.querySelectorAll('.kk-reveal').forEach((el) => {
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    });
  }

  function updateInstallButtons() {
    const btn = document.getElementById('kk-install-app-btn');
    if (btn) btn.classList.toggle('hidden', !deferredInstallPrompt);
  }

  async function promptInstall() {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch (_) {}
    deferredInstallPrompt = null;
    updateInstallButtons();
    return true;
  }

  function registerPwa() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallButtons();
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallButtons();
    });
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }
  }

  registerPwa();

  document.addEventListener('DOMContentLoaded', () => {
    bindThemeToggles();
  });

  window.KK = {
    state,
    escapeHtml,
    formatRp,
    formatPaymentMethod,
    getTheme,
    applyTheme,
    toggleTheme,
    bindThemeToggles,
    toast,
    api,
    syncSession,
    setSession,
    applyBranding,
    renderBrandLogoHtml,
    getCart,
    saveCart,
    getCartCount,
    updateCartBadge,
    renderNavbar,
    statusBadge,
    refreshReveals,
    promptInstall,
  };
})();
