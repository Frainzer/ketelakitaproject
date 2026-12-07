(function () {
  let currentOrders = [];

  async function init() {
    const [, boot] = await Promise.all([
      KK.syncSession(),
      KK.api('/api/bootstrap').catch(() => null),
    ]);
    KK.renderNavbar('akun');
    if (boot) KK.applyBranding(boot.settings || {});

    bindAuthForms();
    renderView();
  }

  function bindAuthForms() {
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const email = document.getElementById('login-email').value.trim();
          const password = document.getElementById('login-password').value;
          const res = await KK.api('/api/auth/login', {
            method: 'POST',
            body: { email, password },
          });
          KK.setSession(res.user, res.csrfToken);
          KK.renderNavbar('akun');
          KK.toast('Berhasil masuk!', 'success');
          renderView();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    }

    const regForm = document.getElementById('register-form');
    if (regForm) {
      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await KK.api('/api/auth/register', {
            method: 'POST',
            body: {
              name: document.getElementById('reg-name').value.trim(),
              email: document.getElementById('reg-email').value.trim(),
              phone: document.getElementById('reg-phone').value.trim(),
              password: document.getElementById('reg-password').value,
            },
          });
          KK.setSession(res.user, res.csrfToken);
          KK.renderNavbar('akun');
          KK.toast('Akun berhasil dibuat!', 'success');
          renderView();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    }

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await KK.api('/api/auth/logout', { method: 'POST' });
        } catch (_) {}
        KK.setSession(null, null);
        KK.renderNavbar('akun');
        KK.toast('Anda telah keluar.', 'info');
        renderView();
      });
    }

    const markReadBtn = document.getElementById('mark-read-btn');
    if (markReadBtn) {
      markReadBtn.addEventListener('click', async () => {
        try {
          await KK.api('/api/account/notifications/read', { method: 'POST' });
          KK.toast('Notifikasi ditandai sudah dibaca.', 'success');
          loadAccountData();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    }
  }

  function renderView() {
    const authSec = document.getElementById('auth-section');
    const dash = document.getElementById('account-dashboard');
    const user = KK.state.user;

    if (!user) {
      authSec.classList.remove('hidden');
      dash.classList.add('hidden');
      return;
    }

    authSec.classList.add('hidden');
    dash.classList.remove('hidden');

    document.getElementById('acc-name').textContent = user.name;
    document.getElementById('acc-meta').textContent = `${user.email} • ${user.phone || '-'} • Role: ${user.role}`;
    const adminLink = document.getElementById('acc-admin-link');
    adminLink.classList.toggle('hidden', user.role !== 'admin' && user.role !== 'staff');

    loadAccountData();
  }

  async function loadAccountData() {
    const notifsEl = document.getElementById('acc-notifs');
    const ordersEl = document.getElementById('acc-orders');
    try {
      const [notifRes, orderRes] = await Promise.all([
        KK.api('/api/account/notifications'),
        KK.api('/api/account/orders'),
      ]);

      const notifs = notifRes.notifications || [];
      if (!notifs.length) {
        notifsEl.innerHTML = '<div class="text-xs text-stone-500">Belum ada notifikasi.</div>';
      } else {
        notifsEl.innerHTML = notifs
          .map(
            (n) => `
          <div class="p-3.5 rounded-xl border ${n.is_read ? 'border-[#F3E5CE] opacity-75' : 'border-amber-400/50 bg-[#FEF6E4]'}">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs text-[#5C3317]">${KK.escapeHtml(n.title)}</strong>
              <span class="text-[11px] text-stone-500">${KK.escapeHtml(n.created_at)}</span>
            </div>
            <p class="text-xs text-stone-600 mt-1">${KK.escapeHtml(n.message)}</p>
          </div>
        `
          )
          .join('');
      }

      currentOrders = orderRes.orders || [];
      if (!currentOrders.length) {
        ordersEl.innerHTML = '<div class="text-xs text-stone-500">Belum ada riwayat transaksi.</div>';
      } else {
        ordersEl.innerHTML = currentOrders
          .map(
            (o) => `
          <div class="p-4 rounded-2xl kk-glass-subtle space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div class="font-bold text-sm text-[#5C3317]">${KK.escapeHtml(o.order_code)}</div>
                <div class="text-xs text-stone-500">${KK.escapeHtml(o.created_at)} • ${KK.escapeHtml(KK.formatPaymentMethod(o.payment_method))}</div>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                ${KK.statusBadge(o.payment_status)}
                ${KK.statusBadge(o.order_status)}
              </div>
            </div>
            <div class="text-xs text-stone-600 space-y-1">
              ${(o.items || [])
                .map(
                  (it) =>
                    `<div>${Number(it.quantity)}x <strong>${KK.escapeHtml(it.item_name)}</strong> (${KK.escapeHtml(it.variant_summary)}) — ${KK.formatRp(it.subtotal)}</div>`
                )
                .join('')}
            </div>
            <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#F3E5CE]">
              <strong class="kk-price text-sm text-[#EA580C]">Total: ${KK.formatRp(o.total_amount)}</strong>
              <div class="flex flex-wrap items-center gap-2">
                ${
                  o.payment_status !== 'Berhasil' && o.order_status !== 'Dibatalkan'
                    ? (o.payment_method === 'cod' || o.payment_method === 'bayar_langsung'
                        ? '<span class="text-xs font-semibold text-amber-700">Bayar tunai saat diterima (COD)</span>'
                        : `<button type="button" onclick="openUploadProofModal('${KK.escapeHtml(o.order_code)}')" class="kk-btn-primary px-4 py-1.5 rounded-full text-xs !min-h-[34px]">Unggah Bukti Bayar</button>`)
                    : ''
                }
                ${
                  o.order_status === 'Selesai'
                    ? `<button type="button" onclick="openReviewModal('${KK.escapeHtml(o.order_code)}')" class="kk-btn-glass px-4 py-1.5 rounded-full text-xs !min-h-[34px]">Tulis Ulasan</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        `
          )
          .join('');
      }
    } catch (err) {
      KK.toast(err.message, 'error');
    }
  }

  window.openUploadProofModal = function (orderCode) {
    const modal = document.getElementById('akun-payment-modal');
    const body = document.getElementById('akun-payment-body');
    body.innerHTML = `
      <h3 class="kk-display text-xl text-[#5C3317] mb-2">Unggah Bukti Pembayaran</h3>
      <p class="text-xs text-stone-500 mb-4">Kode Pesanan: <strong>${KK.escapeHtml(orderCode)}</strong></p>
      <form id="akun-proof-form" class="space-y-3">
        <div>
          <label class="block text-xs font-semibold mb-1">Nama Pengirim</label>
          <input type="text" name="sender_name" value="${KK.escapeHtml(KK.state.user?.name || '')}" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold mb-1">Catatan Transfer (Opsional)</label>
          <input type="text" name="transfer_note" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
        </div>
        <div>
          <label class="block text-xs font-semibold mb-1">Foto Bukti Transfer / QRIS (JPG/PNG/WEBP)</label>
          <input type="file" name="proof" accept="image/jpeg,image/png,image/webp" required class="w-full text-xs" />
        </div>
        <button type="submit" class="w-full kk-btn-primary py-2.5 rounded-full text-sm">Kirim Bukti</button>
      </form>
    `;
    modal.classList.remove('hidden');

    document.getElementById('akun-proof-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const fd = new FormData(e.target);
        await KK.api(`/api/orders/${encodeURIComponent(orderCode)}/payment-proof`, {
          method: 'POST',
          body: fd,
        });
        KK.toast('Bukti pembayaran berhasil diunggah!', 'success');
        modal.classList.add('hidden');
        loadAccountData();
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  };

  window.openReviewModal = function (orderCode) {
    const order = currentOrders.find((o) => o.order_code === orderCode);
    if (!order) return;
    const modal = document.getElementById('akun-payment-modal');
    const body = document.getElementById('akun-payment-body');
    const productOptions = (order.items || [])
      .map((it) => `<option value="${it.product_id}">${KK.escapeHtml(it.item_name)}</option>`)
      .join('');

    body.innerHTML = `
      <h3 class="kk-display text-xl text-[#5C3317] mb-2">Tulis Ulasan Pesanan</h3>
      <p class="text-xs text-stone-500 mb-4">Pesanan: <strong>${KK.escapeHtml(orderCode)}</strong></p>
      <form id="akun-review-form" class="space-y-3">
        <div>
          <label class="block text-xs font-semibold mb-1">Produk</label>
          <select name="product_id" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm">${productOptions}</select>
        </div>
        <div>
          <label class="block text-xs font-semibold mb-1">Rating</label>
          <select name="rating" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm">
            <option value="5">5 / 5 — Sangat Enak</option>
            <option value="4">4 / 5 — Enak</option>
            <option value="3">3 / 5 — Cukup</option>
            <option value="2">2 / 5 — Kurang</option>
            <option value="1">1 / 5 — Sangat Kurang</option>
          </select>
        </div>
        <div>
          <label class="block text-xs font-semibold mb-1">Komentar Ulasan</label>
          <textarea name="comment" rows="3" required class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" placeholder="Ceritakan pengalaman Anda..."></textarea>
        </div>
        <button type="submit" class="w-full kk-btn-primary py-2.5 rounded-full text-sm">Kirim Ulasan</button>
      </form>
    `;
    modal.classList.remove('hidden');

    document.getElementById('akun-review-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const fd = new FormData(e.target);
        await KK.api(`/api/orders/${encodeURIComponent(orderCode)}/review`, {
          method: 'POST',
          body: {
            product_id: Number(fd.get('product_id')),
            rating: Number(fd.get('rating')),
            comment: fd.get('comment'),
          },
        });
        KK.toast('Terima kasih! Ulasan Anda sedang ditinjau admin.', 'success');
        modal.classList.add('hidden');
      } catch (err) {
        KK.toast(err.message, 'error');
      }
    });
  };

  document.addEventListener('DOMContentLoaded', init);
})();
