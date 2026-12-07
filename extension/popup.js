const DEFAULT_BASE_URL = 'http://localhost:3000';
let currentBaseUrl = DEFAULT_BASE_URL;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRp(amount) {
  return 'Rp' + Number(amount || 0).toLocaleString('id-ID');
}

function normalizeBaseUrl(raw) {
  return String(raw || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
}

async function getStoredBaseUrl() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['baseUrl'], (res) => {
      resolve(normalizeBaseUrl(res.baseUrl || DEFAULT_BASE_URL));
    });
  });
}

async function saveBaseUrl(url) {
  const normalized = normalizeBaseUrl(url);
  currentBaseUrl = normalized;
  return new Promise((resolve) => {
    chrome.storage.local.set({ baseUrl: normalized }, () => resolve(normalized));
  });
}

function setBadge(online, label) {
  const badge = document.getElementById('server-badge');
  badge.className = `badge ${online ? 'badge-online' : 'badge-offline'}`;
  badge.textContent = label;
  chrome.runtime.sendMessage({ type: 'SET_BADGE', online }, () => {
    void chrome.runtime.lastError;
  });
}

async function fetchJsonWithTiming(url) {
  const start = performance.now();
  const res = await fetch(url);
  const elapsedMs = Math.round(performance.now() - start);
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, elapsedMs, data };
}

async function loadOverview() {
  const catalogEl = document.getElementById('catalog-list');
  const promoEl = document.getElementById('promo-list');
  const latencyEl = document.getElementById('api-latency');

  try {
    const res = await fetchJsonWithTiming(`${currentBaseUrl}/api/bootstrap`);
    if (!res.ok) {
      throw new Error(res.data.error || `HTTP ${res.status}`);
    }

    setBadge(true, 'Online');
    latencyEl.textContent = `${res.elapsedMs} ms`;

    const catalog = Array.isArray(res.data.catalog) ? res.data.catalog : [];
    if (!catalog.length) {
      catalogEl.innerHTML = '<div class="muted">Katalog kosong.</div>';
    } else {
      const rows = [];
      for (const product of catalog) {
        if (product.variants && product.variants.length) {
          for (const v of product.variants) {
            const low = Number(v.stock_qty) <= Number(v.min_stock_alert || 10);
            rows.push(`
              <div class="item-row">
                <div>
                  <strong>${escapeHtml(product.name)}</strong>
                  <div class="muted">${escapeHtml(v.name)} • ${formatRp(product.base_price)}</div>
                </div>
                <span class="stock-pill ${low ? 'stock-low' : ''}">Stok: ${Number(v.stock_qty)}</span>
              </div>
            `);
          }
        } else {
          rows.push(`
            <div class="item-row">
              <div>
                <strong>${escapeHtml(product.name)}</strong>
                <div class="muted">${formatRp(product.base_price)}</div>
              </div>
              <span class="stock-pill">Bundling</span>
            </div>
          `);
        }
      }
      catalogEl.innerHTML = rows.join('');
    }

    const promos = Array.isArray(res.data.promotions) ? res.data.promotions : [];
    if (!promos.length) {
      promoEl.innerHTML = '<div class="muted">Tidak ada promo aktif.</div>';
    } else {
      promoEl.innerHTML = promos
        .map(
          (p) => `
          <div class="item-row">
            <div>
              <strong>${escapeHtml(p.code)}</strong>
              <div class="muted">${escapeHtml(p.title)}</div>
            </div>
            <span class="stock-pill">${
              p.discount_type === 'percent'
                ? `${Number(p.discount_value)}%`
                : formatRp(p.discount_value)
            }</span>
          </div>
        `
        )
        .join('');
    }
  } catch (err) {
    setBadge(false, 'Offline');
    latencyEl.textContent = '';
    catalogEl.innerHTML = `
      <div class="error-box">
        Server belum aktif di <strong>${escapeHtml(currentBaseUrl)}</strong>.<br />
        Jalankan <code>npm start</code> atau tekan <strong>F5</strong> di IDE.<br />
        <span class="muted">Detail: ${escapeHtml(err.message)}</span>
      </div>
    `;
    promoEl.innerHTML = '<div class="muted">-</div>';
  }
}

async function inspectActiveTab() {
  const inspectorEl = document.getElementById('tab-inspector');
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) {
      inspectorEl.textContent = 'Tab aktif tidak tersedia.';
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_DEBUG_INFO' }, (resp) => {
      if (chrome.runtime.lastError || !resp) {
        inspectorEl.innerHTML = `
          <div class="muted">
            Tab aktif bukan halaman KETELA KITA (${escapeHtml(tab.url || '-')}).<br />
            Buka <strong>${escapeHtml(currentBaseUrl)}</strong> untuk memakai Page Inspector.
          </div>
        `;
        return;
      }

      inspectorEl.innerHTML = `
        <div class="stack">
          <div><strong>Route:</strong> ${escapeHtml(resp.pathname)}</div>
          <div><strong>Title:</strong> ${escapeHtml(resp.title)}</div>
          <div><strong>Keranjang:</strong> ${Number(resp.cartCount)} pcs (${Number(resp.cartLines)} baris)</div>
          <div><strong>DOM:</strong> ${Number(resp.formsCount)} form, ${Number(resp.imagesCount)} gambar</div>
          <div><strong>Overlay:</strong> ${resp.overlayActive ? 'Aktif' : 'Nonaktif'}</div>
        </div>
      `;
    });
  });
}

async function toggleActiveTabOverlay() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) return;
    chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_DEBUG_OVERLAY' }, () => {
      void chrome.runtime.lastError;
      inspectActiveTab();
    });
  });
}

async function runApiCheck() {
  const resultEl = document.getElementById('api-check-result');
  resultEl.innerHTML = '<div class="muted">Menguji endpoint...</div>';
  const endpoints = ['/api/bootstrap', '/api/products'];
  const rows = [];

  for (const ep of endpoints) {
    try {
      const start = performance.now();
      const res = await fetch(`${currentBaseUrl}${ep}`);
      const ms = Math.round(performance.now() - start);
      rows.push(`
        <div class="item-row">
          <span>${escapeHtml(ep)}</span>
          <span class="stock-pill ${res.ok ? '' : 'stock-low'}">${res.status} (${ms} ms)</span>
        </div>
      `);
    } catch {
      rows.push(`
        <div class="item-row">
          <span>${escapeHtml(ep)}</span>
          <span class="stock-pill stock-low">ERR</span>
        </div>
      `);
    }
  }
  resultEl.innerHTML = `<div class="stack">${rows.join('')}</div>`;
}

function setupTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.tab-panel');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab');
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      panels.forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
      if (target === 'debug') {
        inspectActiveTab();
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  currentBaseUrl = await getStoredBaseUrl();
  document.getElementById('base-url-input').value = currentBaseUrl;

  setupTabs();
  loadOverview();

  document.getElementById('btn-refresh').addEventListener('click', loadOverview);

  document.querySelectorAll('.btn-nav').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.getAttribute('data-path') || '/';
      chrome.tabs.create({ url: `${currentBaseUrl}${route}` });
    });
  });

  document.getElementById('url-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saved = await saveBaseUrl(document.getElementById('base-url-input').value);
    document.getElementById('base-url-input').value = saved;
    loadOverview();
  });

  document.getElementById('btn-inspect-tab').addEventListener('click', inspectActiveTab);
  document.getElementById('btn-toggle-overlay').addEventListener('click', toggleActiveTabOverlay);
  document.getElementById('btn-ping-api').addEventListener('click', runApiCheck);

  document.querySelectorAll('.btn-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy') || '';
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = 'OK!';
        setTimeout(() => {
          btn.textContent = orig;
        }, 900);
      } catch {
        // Clipboard may fail if unfocused
      }
    });
  });
});