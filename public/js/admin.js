(function () {
  let activeTab = 'overview';
  let overviewChart = null;
  let biChart = null;
  let reviewFilter = 'all';
  let cachedProducts = [];
  let cachedReviews = [];
  let cachedAdvantages = [];
  let cachedAdvMeta = {};
  let cachedPaymentMethods = [];
  let cachedTeamAccounts = [];

  async function init() {
    KK.bindThemeToggles();
    bindLoginForm();
    bindSidebarNav();
    bindLogout();

    const [brandRes, sessRes] = await Promise.allSettled([
      KK.api('/api/branding'),
      KK.syncSession(),
    ]);
    if (brandRes.status === 'fulfilled') {
      KK.applyBranding(brandRes.value);
    }

    const sess = sessRes.status === 'fulfilled' ? sessRes.value : { authenticated: false };
    if (sess.authenticated && (sess.user.role === 'admin' || sess.user.role === 'staff')) {
      showShell(sess.user);
    } else {
      showGate();
    }
  }

  function showGate() {
    document.getElementById('admin-login-gate').classList.remove('hidden');
    document.getElementById('admin-shell').classList.add('hidden');
  }

  function showShell(user) {
    document.getElementById('admin-login-gate').classList.add('hidden');
    document.getElementById('admin-shell').classList.remove('hidden');

    document.getElementById('admin-user-name').textContent = user.name;
    document.getElementById('admin-role-badge').textContent =
      user.role === 'admin' ? 'Mode Admin (Akses Penuh)' : 'Staf Operasional';

    document.querySelectorAll('[data-admin-only="1"]').forEach((el) => {
      el.classList.toggle('hidden', user.role !== 'admin');
    });

    switchTab('overview');
  }

  function bindLoginForm() {
    const form = document.getElementById('admin-login-form');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await KK.api('/api/auth/login', {
          method: 'POST',
          body: {
            email: document.getElementById('adm-email').value.trim(),
            password: document.getElementById('adm-password').value,
          },
        });
        if (res.user.role !== 'admin' && res.user.role !== 'staff') {
          await KK.api('/api/auth/logout', { method: 'POST' }).catch(() => {});
          KK.setSession(null, null);
          KK.toast('Akun ini bukan akun Admin atau Staf Operasional.', 'error');
          return;
        }
        KK.setSession(res.user, res.csrfToken);
        form.reset();
        KK.toast(`Selamat datang, ${res.user.name}!`, 'success');
        showShell(res.user);
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  function bindLogout() {
    const btn = document.getElementById('admin-logout-btn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      try {
        await KK.api('/api/auth/logout', { method: 'POST' });
      } catch (_) {}
      KK.setSession(null, null);
      document.getElementById('admin-login-form')?.reset();
      KK.toast('Anda telah keluar dari Dashboard Admin.', 'info');
      showGate();
    });
  }

  function bindSidebarNav() {
    document.querySelectorAll('.adm-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-tab');
        if (tab) switchTab(tab);
      });
    });
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.adm-tab').forEach((btn) => {
      const isActive = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('bg-[#EA580C]', isActive);
      btn.classList.toggle('text-white', isActive);
      btn.classList.toggle('hover:bg-white/10', !isActive);
    });
    document.querySelectorAll('.adm-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== `tab-${tab}`);
    });
    loadTab(tab);
  }

  async function loadTab(tab) {
    const loaders = {
      overview: loadOverview,
      orders: loadOrders,
      inventory: loadInventory,
      customers: loadCustomers,
      reviews: loadReviews,
      advantages: loadAdvantages,
      hero: loadHero,
      branding: loadBranding,
      contact: loadContact,
      products: loadProducts,
      promotions: loadPromotions,
      reports: loadReports,
      payments: loadPayments,
      team: loadTeamAccounts,
      settings: loadSettings,
    };
    const fn = loaders[tab];
    if (fn) {
      try {
        await fn();
      } catch (err) {
        KK.toast(err.message || 'Gagal memuat data.', 'error');
      }
    }
  }

  // ===========================================================================
  // 1. OVERVIEW
  // ===========================================================================
  async function loadOverview() {
    const panel = document.getElementById('tab-overview');
    const data = await KK.api('/api/admin/overview');
    const s = data.summary || {};
    const c = data.counts || {};

    panel.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span class="kk-kicker">Dashboard Operasional</span>
          <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Ringkasan Bisnis</h1>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" onclick="window.__admSwitch('advantages')" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px]">Kelola Keunggulan</button>
          <button type="button" onclick="window.__admSwitch('reviews')" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px]">Kelola Ulasan (${c.featured_reviews || 0} di Beranda)</button>
          ${KK.state.user?.role === 'admin' ? `<button type="button" onclick="window.__admSwitch('products')" class="kk-btn-primary px-4 py-2 rounded-full text-xs !min-h-[38px]">Kelola Produk</button>` : ''}
        </div>
      </div>

      <div class="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500 font-semibold">Pendapatan Terbayar</div>
          <div class="kk-price text-2xl font-extrabold text-[#EA580C] mt-1.5">${KK.formatRp(s.gross_revenue)}</div>
          <div class="text-[11px] text-stone-500 mt-1">${s.paid_orders || 0} pesanan lunas</div>
        </div>
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500 font-semibold">Estimasi Laba Bersih</div>
          <div class="kk-price text-2xl font-extrabold text-emerald-600 mt-1.5">${KK.formatRp(s.net_profit)}</div>
          <div class="text-[11px] text-stone-500 mt-1">Biaya: ${KK.formatRp(s.total_expenses)}</div>
        </div>
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500 font-semibold">Menunggu Verifikasi</div>
          <div class="kk-stat-num text-2xl font-extrabold text-amber-600 mt-1.5">${s.pending_verifications || 0}</div>
          <div class="text-[11px] text-stone-500 mt-1">Total ${s.total_orders || 0} pesanan</div>
        </div>
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500 font-semibold">Ulasan &amp; Pelanggan</div>
          <div class="kk-stat-num text-2xl font-extrabold text-[#5C3317] mt-1.5">${c.customers || 0} <span class="text-sm font-semibold text-stone-500">Pelanggan</span></div>
          <div class="text-[11px] text-stone-500 mt-1">${c.pending_reviews || 0} ulasan pending • ${c.featured_reviews || 0} tampil beranda</div>
        </div>
      </div>

      <div class="grid lg:grid-cols-12 gap-5">
        <div class="lg:col-span-8 kk-card p-5">
          <h2 class="text-lg font-medium text-[#5C3317] mb-3">Tren Pendapatan Harian</h2>
          <div class="h-64"><canvas id="adm-overview-chart"></canvas></div>
        </div>
        <div class="lg:col-span-4 kk-card p-5 space-y-3">
          <h2 class="text-lg font-medium text-[#5C3317]">Peringatan Stok Menipis</h2>
          ${
            (data.low_stock || []).length
              ? data.low_stock
                  .map(
                    (i) => `
                <div class="p-3 rounded-xl bg-red-50 border border-red-200/40 text-xs flex justify-between items-center">
                  <div><strong>${KK.escapeHtml(i.product_name)}</strong><div class="opacity-80">${KK.escapeHtml(i.variant_name)}</div></div>
                  <span class="font-extrabold">Sisa ${i.stock_qty}</span>
                </div>`
                  )
                  .join('')
              : '<div class="text-xs text-stone-500">Semua stok varian dalam kondisi aman.</div>'
          }
        </div>
      </div>

      <div class="kk-card p-5">
        <h2 class="text-lg font-medium text-[#5C3317] mb-3">Pesanan Terbaru</h2>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead>
              <tr class="border-b border-[#F3E5CE] text-stone-500">
                <th class="py-2 pr-3">Kode</th>
                <th class="py-2 pr-3">Pelanggan</th>
                <th class="py-2 pr-3">Total</th>
                <th class="py-2 pr-3">Pembayaran</th>
                <th class="py-2 pr-3">Status</th>
                <th class="py-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#F3E5CE]">
              ${(data.recent_orders || [])
                .map(
                  (o) => `
                <tr>
                  <td class="py-2.5 pr-3 font-bold">${KK.escapeHtml(o.order_code)}</td>
                  <td class="py-2.5 pr-3">${KK.escapeHtml(o.customer_name)}</td>
                  <td class="py-2.5 pr-3 kk-price font-semibold">${KK.formatRp(o.total_amount)}</td>
                  <td class="py-2.5 pr-3">${KK.statusBadge(o.payment_status)}</td>
                  <td class="py-2.5 pr-3">${KK.statusBadge(o.order_status)}</td>
                  <td class="py-2.5 text-right">
                    <button type="button" onclick="window.__admOpenOrder(${o.id})" class="text-[#EA580C] font-bold hover:underline">Detail</button>
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const canvas = document.getElementById('adm-overview-chart');
    if (canvas && window.Chart) {
      if (overviewChart) overviewChart.destroy();
      const trend = data.trend || [];
      overviewChart = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: trend.map((t) => t.bucket),
          datasets: [
            {
              label: 'Pendapatan (Rp)',
              data: trend.map((t) => Number(t.revenue || 0)),
              backgroundColor: 'rgba(234, 88, 12, 0.78)',
              borderRadius: 8,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
        },
      });
    }
  }

  // ===========================================================================
  // 2. ORDERS & PAYMENTS
  // ===========================================================================
  async function loadOrders() {
    const panel = document.getElementById('tab-orders');
    const data = await KK.api('/api/admin/orders');
    const orders = data.orders || [];

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Operasional</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Pesanan &amp; Verifikasi Pembayaran</h1>
      </div>
      <div class="kk-card p-5 overflow-x-auto">
        <table class="w-full text-xs text-left">
          <thead>
            <tr class="border-b border-[#F3E5CE] text-stone-500">
              <th class="py-2 pr-3">Kode</th>
              <th class="py-2 pr-3">Tanggal</th>
              <th class="py-2 pr-3">Pelanggan</th>
              <th class="py-2 pr-3">Total</th>
              <th class="py-2 pr-3">Metode</th>
              <th class="py-2 pr-3">Bayar</th>
              <th class="py-2 pr-3">Status Pesanan</th>
              <th class="py-2 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#F3E5CE]">
            ${orders
              .map(
                (o) => `
              <tr>
                <td class="py-3 pr-3 font-bold">${KK.escapeHtml(o.order_code)} ${o.is_simulated ? '<span class="text-[10px] text-amber-600">(Demo)</span>' : ''}</td>
                <td class="py-3 pr-3 text-stone-500">${KK.escapeHtml(o.created_at)}</td>
                <td class="py-3 pr-3">
                  <div class="font-semibold">${KK.escapeHtml(o.customer_name)}</div>
                  <div class="text-[11px] text-stone-500">${KK.escapeHtml(o.customer_whatsapp)}</div>
                </td>
                <td class="py-3 pr-3 kk-price font-bold">${KK.formatRp(o.total_amount)}</td>
                <td class="py-3 pr-3">${KK.escapeHtml(KK.formatPaymentMethod(o.payment_method))}</td>
                <td class="py-3 pr-3">${KK.statusBadge(o.payment_status)}</td>
                <td class="py-3 pr-3">
                  <select onchange="window.__admChangeOrderStatus(${o.id}, this.value)" class="px-2 py-1 rounded-lg border border-stone-300 text-xs">
                    ${['Pesanan Baru', 'Menunggu Pembayaran', 'Diproses', 'Siap Diambil', 'Selesai', 'Dibatalkan']
                      .map((st) => `<option value="${st}" ${o.order_status === st ? 'selected' : ''}>${st}</option>`)
                      .join('')}
                  </select>
                </td>
                <td class="py-3 text-right">
                  <button type="button" onclick="window.__admOpenOrder(${o.id})" class="kk-btn-glass px-3 py-1 rounded-full text-xs !min-h-[30px]">Detail</button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  window.__admChangeOrderStatus = async function (orderId, orderStatus) {
    try {
      await KK.api(`/api/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        body: { order_status: orderStatus },
      });
      KK.toast(`Status pesanan diubah menjadi ${orderStatus}.`, 'success');
      loadOrders();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admOpenOrder = async function (orderId) {
    try {
      const { order } = await KK.api(`/api/admin/orders/${orderId}`);
      const modal = document.getElementById('adm-order-modal');
      const body = document.getElementById('adm-order-modal-body');
      body.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pr-10">
            <div>
              <h3 class="kk-display text-xl text-[#5C3317]">${KK.escapeHtml(order.order_code)}</h3>
              <div class="text-xs text-stone-500">${KK.escapeHtml(order.created_at)}</div>
            </div>
            <div class="flex gap-2">
              ${KK.statusBadge(order.payment_status)}
              ${KK.statusBadge(order.order_status)}
            </div>
          </div>

          <div class="p-4 rounded-2xl kk-glass-subtle text-xs space-y-1">
            <div><strong>Pelanggan:</strong> ${KK.escapeHtml(order.customer_name)} (${KK.escapeHtml(order.customer_whatsapp)})</div>
            <div><strong>Metode Bayar:</strong> ${KK.escapeHtml(KK.formatPaymentMethod(order.payment_method))}</div>
            <div><strong>Pengiriman:</strong> ${order.delivery_method === 'delivery' ? 'Kirim' : 'Ambil Langsung'} — ${KK.escapeHtml(order.delivery_address)}</div>
            ${order.notes ? `<div><strong>Catatan:</strong> ${KK.escapeHtml(order.notes)}</div>` : ''}
          </div>

          <div class="space-y-2 text-xs">
            <div class="font-bold text-[#5C3317]">Daftar Item</div>
            ${(order.items || [])
              .map(
                (it) => `
              <div class="flex justify-between py-1.5 border-b border-[#F3E5CE]">
                <span>${it.quantity}x <strong>${KK.escapeHtml(it.item_name)}</strong> (${KK.escapeHtml(it.variant_summary)})</span>
                <span class="kk-price font-semibold">${KK.formatRp(it.subtotal)}</span>
              </div>`
              )
              .join('')}
            <div class="flex justify-between pt-2 font-bold text-sm text-[#EA580C]">
              <span>Total Bayar</span>
              <span class="kk-price">${KK.formatRp(order.total_amount)}</span>
            </div>
          </div>

          ${
            order.payment_method === 'cod'
              ? `<div class="p-3 rounded-xl border border-[#F3E5CE] text-xs text-stone-600">
                  Pembayaran <strong>Cash on Delivery (COD)</strong> dilakukan secara tunai saat pesanan diterima pelanggan (tidak menggunakan bukti transfer).
                </div>`
              : `<div class="space-y-2">
                  <div class="text-xs font-bold text-[#5C3317]">Bukti Pembayaran (${(order.proofs || []).length})</div>
                  ${
                    (order.proofs || []).length
                      ? order.proofs
                          .map(
                            (p) => `
                        <div class="p-3 rounded-xl border border-[#F3E5CE] space-y-2 text-xs">
                          <div>Pengirim: <strong>${KK.escapeHtml(p.sender_name || '-')}</strong> • ${KK.escapeHtml(p.uploaded_at)}</div>
                          ${p.transfer_note ? `<div class="text-stone-500">${KK.escapeHtml(p.transfer_note)}</div>` : ''}
                          <img src="${KK.escapeHtml(p.file_path)}" alt="Bukti bayar" class="max-h-56 rounded-xl border border-[#F3E5CE]" />
                        </div>`
                          )
                          .join('')
                      : '<div class="text-xs text-stone-500">Belum ada bukti pembayaran diunggah.</div>'
                  }
                </div>`
          }

          ${
            order.payment_status !== 'Berhasil' && order.order_status !== 'Dibatalkan'
              ? `<div class="flex flex-wrap gap-2 pt-2 border-t border-[#F3E5CE]">
                  <button type="button" onclick="window.__admVerifyPay(${order.id}, 'approve')" class="kk-btn-primary px-5 py-2 rounded-full text-xs !min-h-[38px]">${order.payment_method === 'cod' ? 'Konfirmasi Tunai COD Diterima' : 'Setujui Pembayaran'}</button>
                  <button type="button" onclick="window.__admVerifyPay(${order.id}, 'reject')" class="px-5 py-2 rounded-full bg-red-700 hover:bg-red-800 text-white text-xs font-bold">${order.payment_method === 'cod' ? 'Tandai Pembayaran Ditolak' : 'Tolak Pembayaran'}</button>
                </div>`
              : ''
          }
        </div>
      `;
      modal.classList.remove('hidden');
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admVerifyPay = async function (orderId, action) {
    try {
      const reason = action === 'reject' ? prompt('Alasan penolakan (opsional):') || '' : '';
      await KK.api(`/api/admin/orders/${orderId}/verify-payment`, {
        method: 'POST',
        body: { action, rejection_reason: reason },
      });
      KK.toast(action === 'approve' ? 'Pembayaran disetujui!' : 'Pembayaran ditolak.', 'success');
      document.getElementById('adm-order-modal').classList.add('hidden');
      loadTab(activeTab);
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 3. INVENTORY
  // ===========================================================================
  async function loadInventory() {
    const panel = document.getElementById('tab-inventory');
    const data = await KK.api('/api/admin/inventory');

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Gudang &amp; Stok</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Stok &amp; Inventaris</h1>
      </div>
      <div class="grid md:grid-cols-2 gap-4">
        ${(data.items || [])
          .map(
            (it) => `
          <div class="kk-card p-5 space-y-3">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="font-bold text-[#5C3317]">${KK.escapeHtml(it.product_name)} — ${KK.escapeHtml(it.variant_name)}</div>
                <div class="text-xs text-stone-500">SKU: ${KK.escapeHtml(it.sku)} • Alert min: ${it.min_stock_alert}</div>
              </div>
              <span class="px-3 py-1 rounded-full text-xs font-extrabold ${it.stock_qty <= it.min_stock_alert ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-800'}">Stok: ${it.stock_qty}</span>
            </div>
            <form class="inv-adjust-form flex flex-wrap gap-2 items-center" data-vid="${it.variant_id}">
              <select name="change_type" class="px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs">
                <option value="restock">+ Restock</option>
                <option value="manual_out">- Keluar Manual</option>
                <option value="adjustment">Penyesuaian (+/-)</option>
              </select>
              <input type="number" name="qty_change" value="10" required class="w-20 px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs" />
              <input type="text" name="note" placeholder="Catatan..." class="flex-1 min-w-[120px] px-2.5 py-1.5 rounded-lg border border-stone-300 text-xs" />
              <button type="submit" class="kk-btn-primary px-4 py-1.5 rounded-full text-xs !min-h-[34px]">Simpan</button>
            </form>
          </div>`
          )
          .join('')}
      </div>

      <div class="kk-card p-5">
        <h2 class="text-lg font-medium text-[#5C3317] mb-3">Riwayat Mutasi Stok</h2>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead>
              <tr class="border-b border-[#F3E5CE] text-stone-500">
                <th class="py-2 pr-3">Waktu</th>
                <th class="py-2 pr-3">Produk / Varian</th>
                <th class="py-2 pr-3">Tipe</th>
                <th class="py-2 pr-3">Perubahan</th>
                <th class="py-2 pr-3">Stok</th>
                <th class="py-2">Catatan</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#F3E5CE]">
              ${(data.logs || [])
                .map(
                  (l) => `
                <tr>
                  <td class="py-2 pr-3 text-stone-500">${KK.escapeHtml(l.created_at)}</td>
                  <td class="py-2 pr-3 font-semibold">${KK.escapeHtml(l.product_name)} (${KK.escapeHtml(l.variant_name)})</td>
                  <td class="py-2 pr-3">${KK.escapeHtml(l.change_type)}</td>
                  <td class="py-2 pr-3 font-bold ${l.qty_change >= 0 ? 'text-emerald-600' : 'text-red-600'}">${l.qty_change >= 0 ? '+' : ''}${l.qty_change}</td>
                  <td class="py-2 pr-3">${l.stock_before} → <strong>${l.stock_after}</strong></td>
                  <td class="py-2 text-stone-500">${KK.escapeHtml(l.note || '-')}</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    panel.querySelectorAll('.inv-adjust-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const vid = Number(form.dataset.vid);
        const fd = new FormData(form);
        try {
          await KK.api(`/api/admin/inventory/${vid}/adjust`, {
            method: 'POST',
            body: {
              change_type: fd.get('change_type'),
              qty_change: Number(fd.get('qty_change')),
              note: fd.get('note') || 'Penyesuaian stok',
            },
          });
          KK.toast('Stok berhasil diperbarui.', 'success');
          loadInventory();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });
  }

  // ===========================================================================
  // 4. CUSTOMERS CRM
  // ===========================================================================
  async function loadCustomers() {
    const panel = document.getElementById('tab-customers');
    const data = await KK.api('/api/admin/customers');
    panel.innerHTML = `
      <div>
        <span class="kk-kicker">CRM</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Data Pelanggan</h1>
      </div>
      <div class="kk-card p-5 overflow-x-auto">
        <table class="w-full text-xs text-left">
          <thead>
            <tr class="border-b border-[#F3E5CE] text-stone-500">
              <th class="py-2 pr-3">Nama</th>
              <th class="py-2 pr-3">WhatsApp</th>
              <th class="py-2 pr-3">Total Order</th>
              <th class="py-2 pr-3">Total Belanja</th>
              <th class="py-2 pr-3">Alamat &amp; Catatan</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#F3E5CE]">
            ${(data.customers || [])
              .map(
                (c) => `
              <tr>
                <td class="py-3 pr-3 font-bold">${KK.escapeHtml(c.name)}</td>
                <td class="py-3 pr-3">
                  <a href="https://wa.me/${KK.escapeHtml(c.whatsapp)}" target="_blank" class="text-emerald-600 font-semibold hover:underline">${KK.escapeHtml(c.whatsapp)}</a>
                </td>
                <td class="py-3 pr-3 font-semibold">${c.total_orders}x</td>
                <td class="py-3 pr-3 kk-price font-bold text-[#EA580C]">${KK.formatRp(c.total_spent)}</td>
                <td class="py-3 pr-3 text-stone-500">
                  <div>${KK.escapeHtml(c.address || '-')}</div>
                  ${c.notes ? `<div class="italic mt-0.5">${KK.escapeHtml(c.notes)}</div>` : ''}
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // ===========================================================================
  // 5. REVIEWS — FULL CRUD + PILIH ULASAN TERBAIK UNTUK BERANDA
  // ===========================================================================
  async function loadReviews() {
    const data = await KK.api('/api/admin/reviews');
    cachedReviews = data.reviews || [];
    cachedProducts = data.products || [];
    renderReviewsPanel();
  }

  function renderReviewsPanel(editingReview = null) {
    const panel = document.getElementById('tab-reviews');
    const totalCount = cachedReviews.length;
    const featuredCount = cachedReviews.filter((r) => r.is_approved && r.is_featured).length;
    const pendingCount = cachedReviews.filter((r) => !r.is_approved).length;
    const goodCount = cachedReviews.filter((r) => Number(r.rating) >= 4).length;

    const filtered = cachedReviews.filter((r) => {
      if (reviewFilter === 'featured') return Boolean(r.is_approved && r.is_featured);
      if (reviewFilter === 'pending') return !r.is_approved;
      if (reviewFilter === 'good') return Number(r.rating) >= 4;
      return true;
    });

    const prodOpts = cachedProducts
      .map(
        (p) =>
          `<option value="${p.id}" ${editingReview && Number(editingReview.product_id) === Number(p.id) ? 'selected' : ''}>${KK.escapeHtml(p.name)}</option>`
      )
      .join('');

    const isEdit = Boolean(editingReview);

    panel.innerHTML = `
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span class="kk-kicker">05 — Ulasan Pelanggan (CRUD Penuh)</span>
          <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Kelola Ulasan &amp; Testimoni Beranda</h1>
          <p class="text-xs text-stone-500 mt-1">Tambah, edit, hapus, dan pilih ulasan terbaik (rating tinggi/bagus) untuk ditampilkan di bagian <strong>Kata Pelanggan</strong> di beranda.</p>
        </div>
        <a href="/#testimoni" target="_blank" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center">Lihat di Beranda ↗</a>
      </div>

      <!-- Create / Edit Review Form -->
      <div class="kk-card p-5 sm:p-6">
        <div class="flex items-center justify-between gap-2 mb-4">
          <h2 class="text-lg font-medium text-[#5C3317]">${isEdit ? `Edit Ulasan #${editingReview.id}` : 'Tambah Ulasan Pelanggan Baru'}</h2>
          ${isEdit ? `<button type="button" id="rev-cancel-edit" class="text-xs font-bold text-stone-500 hover:underline">Batal Edit</button>` : ''}
        </div>
        <form id="rev-crud-form" class="grid sm:grid-cols-2 gap-4">
          <input type="hidden" name="id" value="${isEdit ? editingReview.id : ''}" />
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Nama Pelanggan *</label>
            <input type="text" name="customer_name" required value="${isEdit ? KK.escapeHtml(editingReview.customer_name) : ''}" placeholder="Contoh: Siti Aminah" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Produk yang Diulas *</label>
            <select name="product_id" required class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              ${prodOpts}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Rating (1–5 Bintang) *</label>
            <select name="rating" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              ${[5, 4, 3, 2, 1]
                .map(
                  (r) =>
                    `<option value="${r}" ${(isEdit ? Number(editingReview.rating) : 5) === r ? 'selected' : ''}>Rating ${r} / 5 ${r >= 4 ? '(Bagus / Baik)' : ''}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="flex flex-wrap items-center gap-5 pt-5">
            <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" name="is_approved" ${!isEdit || editingReview.is_approved ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
              <span>Disetujui</span>
            </label>
            <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" name="is_featured" ${!isEdit || editingReview.is_featured ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
              <span>Tampilkan di Beranda (Ulasan Pilihan)</span>
            </label>
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Komentar / Isi Ulasan *</label>
            <textarea name="comment" rows="3" required placeholder="Tulis ulasan pelanggan..." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">${isEdit ? KK.escapeHtml(editingReview.comment) : ''}</textarea>
          </div>
          <div class="sm:col-span-2 flex flex-wrap gap-2">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">${isEdit ? 'Simpan Perubahan Ulasan' : '+ Tambah Ulasan'}</button>
            ${isEdit ? `<button type="button" id="rev-cancel-edit-2" class="kk-btn-glass px-5 py-2.5 rounded-full text-xs">Batal</button>` : ''}
          </div>
        </form>
      </div>

      <!-- Filter Tabs -->
      <div class="flex flex-wrap gap-2">
        ${[
          ['all', `Semua (${totalCount})`],
          ['featured', `Tampil di Beranda (${featuredCount})`],
          ['good', `Ulasan Bagus 4–5★ (${goodCount})`],
          ['pending', `Menunggu Moderasi (${pendingCount})`],
        ]
          .map(
            ([key, label]) => `
          <button type="button" data-rev-filter="${key}" class="px-4 py-2 rounded-full text-xs font-bold transition ${
              reviewFilter === key ? 'bg-[#EA580C] text-white' : 'kk-btn-glass !min-h-[36px]'
            }">${label}</button>`
          )
          .join('')}
      </div>

      <!-- Review Cards List -->
      <div class="grid md:grid-cols-2 gap-4">
        ${
          filtered.length
            ? filtered
                .map(
                  (r) => `
              <div class="kk-card p-5 flex flex-col justify-between gap-4">
                <div>
                  <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <span class="text-xs font-extrabold text-[#EA580C]">Rating ${r.rating} / 5</span>
                    <span class="px-3 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-[#5C3317]">${KK.escapeHtml(r.product_name)}</span>
                  </div>
                  <p class="text-sm leading-relaxed text-[#5C3317]">"${KK.escapeHtml(r.comment)}"</p>
                  <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                    <strong class="text-[#5C3317]">${KK.escapeHtml(r.customer_name)}</strong>
                    <span>${r.order_code ? `Order: ${KK.escapeHtml(r.order_code)}` : 'Input Admin'} • ${KK.escapeHtml(r.created_at)}</span>
                  </div>
                </div>

                <div class="pt-3 border-t border-[#F3E5CE] flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap gap-1.5">
                    ${
                      r.is_approved && r.is_featured
                        ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">★ Tampil di Beranda</span>'
                        : r.is_approved
                        ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800">Disetujui (Disembunyikan)</span>'
                        : '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">Pending</span>'
                    }
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    <button type="button" onclick="window.__admToggleFeaturedRev(${r.id}, ${r.is_approved && r.is_featured ? 'false' : 'true'})"
                      class="px-3 py-1.5 rounded-lg text-[11px] font-bold ${
                        r.is_approved && r.is_featured
                          ? 'bg-stone-200 text-stone-700 hover:bg-stone-300'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }">
                      ${r.is_approved && r.is_featured ? 'Sembunyikan' : 'Tampilkan di Beranda'}
                    </button>
                    <button type="button" onclick="window.__admEditRev(${r.id})" class="px-3 py-1.5 rounded-lg bg-amber-500/20 text-[#EA580C] hover:bg-amber-500/30 text-[11px] font-bold">Edit</button>
                    <button type="button" onclick="window.__admDeleteRev(${r.id})" class="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold">Hapus</button>
                  </div>
                </div>
              </div>`
                )
                .join('')
            : '<div class="md:col-span-2 kk-card p-6 text-center text-xs text-stone-500">Belum ada ulasan pada filter ini.</div>'
        }
      </div>
    `;

    panel.querySelectorAll('[data-rev-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        reviewFilter = btn.getAttribute('data-rev-filter');
        renderReviewsPanel(editingReview);
      });
    });

    const cancelBtns = [document.getElementById('rev-cancel-edit'), document.getElementById('rev-cancel-edit-2')];
    cancelBtns.forEach((b) => b && b.addEventListener('click', () => renderReviewsPanel(null)));

    document.getElementById('rev-crud-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const id = fd.get('id');
      const payload = {
        customer_name: fd.get('customer_name'),
        product_id: Number(fd.get('product_id')),
        rating: Number(fd.get('rating')),
        comment: fd.get('comment'),
        is_approved: fd.get('is_approved') === 'on',
        is_featured: fd.get('is_featured') === 'on',
      };
      try {
        if (id) {
          const res = await KK.api(`/api/admin/reviews/${id}`, { method: 'PATCH', body: payload });
          cachedReviews = res.reviews || cachedReviews;
          KK.toast('Ulasan berhasil diperbarui!', 'success');
        } else {
          const res = await KK.api('/api/admin/reviews', { method: 'POST', body: payload });
          cachedReviews = res.reviews || cachedReviews;
          KK.toast('Ulasan baru berhasil ditambahkan!', 'success');
        }
        renderReviewsPanel(null);
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admEditRev = function (id) {
    const target = cachedReviews.find((r) => r.id === id);
    if (!target) return;
    renderReviewsPanel(target);
    document.getElementById('tab-reviews').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.__admToggleFeaturedRev = async function (id, showOnHome) {
    try {
      const res = await KK.api(`/api/admin/reviews/${id}/moderate`, {
        method: 'PATCH',
        body: { is_approved: true, is_featured: showOnHome },
      });
      cachedReviews = res.reviews || cachedReviews;
      KK.toast(showOnHome ? 'Ulasan ditampilkan di Beranda!' : 'Ulasan disembunyikan dari Beranda.', 'success');
      renderReviewsPanel(null);
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admDeleteRev = async function (id) {
    if (!confirm('Hapus ulasan ini secara permanen?')) return;
    try {
      const res = await KK.api(`/api/admin/reviews/${id}`, { method: 'DELETE' });
      cachedReviews = res.reviews || cachedReviews;
      KK.toast('Ulasan berhasil dihapus.', 'success');
      renderReviewsPanel(null);
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 6. PRODUCT ADVANTAGES ("Keunggulan Produk Kami") — FULL CRUD
  // ===========================================================================
  async function loadAdvantages() {
    const data = await KK.api('/api/admin/advantages');
    cachedAdvantages = data.advantages || [];
    cachedAdvMeta = data.meta || {};
    renderAdvantagesPanel(null);
  }

  function renderAdvantagesPanel(editingAdv = null) {
    const panel = document.getElementById('tab-advantages');
    const isEdit = Boolean(editingAdv);

    panel.innerHTML = `
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span class="kk-kicker">03 — Standar Kualitas (CRUD Penuh)</span>
          <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Kelola Keunggulan Produk</h1>
          <p class="text-xs text-stone-500 mt-1">Tambah, edit, atur urutan, atau hapus poin <strong>Keunggulan Produk Kami</strong> yang tampil di halaman beranda.</p>
        </div>
        <a href="/#keunggulan" target="_blank" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center">Lihat di Beranda ↗</a>
      </div>

      <!-- Edit Section Header -->
      <div class="kk-card p-5 sm:p-6">
        <h2 class="text-lg font-medium text-[#5C3317] mb-3">Judul &amp; Deskripsi Seksi Beranda</h2>
        <form id="adv-meta-form" class="grid sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Label Kecil (Kicker)</label>
            <input type="text" name="kicker" value="${KK.escapeHtml(cachedAdvMeta.kicker || '03 — Standar Kualitas')}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Judul Utama *</label>
            <input type="text" name="title" required value="${KK.escapeHtml(cachedAdvMeta.title || 'Keunggulan Produk Kami')}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Subjudul / Pengantar</label>
            <textarea name="subtitle" rows="2" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">${KK.escapeHtml(cachedAdvMeta.subtitle || '')}</textarea>
          </div>
          <div class="sm:col-span-2">
            <button type="submit" class="kk-btn-brown px-5 py-2.5 rounded-full text-xs !min-h-[40px]">Simpan Judul Seksi</button>
          </div>
        </form>
      </div>

      <!-- Create / Edit Advantage Item Form -->
      <div class="kk-card p-5 sm:p-6">
        <div class="flex items-center justify-between gap-2 mb-4">
          <h2 class="text-lg font-medium text-[#5C3317]">${isEdit ? `Edit Poin Keunggulan #${editingAdv.id}` : 'Tambah Poin Keunggulan Baru'}</h2>
          ${isEdit ? `<button type="button" id="adv-cancel-edit" class="text-xs font-bold text-stone-500 hover:underline">Batal Edit</button>` : ''}
        </div>
        <form id="adv-crud-form" class="grid sm:grid-cols-3 gap-4">
          <input type="hidden" name="id" value="${isEdit ? editingAdv.id : ''}" />
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Kategori / Label Kanan</label>
            <input type="text" name="badge" value="${isEdit ? KK.escapeHtml(editingAdv.badge) : ''}" placeholder="Contoh: Tekstur / Komposisi / Nilai" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Judul Keunggulan *</label>
            <input type="text" name="title" required value="${isEdit ? KK.escapeHtml(editingAdv.title) : ''}" placeholder="Contoh: Renyah Tahan Lama" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Urutan Tampil</label>
            <input type="number" name="sort_order" min="0" value="${isEdit ? Number(editingAdv.sort_order) : cachedAdvantages.length + 1}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-3">
            <label class="block text-xs font-bold text-[#5C3317] mb-1">Deskripsi Keunggulan *</label>
            <textarea name="description" rows="2" required placeholder="Jelaskan keunggulan produk..." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">${isEdit ? KK.escapeHtml(editingAdv.description) : ''}</textarea>
          </div>
          <div class="sm:col-span-3 flex flex-wrap items-center justify-between gap-3">
            <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" name="is_active" ${!isEdit || editingAdv.is_active ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
              <span>Tampilkan di halaman beranda</span>
            </label>
            <div class="flex gap-2">
              ${isEdit ? `<button type="button" id="adv-cancel-edit-2" class="kk-btn-glass px-5 py-2.5 rounded-full text-xs">Batal</button>` : ''}
              <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">${isEdit ? 'Simpan Perubahan' : '+ Tambah Keunggulan'}</button>
            </div>
          </div>
        </form>
      </div>

      <!-- Advantages Grid -->
      <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        ${
          cachedAdvantages.length
            ? cachedAdvantages
                .map(
                  (a, idx) => `
              <div class="kk-card p-5 flex flex-col justify-between gap-4 ${a.is_active ? '' : 'opacity-60'}">
                <div>
                  <div class="flex items-center justify-between pb-3 mb-3 border-b border-[#F3E5CE]">
                    <span class="kk-step-index">${String(idx + 1).padStart(2, '0')}</span>
                    <span class="text-[10px] uppercase tracking-[0.14em] text-stone-500 font-semibold">${KK.escapeHtml(a.badge || 'Keunggulan')}</span>
                  </div>
                  <h3 class="font-bold text-[#5C3317] text-base">${KK.escapeHtml(a.title)}</h3>
                  <p class="text-xs text-stone-600 mt-2 leading-relaxed">${KK.escapeHtml(a.description)}</p>
                </div>
                <div class="pt-3 border-t border-[#F3E5CE] flex flex-wrap items-center justify-between gap-2">
                  <span class="text-[11px] font-semibold ${a.is_active ? 'text-emerald-600' : 'text-stone-500'}">${a.is_active ? '● Aktif' : '○ Disembunyikan'} (Urutan ${a.sort_order})</span>
                  <div class="flex gap-1.5">
                    <button type="button" onclick="window.__admEditAdv(${a.id})" class="px-3 py-1 rounded-lg bg-amber-500/20 text-[#EA580C] hover:bg-amber-500/30 text-[11px] font-bold">Edit</button>
                    <button type="button" onclick="window.__admDeleteAdv(${a.id})" class="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold">Hapus</button>
                  </div>
                </div>
              </div>`
                )
                .join('')
            : '<div class="sm:col-span-2 lg:col-span-4 kk-card p-6 text-center text-xs text-stone-500">Belum ada poin keunggulan produk. Tambahkan menggunakan form di atas.</div>'
        }
      </div>
    `;

    const cancelBtns = [document.getElementById('adv-cancel-edit'), document.getElementById('adv-cancel-edit-2')];
    cancelBtns.forEach((b) => b && b.addEventListener('click', () => renderAdvantagesPanel(null)));

    document.getElementById('adv-meta-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await KK.api('/api/admin/advantages-meta', {
          method: 'PUT',
          body: {
            kicker: fd.get('kicker'),
            title: fd.get('title'),
            subtitle: fd.get('subtitle'),
          },
        });
        cachedAdvMeta = res.meta || cachedAdvMeta;
        KK.toast('Judul seksi Keunggulan Produk disimpan!', 'success');
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    document.getElementById('adv-crud-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const id = fd.get('id');
      const payload = {
        badge: fd.get('badge'),
        title: fd.get('title'),
        description: fd.get('description'),
        sort_order: Number(fd.get('sort_order') || 0),
        is_active: fd.get('is_active') === 'on',
      };
      try {
        if (id) {
          const res = await KK.api(`/api/admin/advantages/${id}`, { method: 'PATCH', body: payload });
          cachedAdvantages = res.advantages || cachedAdvantages;
          KK.toast('Keunggulan produk berhasil diperbarui!', 'success');
        } else {
          const res = await KK.api('/api/admin/advantages', { method: 'POST', body: payload });
          cachedAdvantages = res.advantages || cachedAdvantages;
          KK.toast('Keunggulan produk baru ditambahkan!', 'success');
        }
        renderAdvantagesPanel(null);
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admEditAdv = function (id) {
    const target = cachedAdvantages.find((a) => a.id === id);
    if (!target) return;
    renderAdvantagesPanel(target);
    document.getElementById('tab-advantages').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.__admDeleteAdv = async function (id) {
    if (!confirm('Hapus poin keunggulan produk ini?')) return;
    try {
      const res = await KK.api(`/api/admin/advantages/${id}`, { method: 'DELETE' });
      cachedAdvantages = res.advantages || cachedAdvantages;
      KK.toast('Poin keunggulan produk berhasil dihapus.', 'success');
      renderAdvantagesPanel(null);
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 7. HERO IMAGES
  // ===========================================================================
  async function loadHero() {
    const panel = document.getElementById('tab-hero');
    const data = await KK.api('/api/admin/hero-images');
    const cards = data.cards || [];

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Visual Beranda</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Gambar Hero Beranda</h1>
      </div>
      <div class="grid md:grid-cols-2 gap-5">
        ${cards
          .map(
            (c) => `
          <div class="kk-card p-5 space-y-4">
            <div class="font-bold text-sm text-[#5C3317]">Kartu Hero #${c.slot}</div>
            <img src="${KK.escapeHtml(c.image_url)}" alt="${KK.escapeHtml(c.title)}" class="w-full h-56 object-cover rounded-2xl border border-[#F3E5CE]" onerror="this.src='${KK.escapeHtml(c.default_image)}'" />
            <form class="hero-meta-form space-y-2.5" data-slot="${c.slot}">
              <div>
                <label class="block text-xs font-semibold mb-1">Judul Kartu</label>
                <input type="text" name="title" value="${KK.escapeHtml(c.title)}" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold mb-1">Badge</label>
                <input type="text" name="badge" value="${KK.escapeHtml(c.badge)}" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
              </div>
              <button type="submit" class="kk-btn-brown px-4 py-2 rounded-full text-xs !min-h-[38px]">Simpan Teks</button>
            </form>
            <form class="hero-upload-form flex flex-wrap gap-2 items-center pt-3 border-t border-[#F3E5CE]" data-slot="${c.slot}">
              <input type="file" name="image" accept="image/jpeg,image/png,image/webp" required class="text-xs flex-1" />
              <button type="submit" class="kk-btn-primary px-4 py-2 rounded-full text-xs !min-h-[36px]">Unggah Foto</button>
              <button type="button" onclick="window.__admResetHero(${c.slot})" class="px-3 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold">Reset Default</button>
            </form>
          </div>`
          )
          .join('')}
      </div>
    `;

    panel.querySelectorAll('.hero-meta-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const slot = form.dataset.slot;
        const fd = new FormData(form);
        try {
          await KK.api(`/api/admin/hero-images/${slot}`, {
            method: 'PATCH',
            body: { title: fd.get('title'), badge: fd.get('badge') },
          });
          KK.toast(`Teks Kartu Hero #${slot} diperbarui.`, 'success');
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });

    panel.querySelectorAll('.hero-upload-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const slot = form.dataset.slot;
        const fd = new FormData(form);
        try {
          await KK.api(`/api/admin/hero-images/${slot}`, { method: 'POST', body: fd });
          KK.toast(`Gambar Hero #${slot} berhasil diunggah!`, 'success');
          loadHero();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });
  }

  window.__admResetHero = async function (slot) {
    try {
      await KK.api(`/api/admin/hero-images/${slot}`, { method: 'DELETE' });
      KK.toast(`Gambar Hero #${slot} dikembalikan ke default.`, 'success');
      loadHero();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 8. BRANDING
  // ===========================================================================
  async function loadBranding() {
    const panel = document.getElementById('tab-branding');
    const { branding } = await KK.api('/api/admin/branding');

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Identitas Toko</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Logo &amp; Nama Brand</h1>
      </div>
      <div class="grid md:grid-cols-2 gap-5">
        <div class="kk-card p-5 space-y-4">
          <h2 class="text-lg font-medium text-[#5C3317]">Nama &amp; Subjudul Brand</h2>
          <form id="brand-text-form" class="space-y-3">
            <div>
              <label class="block text-xs font-bold mb-1">Nama Brand *</label>
              <input type="text" name="brand_name" required value="${KK.escapeHtml(branding.brand_name)}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Subjudul Brand</label>
              <input type="text" name="brand_subtitle" value="${KK.escapeHtml(branding.brand_subtitle)}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">Simpan Identitas</button>
          </form>
        </div>

        <div class="kk-card p-5 space-y-4">
          <h2 class="text-lg font-medium text-[#5C3317]">Logo Kustom</h2>
          <div class="flex items-center gap-4">
            ${KK.renderBrandLogoHtml(branding, 64)}
            <div class="text-xs text-stone-500">${branding.is_custom_logo ? 'Menggunakan logo kustom.' : 'Menggunakan monogram inisial default.'}</div>
          </div>
          <form id="brand-logo-form" class="space-y-3">
            <input type="file" name="logo" accept="image/jpeg,image/png,image/webp" required class="w-full text-xs" />
            <div class="flex flex-wrap gap-2">
              <button type="submit" class="kk-btn-primary px-5 py-2 rounded-full text-xs !min-h-[38px]">Unggah Logo</button>
              ${branding.is_custom_logo ? `<button type="button" id="brand-logo-reset" class="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold">Hapus Logo</button>` : ''}
            </div>
          </form>
        </div>
      </div>
    `;

    document.getElementById('brand-text-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await KK.api('/api/admin/branding', {
          method: 'PUT',
          body: { brand_name: fd.get('brand_name'), brand_subtitle: fd.get('brand_subtitle') },
        });
        KK.applyBranding(res.branding);
        KK.toast('Nama brand diperbarui!', 'success');
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    document.getElementById('brand-logo-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await KK.api('/api/admin/branding/logo', { method: 'POST', body: fd });
        KK.applyBranding(res.branding);
        KK.toast('Logo berhasil diperbarui!', 'success');
        loadBranding();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    const resetBtn = document.getElementById('brand-logo-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        try {
          const res = await KK.api('/api/admin/branding/logo', { method: 'DELETE' });
          KK.applyBranding(res.branding);
          KK.toast('Logo dikembalikan ke monogram default.', 'success');
          loadBranding();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    }
  }

  // ===========================================================================
  // 9. CONTACT INFO & WHATSAPP
  // ===========================================================================
  async function loadContact() {
    const panel = document.getElementById('tab-contact');
    const { contact } = await KK.api('/api/admin/contact-info');

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Hubungi Kami</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Info Kontak &amp; WhatsApp</h1>
      </div>
      <div class="kk-card p-6">
        <form id="contact-form" class="grid sm:grid-cols-2 gap-4">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Teks Pengantar Kontak</label>
            <textarea name="contact_intro" rows="2" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">${KK.escapeHtml(contact.contact_intro)}</textarea>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Nomor WhatsApp (otomatis format 62...)</label>
            <input type="text" name="whatsapp_number" value="${KK.escapeHtml(contact.whatsapp_number)}" placeholder="081234567890" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Pesan Default WhatsApp</label>
            <input type="text" name="whatsapp_message" value="${KK.escapeHtml(contact.whatsapp_message)}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Lokasi Stand / Alamat</label>
            <input type="text" name="pickup_address" value="${KK.escapeHtml(contact.pickup_address)}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Jam Operasional</label>
            <input type="text" name="operating_hours" value="${KK.escapeHtml(contact.operating_hours)}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Instagram Handle</label>
            <input type="text" name="instagram_handle" value="${KK.escapeHtml(contact.instagram_handle)}" placeholder="@ketelakita.umkm" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Email Kontak</label>
            <input type="email" name="email_contact" value="${KK.escapeHtml(contact.email_contact)}" placeholder="halo@ketelakita.id" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">Simpan Kontak</button>
            <div class="flex flex-wrap gap-1.5">
              <button type="button" onclick="window.__admDelContact('whatsapp_number')" class="px-3 py-1.5 rounded-lg bg-red-600/15 text-red-600 text-xs font-bold">Hapus WA</button>
              <button type="button" onclick="window.__admDelContact('instagram')" class="px-3 py-1.5 rounded-lg bg-red-600/15 text-red-600 text-xs font-bold">Hapus IG</button>
              <button type="button" onclick="window.__admDelContact('email_contact')" class="px-3 py-1.5 rounded-lg bg-red-600/15 text-red-600 text-xs font-bold">Hapus Email</button>
            </div>
          </div>
        </form>
        ${contact.whatsapp_url ? `<div class="mt-4 pt-3 border-t border-[#F3E5CE] text-xs">Link WA aktif: <a href="${KK.escapeHtml(contact.whatsapp_url)}" target="_blank" class="text-emerald-600 font-bold hover:underline break-all">${KK.escapeHtml(contact.whatsapp_url)}</a></div>` : ''}
      </div>
    `;

    document.getElementById('contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await KK.api('/api/admin/contact-info', {
          method: 'PUT',
          body: Object.fromEntries(fd.entries()),
        });
        KK.toast('Informasi kontak berhasil diperbarui!', 'success');
        loadContact();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admDelContact = async function (field) {
    try {
      await KK.api(`/api/admin/contact-info/${field}`, { method: 'DELETE' });
      KK.toast('Field kontak dikosongkan.', 'success');
      loadContact();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 10. PRODUCTS & BUNDLING — FULL CRUD (Admin Only)
  // ===========================================================================
  async function loadProducts() {
    const data = await KK.api('/api/admin/products');
    cachedProducts = data.products || [];
    renderProductsPanel();
  }

  function renderProductsPanel() {
    const panel = document.getElementById('tab-products');
    const singleProducts = cachedProducts.filter((p) => !p.is_bundle);

    panel.innerHTML = `
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span class="kk-kicker">Mode Admin — CRUD Penuh</span>
          <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Kelola Produk, Varian &amp; Bundling</h1>
          <p class="text-xs text-stone-500 mt-1">Tambah produk baru, ubah harga/deskripsi/status, kelola varian &amp; foto produk, atau hapus produk.</p>
        </div>
        <a href="/#katalog" target="_blank" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center">Lihat Katalog ↗</a>
      </div>

      <!-- Create New Product Form -->
      <div class="kk-card p-5 sm:p-6">
        <h2 class="text-lg font-medium text-[#5C3317] mb-4">+ Tambah Produk / Paket Bundling Baru</h2>
        <form id="prod-create-form" class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label class="block text-xs font-bold mb-1">Nama Produk *</label>
            <input type="text" name="name" required placeholder="Contoh: Ketela Balado Keju" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Harga (Rp) *</label>
            <input type="number" name="base_price" min="0" required placeholder="15000" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Tipe Produk</label>
            <select name="is_bundle" id="new-prod-is-bundle" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              <option value="0">Produk Satuan (dengan Varian)</option>
              <option value="1">Paket Bundling</option>
            </select>
          </div>
          <div id="new-prod-single-fields" class="sm:col-span-2 lg:col-span-3 grid sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-bold mb-1">Nama Varian Awal</label>
              <input type="text" name="variant_name" value="Original" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Stok Awal</label>
              <input type="number" name="initial_stock" min="0" value="20" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
          </div>
          <div id="new-prod-bundle-fields" class="hidden sm:col-span-2 lg:col-span-3 grid sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-xs font-bold mb-1">Jumlah Pcs dalam Paket</label>
              <input type="number" name="item_count" min="1" value="3" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Produk Sumber Varian</label>
              <select name="allowed_product_id" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
                ${singleProducts.map((sp) => `<option value="${sp.id}">${KK.escapeHtml(sp.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="sm:col-span-2 lg:col-span-3">
            <label class="block text-xs font-bold mb-1">Deskripsi Produk *</label>
            <textarea name="description" rows="2" required placeholder="Jelaskan rasa, komposisi, dan keunggulan produk..." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm"></textarea>
          </div>
          <div class="sm:col-span-2 lg:col-span-3">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">+ Simpan Produk Baru</button>
          </div>
        </form>
      </div>

      <!-- Existing Products List -->
      <div class="space-y-5">
        ${cachedProducts
          .map(
            (p) => `
          <div class="kk-card p-5 sm:p-6 space-y-5 ${p.is_active ? '' : 'opacity-70'}">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${p.is_bundle ? 'bg-amber-100 text-[#5C3317]' : 'bg-orange-100 text-[#EA580C]'}">
                    ${p.is_bundle ? 'Paket Bundling' : 'Produk Satuan'}
                  </span>
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${p.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-600'}">
                    ${p.is_active ? 'Aktif di Toko' : 'Nonaktif'}
                  </span>
                  ${p.bundle ? `<span class="text-xs font-bold text-emerald-600">Hemat ${KK.formatRp(p.bundle.savings)} (${p.bundle.item_count} pcs)</span>` : ''}
                </div>
                <h3 class="kk-display text-xl text-[#5C3317] mt-1.5">${KK.escapeHtml(p.name)}</h3>
              </div>
              <button type="button" onclick="window.__admDeleteProduct(${p.id}, '${KK.escapeHtml(p.name)}')"
                class="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold">
                Hapus Produk
              </button>
            </div>

            <!-- Edit Product Form -->
            <form class="prod-edit-form grid sm:grid-cols-2 lg:grid-cols-4 gap-3" data-pid="${p.id}">
              <div class="sm:col-span-2">
                <label class="block text-xs font-semibold mb-1">Nama Produk</label>
                <input type="text" name="name" value="${KK.escapeHtml(p.name)}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
              </div>
              <div>
                <label class="block text-xs font-semibold mb-1">Harga (Rp)</label>
                <input type="number" name="base_price" value="${Number(p.base_price)}" min="0" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
              </div>
              ${
                p.is_bundle && p.bundle
                  ? `<div>
                      <label class="block text-xs font-semibold mb-1">Jumlah Item Paket</label>
                      <input type="number" name="item_count" value="${Number(p.bundle.item_count)}" min="1" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                    </div>`
                  : `<div class="flex items-end gap-4 pb-2">
                      <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input type="checkbox" name="is_active" ${p.is_active ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
                        <span>Aktif</span>
                      </label>
                      <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input type="checkbox" name="is_featured" ${p.is_featured ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
                        <span>Unggulan</span>
                      </label>
                    </div>`
              }
              <div class="sm:col-span-2 lg:col-span-4">
                <label class="block text-xs font-semibold mb-1">Deskripsi</label>
                <textarea name="description" rows="2" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm">${KK.escapeHtml(p.description)}</textarea>
              </div>
              <div class="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3">
                ${
                  p.is_bundle
                    ? `<label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input type="checkbox" name="is_active" ${p.is_active ? 'checked' : ''} class="w-4 h-4 accent-[#EA580C]" />
                        <span>Paket Aktif di Toko</span>
                      </label>`
                    : '<span></span>'
                }
                <button type="submit" class="kk-btn-primary px-5 py-2 rounded-full text-xs !min-h-[38px]">Simpan Perubahan Produk</button>
              </div>
            </form>

            <!-- Product Variants (for single product) -->
            ${
              !p.is_bundle
                ? `<div class="pt-4 border-t border-[#F3E5CE] space-y-3">
                    <div class="text-xs font-bold text-[#5C3317]">Varian Produk (${(p.variants || []).length})</div>
                    <div class="grid sm:grid-cols-2 gap-2.5">
                      ${(p.variants || [])
                        .map(
                          (v) => `
                        <div class="p-3 rounded-xl kk-glass-subtle flex items-center justify-between gap-2 text-xs">
                          <div>
                            <strong>${KK.escapeHtml(v.name)}</strong>
                            <span class="text-stone-500 ml-1">• Stok: ${v.stock_qty}</span>
                            ${!v.is_active ? '<span class="text-red-500 ml-1">(Nonaktif)</span>' : ''}
                          </div>
                          <div class="flex gap-1.5">
                            <button type="button" onclick="window.__admRenameVariant(${p.id}, ${v.id}, '${KK.escapeHtml(v.name)}')" class="px-2.5 py-1 rounded-lg bg-amber-500/20 text-[#EA580C] font-bold">Edit</button>
                            <button type="button" onclick="window.__admDeleteVariant(${p.id}, ${v.id})" class="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold">Hapus</button>
                          </div>
                        </div>`
                        )
                        .join('')}
                    </div>
                    <form class="var-add-form flex flex-wrap gap-2 items-center" data-pid="${p.id}">
                      <input type="text" name="name" required placeholder="Tambah varian baru (mis. Keju)" class="px-3 py-1.5 rounded-xl border border-stone-300 text-xs flex-1 min-w-[160px]" />
                      <input type="number" name="initial_stock" min="0" value="15" placeholder="Stok" class="w-24 px-3 py-1.5 rounded-xl border border-stone-300 text-xs" />
                      <button type="submit" class="kk-btn-brown px-4 py-1.5 rounded-full text-xs !min-h-[34px]">+ Tambah Varian</button>
                    </form>
                  </div>`
                : ''
            }

            <!-- Product Images -->
            <div class="pt-4 border-t border-[#F3E5CE] space-y-3">
              <div class="text-xs font-bold text-[#5C3317]">Foto Produk (${(p.images || []).length})</div>
              <div class="flex flex-wrap gap-3">
                ${(p.images || [])
                  .map(
                    (img) => `
                  <div class="relative w-24 h-24 rounded-xl overflow-hidden border border-[#F3E5CE]">
                    <img src="${KK.escapeHtml(img.image_url)}" alt="${KK.escapeHtml(img.alt_text || p.name)}" class="w-full h-full object-cover" onerror="this.onerror=null;this.src='${p.is_bundle ? '/images/paket-hemat.jpg' : '/images/ketela-original.jpg'}'" />
                    ${img.is_primary ? '<span class="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-[#EA580C] text-white text-[9px] font-bold">Utama</span>' : ''}
                    <button type="button" onclick="window.__admDeleteProdImg(${p.id}, ${img.id})" class="absolute top-1 right-1 w-6 h-6 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center" title="Hapus foto">✕</button>
                  </div>`
                  )
                  .join('')}
              </div>
              <form class="prod-img-form flex flex-wrap items-center gap-2" data-pid="${p.id}">
                <input type="file" name="image" accept="image/jpeg,image/png,image/webp" required class="text-xs" />
                <button type="submit" class="kk-btn-glass px-4 py-1.5 rounded-full text-xs !min-h-[34px]">Unggah Foto Utama</button>
              </form>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;

    const isBundleSel = document.getElementById('new-prod-is-bundle');
    isBundleSel.addEventListener('change', () => {
      const b = isBundleSel.value === '1';
      document.getElementById('new-prod-single-fields').classList.toggle('hidden', b);
      document.getElementById('new-prod-bundle-fields').classList.toggle('hidden', !b);
    });

    document.getElementById('prod-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const isBundle = fd.get('is_bundle') === '1';
      try {
        const res = await KK.api('/api/admin/products', {
          method: 'POST',
          body: {
            name: fd.get('name'),
            description: fd.get('description'),
            base_price: Number(fd.get('base_price')),
            is_bundle: isBundle,
            variant_name: fd.get('variant_name'),
            initial_stock: Number(fd.get('initial_stock') || 0),
            item_count: Number(fd.get('item_count') || 3),
            allowed_product_id: Number(fd.get('allowed_product_id') || 0),
          },
        });
        cachedProducts = res.products || cachedProducts;
        KK.toast('Produk baru berhasil ditambahkan!', 'success');
        renderProductsPanel();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    panel.querySelectorAll('.prod-edit-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pid = Number(form.dataset.pid);
        const fd = new FormData(form);
        const body = {
          name: fd.get('name'),
          description: fd.get('description'),
          base_price: Number(fd.get('base_price')),
          is_active: fd.get('is_active') === 'on',
        };
        if (form.querySelector('[name="is_featured"]')) {
          body.is_featured = fd.get('is_featured') === 'on';
        }
        if (fd.get('item_count')) {
          body.item_count = Number(fd.get('item_count'));
        }
        try {
          const res = await KK.api(`/api/admin/products/${pid}`, { method: 'PATCH', body });
          cachedProducts = res.products || cachedProducts;
          KK.toast('Produk berhasil diperbarui!', 'success');
          renderProductsPanel();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });

    panel.querySelectorAll('.var-add-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pid = Number(form.dataset.pid);
        const fd = new FormData(form);
        try {
          const res = await KK.api(`/api/admin/products/${pid}/variants`, {
            method: 'POST',
            body: { name: fd.get('name'), initial_stock: Number(fd.get('initial_stock') || 0) },
          });
          cachedProducts = res.products || cachedProducts;
          KK.toast('Varian baru ditambahkan!', 'success');
          renderProductsPanel();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });

    panel.querySelectorAll('.prod-img-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pid = Number(form.dataset.pid);
        const fd = new FormData(form);
        try {
          await KK.api(`/api/admin/products/${pid}/image`, { method: 'POST', body: fd });
          KK.toast('Foto produk berhasil diunggah!', 'success');
          loadProducts();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    });
  }

  window.__admDeleteProduct = async function (pid, name) {
    if (!confirm(`Hapus produk "${name}"? Jika produk sudah memiliki riwayat pesanan, produk akan dinonaktifkan agar laporan transaksi tetap aman.`)) return;
    try {
      const res = await KK.api(`/api/admin/products/${pid}`, { method: 'DELETE' });
      cachedProducts = res.products || cachedProducts;
      KK.toast(res.soft_disabled ? 'Produk dinonaktifkan (punya riwayat transaksi).' : 'Produk berhasil dihapus permanen.', 'success');
      renderProductsPanel();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admRenameVariant = async function (pid, vid, oldName) {
    const newName = prompt('Ubah nama varian:', oldName);
    if (!newName || newName.trim() === oldName) return;
    try {
      const res = await KK.api(`/api/admin/products/${pid}/variants/${vid}`, {
        method: 'PATCH',
        body: { name: newName.trim() },
      });
      cachedProducts = res.products || cachedProducts;
      KK.toast('Nama varian diperbarui.', 'success');
      renderProductsPanel();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admDeleteVariant = async function (pid, vid) {
    if (!confirm('Hapus varian ini?')) return;
    try {
      const res = await KK.api(`/api/admin/products/${pid}/variants/${vid}`, { method: 'DELETE' });
      cachedProducts = res.products || cachedProducts;
      KK.toast(res.soft_disabled ? 'Varian dinonaktifkan.' : 'Varian dihapus.', 'success');
      renderProductsPanel();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admDeleteProdImg = async function (pid, imgId) {
    if (!confirm('Hapus foto produk ini?')) return;
    try {
      await KK.api(`/api/admin/products/${pid}/images/${imgId}`, { method: 'DELETE' });
      KK.toast('Foto produk dihapus.', 'success');
      loadProducts();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 11. PROMOTIONS (Admin Only)
  // ===========================================================================
  async function loadPromotions() {
    const panel = document.getElementById('tab-promotions');
    const data = await KK.api('/api/admin/promotions');
    const promos = data.promotions || [];

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Marketing</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Promosi &amp; Kode Voucher</h1>
      </div>
      <div class="kk-card p-5">
        <h2 class="text-lg font-medium text-[#5C3317] mb-3">+ Tambah Kode Promo</h2>
        <form id="promo-create-form" class="grid sm:grid-cols-3 gap-3">
          <input type="text" name="code" required placeholder="Kode (mis. DISKON20)" class="px-3 py-2 rounded-xl border border-stone-300 text-sm uppercase" />
          <input type="text" name="title" required placeholder="Judul Promo" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <select name="discount_type" class="px-3 py-2 rounded-xl border border-stone-300 text-sm">
            <option value="percent">Persentase (%)</option>
            <option value="fixed">Nominal Tetap (Rp)</option>
          </select>
          <input type="number" name="discount_value" required min="1" placeholder="Nilai Diskon" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <input type="number" name="min_order" min="0" value="0" placeholder="Min. Belanja (Rp)" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <input type="date" name="end_date" value="2027-12-31" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <input type="text" name="description" placeholder="Deskripsi singkat" class="sm:col-span-2 px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <button type="submit" class="kk-btn-primary px-5 py-2 rounded-full text-xs">Simpan Promo</button>
        </form>
      </div>
      <div class="grid md:grid-cols-2 gap-4">
        ${promos
          .map(
            (p) => `
          <div class="kk-card p-5 flex flex-col justify-between gap-3">
            <div>
              <div class="flex items-center justify-between gap-2">
                <code class="px-3 py-1 rounded-lg bg-amber-100 text-[#5C3317] font-extrabold text-xs">${KK.escapeHtml(p.code)}</code>
                <span class="text-xs font-bold ${p.is_active ? 'text-emerald-600' : 'text-stone-400'}">${p.is_active ? 'Aktif' : 'Nonaktif'}</span>
              </div>
              <div class="font-bold text-sm text-[#5C3317] mt-2">${KK.escapeHtml(p.title)}</div>
              <div class="text-xs text-stone-500 mt-1">${KK.escapeHtml(p.description || '')}</div>
              <div class="text-xs text-stone-500 mt-1">Min. order: ${KK.formatRp(p.min_order)} • Terpakai: ${p.used_count}x</div>
            </div>
            <div class="flex gap-2 pt-2 border-t border-[#F3E5CE]">
              <button type="button" onclick="window.__admTogglePromo(${p.id}, ${p.is_active ? 'false' : 'true'})" class="kk-btn-glass px-3 py-1.5 rounded-lg text-xs !min-h-[32px]">${p.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
              <button type="button" onclick="window.__admDeletePromo(${p.id})" class="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Hapus</button>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;

    document.getElementById('promo-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await KK.api('/api/admin/promotions', {
          method: 'POST',
          body: {
            code: fd.get('code'),
            title: fd.get('title'),
            description: fd.get('description'),
            discount_type: fd.get('discount_type'),
            discount_value: Number(fd.get('discount_value')),
            min_order: Number(fd.get('min_order') || 0),
            end_date: fd.get('end_date'),
          },
        });
        KK.toast('Promo baru ditambahkan!', 'success');
        loadPromotions();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admTogglePromo = async function (id, active) {
    try {
      await KK.api(`/api/admin/promotions/${id}`, { method: 'PATCH', body: { is_active: active } });
      KK.toast('Status promo diperbarui.', 'success');
      loadPromotions();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admDeletePromo = async function (id) {
    if (!confirm('Hapus kode promo ini?')) return;
    try {
      await KK.api(`/api/admin/promotions/${id}`, { method: 'DELETE' });
      KK.toast('Promo dihapus.', 'success');
      loadPromotions();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 12. REPORTS BI & EXPENSES (Admin Only)
  // ===========================================================================
  async function loadReports() {
    const panel = document.getElementById('tab-reports');
    const [bi, expRes] = await Promise.all([
      KK.api('/api/admin/reports/summary?period=daily&include_simulated=1'),
      KK.api('/api/admin/expenses'),
    ]);
    const s = bi.summary || {};

    panel.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span class="kk-kicker">Business Intelligence</span>
          <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Laporan BI &amp; Pengeluaran</h1>
        </div>
        <div class="flex flex-wrap gap-2">
          <a href="/api/admin/reports/export.csv" class="kk-btn-glass px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center">Export CSV</a>
          <a href="/api/admin/reports/export.xlsx" class="kk-btn-primary px-4 py-2 rounded-full text-xs !min-h-[38px] inline-flex items-center">Export Excel (.xlsx)</a>
        </div>
      </div>

      <div class="grid sm:grid-cols-3 gap-4">
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500">Pendapatan Kotor</div>
          <div class="kk-price text-2xl font-extrabold text-[#EA580C] mt-1">${KK.formatRp(s.gross_revenue)}</div>
        </div>
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500">Total Biaya Operasional</div>
          <div class="kk-price text-2xl font-extrabold text-red-600 mt-1">${KK.formatRp(s.total_expenses)}</div>
        </div>
        <div class="kk-card p-5">
          <div class="text-xs text-stone-500">Estimasi Laba Bersih</div>
          <div class="kk-price text-2xl font-extrabold text-emerald-600 mt-1">${KK.formatRp(s.net_profit)}</div>
        </div>
      </div>

      <div class="kk-card p-5">
        <h2 class="text-lg font-medium text-[#5C3317] mb-3">Grafik Penjualan</h2>
        <div class="h-60"><canvas id="adm-bi-chart"></canvas></div>
      </div>

      <div class="kk-card p-5 space-y-4">
        <h2 class="text-lg font-medium text-[#5C3317]">Catat Pengeluaran Operasional</h2>
        <form id="exp-form" class="grid sm:grid-cols-4 gap-3">
          <input type="text" name="title" required placeholder="Nama Biaya" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <input type="text" name="category" value="Bahan Baku" placeholder="Kategori" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <input type="number" name="amount" required min="0" placeholder="Nominal (Rp)" class="px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          <button type="submit" class="kk-btn-primary px-4 py-2 rounded-full text-xs">+ Catat Biaya</button>
        </form>
        <div class="divide-y divide-[#F3E5CE] text-xs">
          ${(expRes.expenses || [])
            .map(
              (ex) => `
            <div class="py-2.5 flex items-center justify-between gap-2">
              <div><strong>${KK.escapeHtml(ex.title)}</strong> <span class="text-stone-500">• ${KK.escapeHtml(ex.category)} • ${KK.escapeHtml(ex.expense_date)}</span></div>
              <div class="flex items-center gap-3">
                <strong class="kk-price text-red-600">${KK.formatRp(ex.amount)}</strong>
                <button type="button" onclick="window.__admDeleteExp(${ex.id})" class="text-red-500 font-bold hover:underline">Hapus</button>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    const canvas = document.getElementById('adm-bi-chart');
    if (canvas && window.Chart) {
      if (biChart) biChart.destroy();
      const trend = bi.trend || [];
      biChart = new Chart(canvas, {
        type: 'line',
        data: {
          labels: trend.map((t) => t.bucket),
          datasets: [
            {
              label: 'Pendapatan (Rp)',
              data: trend.map((t) => Number(t.revenue || 0)),
              borderColor: '#EA580C',
              backgroundColor: 'rgba(234, 88, 12, 0.16)',
              fill: true,
              tension: 0.3,
            },
          ],
        },
        options: { responsive: true, maintainAspectRatio: false },
      });
    }

    document.getElementById('exp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await KK.api('/api/admin/expenses', {
          method: 'POST',
          body: {
            title: fd.get('title'),
            category: fd.get('category'),
            amount: Number(fd.get('amount')),
          },
        });
        KK.toast('Pengeluaran dicatat.', 'success');
        loadReports();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admDeleteExp = async function (id) {
    try {
      await KK.api(`/api/admin/expenses/${id}`, { method: 'DELETE' });
      KK.toast('Data pengeluaran dihapus.', 'success');
      loadReports();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 13. CUSTOM PAYMENT METHODS (Codebase-persisted, Admin Only)
  // ===========================================================================
  async function loadPayments() {
    const panel = document.getElementById('tab-payments');
    const data = await KK.api('/api/admin/payment-methods');
    cachedPaymentMethods = data.payment_methods || [];

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Pembayaran Kustom</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Metode Pembayaran (QRIS &amp; Bank Transfer)</h1>
        <p class="text-xs text-stone-500 mt-1">
          Setiap penambahan, perubahan, atau penghapusan metode pembayaran otomatis tersimpan langsung ke codebase (<code>src/config/payment-methods.json</code>) dan langsung tampil di checkout pelanggan.
        </p>
      </div>

      <div class="kk-card p-6 space-y-4">
        <h2 class="text-lg font-medium text-[#5C3317]">Tambah Metode Pembayaran Kustom</h2>
        <form id="pm-create-form" class="grid sm:grid-cols-2 gap-4">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Jenis Metode Pembayaran *</label>
            <select id="pm-create-type" name="type" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              <option value="transfer_bank">Bank Transfer</option>
              <option value="qris">QRIS</option>
            </select>
          </div>

          <div id="pm-bank-fields" class="sm:col-span-2 grid sm:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-bold mb-1">Nama Bank *</label>
              <input type="text" name="bank_name" placeholder="Contoh: Bank BCA / Bank Mandiri" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Nomor Rekening *</label>
              <input type="text" name="account_number" placeholder="Contoh: 1234567890" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Atas Nama Pemilik *</label>
              <input type="text" name="account_holder" placeholder="Contoh: KETELA KITA" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
          </div>

          <div id="pm-qris-fields" class="hidden sm:col-span-2 grid sm:grid-cols-3 gap-4">
            <div>
              <label class="block text-xs font-bold mb-1">Nama Merchant / Label QRIS *</label>
              <input type="text" name="qris_merchant" placeholder="Contoh: KETELA KITA QRIS" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">NMID QRIS (Opsional)</label>
              <input type="text" name="qris_nmid" placeholder="Contoh: ID102..." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Upload Gambar QRIS (JPG/PNG/WEBP) *</label>
              <input type="file" name="qris_image" accept="image/jpeg,image/png,image/webp" class="w-full text-xs pt-1.5" />
            </div>
          </div>

          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Catatan / Instruksi (Opsional)</label>
            <input type="text" name="note" placeholder="Misal: Transfer sesuai nominal total lalu unggah bukti bayar." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>

          <div class="sm:col-span-2">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">Simpan Metode Pembayaran</button>
          </div>
        </form>
      </div>

      <div class="kk-card p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-medium text-[#5C3317]">Metode Pembayaran Tersimpan (${cachedPaymentMethods.length})</h2>
          <span class="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">Cash on Delivery (COD) Aktif Bawaan</span>
        </div>

        ${
          !cachedPaymentMethods.length
            ? '<div class="p-4 rounded-2xl kk-glass-subtle text-xs text-stone-500">Belum ada metode Bank Transfer atau QRIS kustom. Saat ini hanya Cash on Delivery (COD) yang tampil di checkout.</div>'
            : `<div class="grid sm:grid-cols-2 gap-4">
                ${cachedPaymentMethods
                  .map((m) => {
                    const isQris = m.type === 'qris';
                    return `
                      <div class="p-4 rounded-2xl kk-glass-subtle flex flex-col justify-between gap-3">
                        <div class="space-y-2">
                          <div class="flex items-center justify-between gap-2">
                            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${isQris ? 'bg-amber-100 text-[#5C3317]' : 'bg-blue-100 text-blue-800'}">
                              ${isQris ? 'QRIS' : 'Bank Transfer'}
                            </span>
                            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${m.is_active !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-700'}">
                              ${m.is_active !== false ? 'Aktif' : 'Nonaktif'}
                            </span>
                          </div>
                          <div class="font-bold text-sm text-[#5C3317]">${KK.escapeHtml(m.label)}</div>
                          ${
                            isQris
                              ? `<div class="flex items-center gap-3">
                                  ${m.qris_image ? `<img src="${KK.escapeHtml(m.qris_image)}" alt="QRIS ${KK.escapeHtml(m.qris_merchant)}" class="w-20 h-20 object-contain rounded-xl border border-[#F3E5CE] bg-white p-1 shrink-0" />` : ''}
                                  <div class="text-xs text-stone-600 space-y-0.5 min-w-0">
                                    <div><strong>Merchant:</strong> ${KK.escapeHtml(m.qris_merchant || '-')}</div>
                                    ${m.qris_nmid ? `<div><strong>NMID:</strong> ${KK.escapeHtml(m.qris_nmid)}</div>` : ''}
                                  </div>
                                </div>`
                              : `<div class="text-xs text-stone-600 space-y-0.5">
                                  <div><strong>Bank:</strong> ${KK.escapeHtml(m.bank_name)}</div>
                                  <div><strong>No. Rekening:</strong> <span class="font-bold kk-price">${KK.escapeHtml(m.account_number)}</span></div>
                                  <div><strong>Atas Nama:</strong> ${KK.escapeHtml(m.account_holder)}</div>
                                </div>`
                          }
                          ${m.note ? `<div class="text-[11px] text-stone-500">${KK.escapeHtml(m.note)}</div>` : ''}
                        </div>
                        <div class="flex flex-wrap gap-2 pt-2 border-t border-[#F3E5CE]">
                          <button type="button" onclick="window.__admTogglePaymentMethod('${KK.escapeHtml(m.id)}', ${m.is_active === false ? 'true' : 'false'})" class="kk-btn-glass px-3 py-1.5 rounded-full text-xs !min-h-[32px]">
                            ${m.is_active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button type="button" onclick="window.__admEditPaymentMethod('${KK.escapeHtml(m.id)}')" class="kk-btn-brown px-3 py-1.5 rounded-full text-xs !min-h-[32px]">
                            Edit
                          </button>
                          <button type="button" onclick="window.__admDeletePaymentMethod('${KK.escapeHtml(m.id)}')" class="px-3 py-1.5 rounded-full bg-red-700 hover:bg-red-800 text-white text-xs font-bold">
                            Hapus
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;

    const typeSel = document.getElementById('pm-create-type');
    const bankBox = document.getElementById('pm-bank-fields');
    const qrisBox = document.getElementById('pm-qris-fields');
    const syncTypeFields = () => {
      const isQris = typeSel.value === 'qris';
      bankBox.classList.toggle('hidden', isQris);
      qrisBox.classList.toggle('hidden', !isQris);
    };
    typeSel.addEventListener('change', syncTypeFields);
    syncTypeFields();

    document.getElementById('pm-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const formEl = e.target;
      const type = typeSel.value;
      const fd = new FormData();
      fd.append('type', type);
      fd.append('note', formEl.note.value.trim());
      if (type === 'transfer_bank') {
        fd.append('bank_name', formEl.bank_name.value.trim());
        fd.append('account_number', formEl.account_number.value.trim());
        fd.append('account_holder', formEl.account_holder.value.trim());
      } else {
        fd.append('qris_merchant', formEl.qris_merchant.value.trim());
        fd.append('qris_nmid', formEl.qris_nmid.value.trim());
        if (formEl.qris_image.files && formEl.qris_image.files[0]) {
          fd.append('qris_image', formEl.qris_image.files[0]);
        }
      }
      try {
        await KK.api('/api/admin/payment-methods', { method: 'POST', body: fd });
        KK.toast('Metode pembayaran disimpan ke codebase!', 'success');
        loadPayments();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admTogglePaymentMethod = async function (id, nextActive) {
    try {
      await KK.api(`/api/admin/payment-methods/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: { is_active: nextActive },
      });
      KK.toast('Status metode pembayaran diperbarui di codebase.', 'success');
      loadPayments();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  window.__admEditPaymentMethod = function (id) {
    const m = cachedPaymentMethods.find((x) => x.id === id);
    if (!m) return;
    const isQris = m.type === 'qris';
    const modal = document.getElementById('adm-order-modal');
    const body = document.getElementById('adm-order-modal-body');

    body.innerHTML = `
      <div class="space-y-4">
        <div class="pr-8">
          <span class="kk-kicker">Edit Metode Pembayaran</span>
          <h3 class="kk-display text-xl text-[#5C3317] mt-1">${KK.escapeHtml(m.label)}</h3>
        </div>
        <form id="pm-edit-form" class="space-y-3">
          ${
            isQris
              ? `<div>
                  <label class="block text-xs font-bold mb-1">Nama Merchant / Label QRIS *</label>
                  <input type="text" name="qris_merchant" value="${KK.escapeHtml(m.qris_merchant || '')}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold mb-1">NMID QRIS (Opsional)</label>
                  <input type="text" name="qris_nmid" value="${KK.escapeHtml(m.qris_nmid || '')}" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold mb-1">Ganti Gambar QRIS (Opsional)</label>
                  <input type="file" name="qris_image" accept="image/jpeg,image/png,image/webp" class="w-full text-xs" />
                </div>`
              : `<div>
                  <label class="block text-xs font-bold mb-1">Nama Bank *</label>
                  <input type="text" name="bank_name" value="${KK.escapeHtml(m.bank_name || '')}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold mb-1">Nomor Rekening *</label>
                  <input type="text" name="account_number" value="${KK.escapeHtml(m.account_number || '')}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-bold mb-1">Atas Nama Pemilik *</label>
                  <input type="text" name="account_holder" value="${KK.escapeHtml(m.account_holder || '')}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                </div>`
          }
          <div>
            <label class="block text-xs font-bold mb-1">Catatan / Instruksi (Opsional)</label>
            <input type="text" name="note" value="${KK.escapeHtml(m.note || '')}" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          </div>
          <button type="submit" class="w-full kk-btn-primary py-2.5 rounded-full text-sm">Simpan Perubahan ke Codebase</button>
        </form>
      </div>
    `;
    modal.classList.remove('hidden');

    document.getElementById('pm-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const formEl = e.target;
      const fd = new FormData();
      fd.append('type', m.type);
      fd.append('note', formEl.note.value.trim());
      if (isQris) {
        const merchant = formEl.qris_merchant.value.trim();
        fd.append('qris_merchant', merchant);
        fd.append('qris_nmid', formEl.qris_nmid.value.trim());
        fd.append('label', `QRIS — ${merchant}`);
        if (formEl.qris_image.files && formEl.qris_image.files[0]) {
          fd.append('qris_image', formEl.qris_image.files[0]);
        }
      } else {
        const bank = formEl.bank_name.value.trim();
        const acc = formEl.account_number.value.trim();
        fd.append('bank_name', bank);
        fd.append('account_number', acc);
        fd.append('account_holder', formEl.account_holder.value.trim());
        fd.append('label', `${bank} (${acc})`);
      }
      try {
        await KK.api(`/api/admin/payment-methods/${encodeURIComponent(id)}`, { method: 'PUT', body: fd });
        KK.toast('Perubahan metode pembayaran tersimpan ke codebase!', 'success');
        modal.classList.add('hidden');
        loadPayments();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  };

  window.__admDeletePaymentMethod = async function (id) {
    if (!confirm('Hapus metode pembayaran ini dari codebase?')) return;
    try {
      await KK.api(`/api/admin/payment-methods/${encodeURIComponent(id)}`, { method: 'DELETE' });
      KK.toast('Metode pembayaran dihapus dari codebase.', 'success');
      loadPayments();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 14. TEAM CREDENTIALS (Admin & Staff Login, Admin Only)
  // ===========================================================================
  async function loadTeamAccounts() {
    const panel = document.getElementById('tab-team');
    const data = await KK.api('/api/admin/team');
    cachedTeamAccounts = data.accounts || [];
    const currentUserId = KK.state.user?.id;

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Keamanan &amp; Akses</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Kredensial Login Admin &amp; Staf</h1>
        <p class="text-xs text-stone-500 mt-1">
          Kelola email login, nama, role, dan password untuk akun Admin maupun Staf Operasional.
        </p>
      </div>

      <div class="kk-card p-6 space-y-4">
        <h2 class="text-lg font-medium text-[#5C3317]">Daftar Akun Admin &amp; Staf (${cachedTeamAccounts.length})</h2>
        <div class="grid sm:grid-cols-2 gap-4">
          ${cachedTeamAccounts
            .map((u) => {
              const isSelf = u.id === currentUserId;
              return `
                <div class="p-4 rounded-2xl kk-glass-subtle flex flex-col justify-between gap-3">
                  <div class="space-y-1.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${u.role === 'admin' ? 'bg-[#EA580C] text-white' : 'bg-amber-100 text-[#5C3317]'}">
                        ${u.role === 'admin' ? 'Admin' : 'Staf Operasional'}
                      </span>
                      <div class="flex items-center gap-1.5">
                        ${isSelf ? '<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold">Akun Anda</span>' : ''}
                        <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${u.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-700'}">
                          ${u.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </div>
                    </div>
                    <div class="font-bold text-sm text-[#5C3317]">${KK.escapeHtml(u.name)}</div>
                    <div class="text-xs text-stone-600"><strong>Email Login:</strong> ${KK.escapeHtml(u.email)}</div>
                    <div class="text-xs text-stone-500"><strong>WhatsApp / HP:</strong> ${KK.escapeHtml(u.phone || '-')}</div>
                  </div>
                  <div class="flex flex-wrap gap-2 pt-2 border-t border-[#F3E5CE]">
                    <button type="button" onclick="window.__admEditTeamAccount(${u.id})" class="kk-btn-brown px-3.5 py-1.5 rounded-full text-xs !min-h-[34px]">
                      Ubah Kredensial
                    </button>
                    ${
                      !isSelf
                        ? `<button type="button" onclick="window.__admDeleteTeamAccount(${u.id})" class="px-3.5 py-1.5 rounded-full bg-red-700 hover:bg-red-800 text-white text-xs font-bold">
                            Hapus
                          </button>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="kk-card p-6 space-y-4">
        <h2 class="text-lg font-medium text-[#5C3317]">Tambah Akun Admin / Staf Baru</h2>
        <form id="team-create-form" class="grid sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold mb-1">Nama Lengkap *</label>
            <input type="text" name="name" required placeholder="Contoh: Kasir / Admin 2" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Email Login *</label>
            <input type="email" name="email" required placeholder="nama@ketelakita.id" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Role Akses *</label>
            <select name="role" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              <option value="staff">Staf Operasional</option>
              <option value="admin">Admin (Akses Penuh)</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Nomor WhatsApp / HP (Opsional)</label>
            <input type="tel" name="phone" placeholder="081234567890" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Password Login (minimal 8 karakter) *</label>
            <input type="password" name="password" required minlength="8" placeholder="Minimal 8 karakter" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">Buat Akun Baru</button>
          </div>
        </form>
      </div>
    `;

    document.getElementById('team-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await KK.api('/api/admin/team', {
          method: 'POST',
          body: Object.fromEntries(fd.entries()),
        });
        KK.toast('Akun admin/staf baru berhasil dibuat!', 'success');
        loadTeamAccounts();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  }

  window.__admEditTeamAccount = function (id) {
    const u = cachedTeamAccounts.find((x) => x.id === id);
    if (!u) return;
    const isSelf = u.id === KK.state.user?.id;
    const modal = document.getElementById('adm-order-modal');
    const body = document.getElementById('adm-order-modal-body');

    body.innerHTML = `
      <div class="space-y-4">
        <div class="pr-8">
          <span class="kk-kicker">Ubah Kredensial</span>
          <h3 class="kk-display text-xl text-[#5C3317] mt-1">${KK.escapeHtml(u.name)}</h3>
        </div>
        <form id="team-edit-form" class="space-y-3">
          <div>
            <label class="block text-xs font-bold mb-1">Nama Lengkap *</label>
            <input type="text" name="name" value="${KK.escapeHtml(u.name)}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Email Login *</label>
            <input type="email" name="email" value="${KK.escapeHtml(u.email)}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Nomor WhatsApp / HP</label>
            <input type="tel" name="phone" value="${KK.escapeHtml(u.phone || '')}" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="grid sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold mb-1">Role</label>
              <select name="role" ${isSelf ? 'disabled' : ''} class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm">
                <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin (Akses Penuh)</option>
                <option value="staff" ${u.role === 'staff' ? 'selected' : ''}>Staf Operasional</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold mb-1">Status Akun</label>
              <select name="is_active" ${isSelf ? 'disabled' : ''} class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm">
                <option value="1" ${u.is_active ? 'selected' : ''}>Aktif</option>
                <option value="0" ${!u.is_active ? 'selected' : ''}>Nonaktif</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Password Baru (Opsional, min. 8 karakter)</label>
            <input type="password" name="new_password" minlength="8" placeholder="Kosongkan jika tidak ingin mengubah password" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
          </div>
          <button type="submit" class="w-full kk-btn-primary py-2.5 rounded-full text-sm">Simpan Kredensial</button>
        </form>
      </div>
    `;
    modal.classList.remove('hidden');

    document.getElementById('team-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const formEl = e.target;
      const payload = {
        name: formEl.name.value.trim(),
        email: formEl.email.value.trim(),
        phone: formEl.phone.value.trim(),
      };
      if (!isSelf) {
        payload.role = formEl.role.value;
        payload.is_active = Number(formEl.is_active.value);
      }
      const newPw = formEl.new_password.value;
      if (newPw) payload.new_password = newPw;

      try {
        const res = await KK.api(`/api/admin/team/${id}`, {
          method: 'PUT',
          body: payload,
        });
        if (isSelf && res.user) {
          KK.state.user = res.user;
          const nameEl = document.getElementById('admin-user-name');
          if (nameEl) nameEl.textContent = res.user.name;
        }
        KK.toast('Kredensial akun berhasil diperbarui!', 'success');
        modal.classList.add('hidden');
        loadTeamAccounts();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  };

  window.__admDeleteTeamAccount = async function (id) {
    if (!confirm('Hapus akun admin/staf ini?')) return;
    try {
      await KK.api(`/api/admin/team/${id}`, { method: 'DELETE' });
      KK.toast('Akun admin/staf dihapus.', 'success');
      loadTeamAccounts();
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  };

  // ===========================================================================
  // 15. SETTINGS & SUPABASE (Admin Only)
  // ===========================================================================
  async function loadSettings() {
    const panel = document.getElementById('tab-settings');
    const [{ settings }, supaRes] = await Promise.all([
      KK.api('/api/admin/settings'),
      KK.api('/api/admin/supabase/status').catch(() => ({ supabase: { configured: false, schema_file: 'database/schema_supabase.sql' } })),
    ]);
    const supa = supaRes.supabase || {};

    panel.innerHTML = `
      <div>
        <span class="kk-kicker">Konfigurasi</span>
        <h1 class="text-2xl sm:text-3xl font-medium text-[#5C3317] mt-1">Pengaturan Toko &amp; Database</h1>
      </div>
      <div class="kk-card p-6 space-y-5">
        <div class="p-4 rounded-2xl kk-glass-subtle flex flex-wrap items-center justify-between gap-3">
          <div class="text-xs text-stone-600">
            <strong class="text-[#5C3317]">Metode Pembayaran Kustom (QRIS &amp; Bank Transfer)</strong> dikelola langsung pada menu <strong>Metode Pembayaran</strong> dan tersimpan otomatis di codebase.
          </div>
          <button type="button" onclick="window.__admSwitch('payments')" class="kk-btn-brown px-4 py-2 rounded-full text-xs !min-h-[36px]">Kelola Metode Pembayaran</button>
        </div>
        <form id="settings-form" class="grid sm:grid-cols-2 gap-4">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Slogan Hero</label>
            <input type="text" name="slogan" value="${KK.escapeHtml(settings.slogan || '')}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Tagline Detail</label>
            <textarea name="tagline_detail" rows="2" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">${KK.escapeHtml(settings.tagline_detail || '')}</textarea>
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold mb-1">Catatan Cash on Delivery (COD)</label>
            <input type="text" name="cod_note" value="${KK.escapeHtml(settings.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.')}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Banner Promo Atas</label>
            <select name="promo_banner_active" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
              <option value="1" ${settings.promo_banner_active === '1' ? 'selected' : ''}>Aktif</option>
              <option value="0" ${settings.promo_banner_active !== '1' ? 'selected' : ''}>Nonaktif</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Teks Banner Promo Atas</label>
            <input type="text" name="promo_banner_text" value="${KK.escapeHtml(settings.promo_banner_text || '')}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <button type="submit" class="kk-btn-primary px-6 py-2.5 rounded-full text-xs">Simpan Pengaturan</button>
          </div>
        </form>
      </div>

      <div class="kk-card p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-medium text-[#5C3317]">Database Supabase (PostgreSQL Cloud)</h2>
            <p class="text-xs text-stone-500 mt-0.5">
              Jalankan <code>${KK.escapeHtml(supa.schema_file || 'database/schema_supabase.sql')}</code> di Supabase SQL Editor, lalu hubungkan URL &amp; Service Role Key di sini atau lewat file <code>.env</code>.
            </p>
          </div>
          <span class="px-3 py-1 rounded-full text-[11px] font-bold ${supa.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-700'}">
            ${supa.configured ? 'Terkonfigurasi' : 'Belum Dikonfigurasi'}
          </span>
        </div>

        <form id="supabase-config-form" class="grid sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold mb-1">Supabase Project URL</label>
            <input type="url" name="url" value="${KK.escapeHtml(supa.url || '')}" placeholder="https://xxxx.supabase.co" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold mb-1">Service Role Key ${supa.has_key ? `(${KK.escapeHtml(supa.masked_key)})` : ''}</label>
            <input type="password" name="service_role_key" placeholder="${supa.has_key ? 'Kosongkan jika tidak ingin mengubah key' : 'eyJhbGciOi...'}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" name="auto_sync" ${supa.auto_sync !== false ? 'checked' : ''} />
              Sinkronisasi otomatis ke Supabase saat ada pesanan atau perubahan data
            </label>
          </div>
          <div class="sm:col-span-2 flex flex-wrap gap-2.5">
            <button type="submit" class="kk-btn-primary px-5 py-2.5 rounded-full text-xs">Simpan Konfigurasi</button>
            <button type="button" id="supa-test-btn" class="kk-btn-glass px-5 py-2.5 rounded-full text-xs">Tes Koneksi</button>
            <button type="button" id="supa-sync-btn" class="kk-btn-brown px-5 py-2.5 rounded-full text-xs">Sinkronkan Data ke Supabase</button>
          </div>
        </form>
        <div id="supa-status-note" class="text-xs text-stone-500">
          ${supa.last_sync_at ? `Sinkronisasi terakhir: <strong>${KK.escapeHtml(supa.last_sync_at)}</strong>` : 'Belum pernah disinkronkan ke Supabase.'}
          ${supa.last_sync_error ? `<div class="text-red-600 mt-1">Error terakhir: ${KK.escapeHtml(supa.last_sync_error)}</div>` : ''}
        </div>
      </div>
    `;

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await KK.api('/api/admin/settings', {
          method: 'PUT',
          body: Object.fromEntries(fd.entries()),
        });
        KK.toast('Pengaturan toko disimpan!', 'success');
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    document.getElementById('supabase-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const formEl = e.target;
      try {
        await KK.api('/api/admin/supabase/config', {
          method: 'PUT',
          body: {
            url: formEl.url.value.trim(),
            service_role_key: formEl.service_role_key.value.trim() || undefined,
            auto_sync: formEl.auto_sync.checked,
          },
        });
        KK.toast('Konfigurasi Supabase disimpan!', 'success');
        loadSettings();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });

    document.getElementById('supa-test-btn').addEventListener('click', async () => {
      const note = document.getElementById('supa-status-note');
      try {
        const res = await KK.api('/api/admin/supabase/test', { method: 'POST' });
        KK.toast(res.message || 'Koneksi Supabase berhasil!', 'success');
        note.innerHTML = `<span class="text-emerald-700 font-semibold">${KK.escapeHtml(res.message)}</span>`;
      } catch (err) {
        KK.toast(err.message, 'error');
        note.innerHTML = `<span class="text-red-600 font-semibold">${KK.escapeHtml(err.message)}</span>`;
      }
    });

    document.getElementById('supa-sync-btn').addEventListener('click', async () => {
      const note = document.getElementById('supa-status-note');
      try {
        const res = await KK.api('/api/admin/supabase/sync', { method: 'POST' });
        const total = Object.values(res.counts || {}).reduce((a, b) => a + Number(b || 0), 0);
        KK.toast(`Berhasil sinkronisasi ${total} baris data ke Supabase!`, 'success');
        note.innerHTML = `<span class="text-emerald-700 font-semibold">Berhasil sinkronisasi ${total} baris pada ${KK.escapeHtml(res.synced_at)}</span>`;
      } catch (err) {
        KK.toast(err.message, 'error');
        note.innerHTML = `<span class="text-red-600 font-semibold">${KK.escapeHtml(err.message)}</span>`;
      }
    });
  }

  window.__admSwitch = switchTab;
  document.addEventListener('DOMContentLoaded', init);
})();
