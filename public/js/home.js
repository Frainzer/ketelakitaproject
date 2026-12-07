(function () {
  let bootData = null;
  let appliedPromo = null;
  const bundleDraftCounts = {}; // productId -> { variantId: qty }

  async function init() {
    const [, bootRes] = await Promise.allSettled([
      KK.syncSession(),
      KK.api('/api/bootstrap'),
    ]);
    KK.renderNavbar('home');
    if (bootRes.status === 'fulfilled') {
      bootData = bootRes.value;
      applyBootstrap(bootData);
    } else if (sel.value === 'cod') {
      hint.textContent = s.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">Cash on Delivery (COD)</div>
          <div class="text-stone-600">Siapkan uang tunai pas saat pesanan diterima. Tidak perlu unggah bukti transfer, pastikan nomor WhatsApp aktif.</div>
        </div>
      `;
    } else {
      KK.toast('Gagal memuat data toko: ' + (bootRes.reason?.message || 'Error'), 'error');
    }
    bindCheckoutControls();
    renderCart();
  }

  function applyBootstrap(data) {
    const s = data.settings || {};
    const c = data.contact || {};

    KK.applyBranding(data.branding || s);

    // Promo top bar
    const promoBar = document.getElementById('promo-top-bar');
    if (s.promo_banner_active === '1' && s.promo_banner_text) {
      document.getElementById('promo-top-text').textContent = s.promo_banner_text;
      promoBar.classList.remove('hidden');
    } else if (sel.value === 'cod') {
      hint.textContent = s.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">Cash on Delivery (COD)</div>
          <div class="text-stone-600">Siapkan uang tunai pas saat pesanan diterima. Tidak perlu unggah bukti transfer, pastikan nomor WhatsApp aktif.</div>
        </div>
      `;
    } else {
      promoBar.classList.add('hidden');
    }

    // Hero text & cards
    if (s.slogan) document.getElementById('hero-slogan').textContent = s.slogan;
    if (s.tagline_detail) document.getElementById('hero-tagline').textContent = s.tagline_detail;

    const h1Img = document.getElementById('hero-card1-img');
    const h2Img = document.getElementById('hero-card2-img');
    if (h1Img && s.hero_card1_image) {
      h1Img.src = s.hero_card1_image;
      h1Img.onerror = () => { h1Img.src = '/images/ketela-original.jpg'; };
    }
    if (h2Img && s.hero_card2_image) {
      h2Img.src = s.hero_card2_image;
      h2Img.onerror = () => { h2Img.src = '/images/ketela-pedas.jpg'; };
    }
    if (s.hero_card1_title) document.getElementById('hero-card1-title').textContent = s.hero_card1_title;
    if (s.hero_card1_badge) document.getElementById('hero-card1-badge').textContent = s.hero_card1_badge;
    if (s.hero_card2_title) document.getElementById('hero-card2-title').textContent = s.hero_card2_title;
    if (s.hero_card2_badge) document.getElementById('hero-card2-badge').textContent = s.hero_card2_badge;

    renderSingleCatalog(data.catalog || []);
    renderBundleCatalog(data.catalog || []);
    renderAdvantages(data.advantages || [], data.advantages_meta || {});
    renderTestimonials(data.testimonials || []);
    renderContact(c);
    renderPaymentOptions(data.payment_methods || []);
    prefillCheckoutAddress(s);
    updatePaymentPreview();
    KK.refreshReveals();
  }

  function renderSingleCatalog(catalog) {
    const container = document.getElementById('catalog-single-container');
    const singles = catalog.filter((p) => !p.is_bundle);
    if (!singles.length) {
      container.innerHTML = '<div class="lg:col-span-12 kk-card p-8 text-center text-sm text-stone-500">Belum ada produk satuan tersedia.</div>';
      return;
    }

    container.innerHTML = singles
      .map((p) => {
        const imgUrl = p.primary_image || '/images/ketela-original.jpg';
        const variants = p.variants || [];
        return `
          <div class="lg:col-span-6 kk-card kk-glass-interactive overflow-hidden flex flex-col">
            <div class="relative h-60 sm:h-72 overflow-hidden">
              <img src="${KK.escapeHtml(imgUrl)}" alt="${KK.escapeHtml(p.name)}" loading="lazy" decoding="async" class="w-full h-full object-cover" onerror="this.src='/images/ketela-original.jpg'" />
              <span class="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#1C130D]/80 text-[#FEF6E4] text-xs font-bold">
                Stok Total: ${p.total_stock} pcs
              </span>
            </div>
            <div class="p-6 flex-1 flex flex-col justify-between gap-4">
              <div>
                <div class="flex items-start justify-between gap-3">
                  <h3 class="kk-display text-2xl font-medium text-[#5C3317]">${KK.escapeHtml(p.name)}</h3>
                  <div class="kk-price text-xl font-extrabold text-[#EA580C] shrink-0">${KK.formatRp(p.base_price)}</div>
                </div>
                <p class="text-sm text-stone-600 mt-2 leading-relaxed">${KK.escapeHtml(p.description)}</p>

                <div class="mt-4">
                  <label class="block text-xs font-bold text-[#5C3317] mb-1.5">Pilih Varian</label>
                  <select id="single-var-${p.id}" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm">
                    ${variants
                      .map(
                        (v) =>
                          `<option value="${v.id}" ${v.stock_qty <= 0 ? 'disabled' : ''}>${KK.escapeHtml(v.name)} — Stok ${v.stock_qty} pcs${v.extra_price ? ` (+${KK.formatRp(v.extra_price)})` : ''}</option>`
                      )
                      .join('')}
                  </select>
                </div>
              </div>

              <div class="flex flex-wrap gap-2.5 pt-2">
                <button type="button" onclick="window.__addSingleToCart(${p.id})" class="flex-1 kk-btn-primary px-5 py-3 rounded-full text-xs sm:text-sm">
                  + Tambah ke Keranjang
                </button>
                <button type="button" onclick="window.openDetailModal(${p.id})" class="kk-btn-glass px-4 py-3 rounded-full text-xs">
                  Detail
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderBundleCatalog(catalog) {
    const container = document.getElementById('catalog-bundle-container');
    const bundles = catalog.filter((p) => p.is_bundle && p.bundle);
    if (!bundles.length) {
      container.innerHTML = '<div class="kk-card p-8 text-center text-sm text-stone-500">Belum ada paket bundling aktif.</div>';
      return;
    }

    container.innerHTML = bundles
      .map((p) => {
        const b = p.bundle;
        const imgUrl = p.primary_image || '/images/paket-hemat.jpg';
        const allowedVars = b.allowed_variants || [];

        if (!bundleDraftCounts[p.id]) {
          bundleDraftCounts[p.id] = {};
          allowedVars.forEach((v, idx) => {
            bundleDraftCounts[p.id][v.id] = idx === 0 ? b.item_count : 0;
          });
        }

        const currentSum = Object.values(bundleDraftCounts[p.id]).reduce((a, c) => a + Number(c || 0), 0);

        return `
          <div class="kk-card kk-glass-interactive p-6 sm:p-8 grid lg:grid-cols-12 gap-7 items-center mb-6">
            <div class="lg:col-span-5">
              <img src="${KK.escapeHtml(imgUrl)}" alt="${KK.escapeHtml(p.name)}" loading="lazy" decoding="async" class="w-full h-64 sm:h-72 object-cover rounded-2xl border border-[#F3E5CE]" onerror="this.src='/images/paket-hemat.jpg'" />
            </div>
            <div class="lg:col-span-7 space-y-4">
              <div class="flex flex-wrap items-center gap-2">
                <span class="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold kk-price">Hemat ${KK.formatRp(b.savings)}</span>
                <span class="px-3 py-1 rounded-full bg-amber-100 text-[#5C3317] text-xs font-bold">Isi ${b.item_count} pcs bebas mix</span>
              </div>
              <h3 class="kk-display text-2xl sm:text-3xl font-medium text-[#5C3317]">${KK.escapeHtml(p.name)}</h3>
              <p class="text-sm text-stone-600 leading-relaxed">${KK.escapeHtml(p.description)}</p>
              <div class="flex items-baseline gap-3">
                <span class="kk-price text-2xl sm:text-3xl font-extrabold text-[#EA580C]">${KK.formatRp(b.bundle_price)}</span>
                ${b.normal_total > b.bundle_price ? `<span class="kk-price text-sm text-stone-400 line-through">${KK.formatRp(b.normal_total)}</span>` : ''}
              </div>

              <div class="p-4 rounded-2xl kk-glass-subtle space-y-3">
                <div class="flex items-center justify-between text-xs font-bold text-[#5C3317]">
                  <span>Pilih Kombinasi Varian (tepat ${b.item_count} pcs)</span>
                  <span id="bundle-counter-${p.id}" class="${currentSum === b.item_count ? 'text-emerald-600' : 'text-[#EA580C]'}">${currentSum} / ${b.item_count} pcs</span>
                </div>
                <div class="grid sm:grid-cols-2 gap-2.5">
                  ${allowedVars
                    .map(
                      (v) => `
                    <div class="flex items-center justify-between p-2.5 rounded-xl border border-[#F3E5CE]">
                      <div class="text-xs">
                        <div class="font-bold text-[#5C3317]">${KK.escapeHtml(v.name)}</div>
                        <div class="text-[11px] text-stone-500">Stok: ${v.stock_qty}</div>
                      </div>
                      <div class="flex items-center gap-2">
                        <button type="button" onclick="window.__adjBundle(${p.id}, ${v.id}, -1, ${b.item_count})" class="w-7 h-7 rounded-full kk-btn-glass !min-h-0 flex items-center justify-center text-sm">-</button>
                        <span id="bqty-${p.id}-${v.id}" class="w-5 text-center text-xs font-extrabold">${bundleDraftCounts[p.id][v.id] || 0}</span>
                        <button type="button" onclick="window.__adjBundle(${p.id}, ${v.id}, 1, ${b.item_count})" class="w-7 h-7 rounded-full kk-btn-glass !min-h-0 flex items-center justify-center text-sm">+</button>
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
              </div>

              <button type="button" onclick="window.__addBundleToCart(${p.id})" class="kk-btn-primary px-7 py-3.5 rounded-full text-sm">
                + Tambah Paket Hemat ke Keranjang
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderAdvantages(advantages, meta) {
    const sec = document.getElementById('keunggulan');
    const grid = document.getElementById('advantages-grid');
    if (!sec || !grid) return;

    const kickerEl = document.getElementById('advantages-kicker');
    const titleEl = document.getElementById('advantages-title');
    const subtitleEl = document.getElementById('advantages-subtitle');
    if (kickerEl && meta.kicker) kickerEl.textContent = meta.kicker;
    if (titleEl && meta.title) titleEl.textContent = meta.title;
    if (subtitleEl) {
      subtitleEl.textContent = meta.subtitle || '';
      subtitleEl.classList.toggle('hidden', !meta.subtitle);
    }

    if (!advantages.length) {
      sec.classList.add('hidden');
      return;
    }

    sec.classList.remove('hidden');
    grid.innerHTML = advantages
      .map(
        (a, idx) => `
      <div class="kk-card kk-glass-interactive p-6 sm:p-7 kk-reveal" style="--kk-delay: ${idx * 70}ms;">
        <div class="flex items-center justify-between pb-4 mb-4 border-b border-[#F3E5CE]">
          <span class="kk-step-index">${String(idx + 1).padStart(2, '0')}</span>
          <span class="text-[10px] uppercase tracking-[0.14em] text-stone-500 font-semibold">${KK.escapeHtml(a.badge || 'Keunggulan')}</span>
        </div>
        <h3 class="font-bold text-[#5C3317] text-base">${KK.escapeHtml(a.title)}</h3>
        <p class="text-sm text-stone-600 mt-2 leading-relaxed">${KK.escapeHtml(a.description)}</p>
      </div>`
      )
      .join('');
  }

  function renderTestimonials(testimonials) {
    const grid = document.getElementById('testimonials-grid');
    if (!grid) return;

    if (!testimonials.length) {
      grid.innerHTML = '<div class="sm:col-span-2 lg:col-span-3 kk-card p-6 text-center text-sm text-stone-500">Belum ada ulasan pilihan yang ditampilkan di beranda.</div>';
      return;
    }

    grid.innerHTML = testimonials
      .map(
        (t, idx) => `
      <div class="kk-card kk-glass-interactive p-6 flex flex-col justify-between gap-5 kk-reveal" style="--kk-delay: ${(idx % 3) * 70}ms;">
        <div>
          <div class="flex items-center justify-between gap-2 mb-4">
            <span class="text-xs font-extrabold text-[#EA580C]">Rating ${Number(t.rating)} / 5</span>
            <span class="px-3 py-1 rounded-full bg-amber-100 text-[#5C3317] text-[11px] font-bold truncate max-w-[180px]">${KK.escapeHtml(t.product_name || 'KETELA KITA')}</span>
          </div>
          <p class="text-sm text-stone-700 leading-relaxed">"${KK.escapeHtml(t.comment)}"</p>
        </div>
        <div class="pt-4 border-t border-[#F3E5CE] font-bold text-xs text-[#5C3317]">
          ${KK.escapeHtml(t.customer_name)}
        </div>
      </div>`
      )
      .join('');
  }

  function renderContact(c) {
    const intro = document.getElementById('contact-intro');
    if (intro) {
      intro.textContent = c.contact_intro || '';
      intro.classList.toggle('hidden', !c.contact_intro);
    }

    const toggleRow = (rowId, val, setter) => {
      const row = document.getElementById(rowId);
      if (!row) return false;
      if (!val) {
        row.classList.add('hidden');
        return false;
      }
      row.classList.remove('hidden');
      setter(val);
      return true;
    };

    let visibleCount = 0;
    if (toggleRow('contact-row-address', c.pickup_address, (v) => { document.getElementById('contact-address').textContent = v; })) visibleCount++;
    if (toggleRow('contact-row-hours', c.operating_hours, (v) => { document.getElementById('contact-hours').textContent = v; })) visibleCount++;
    if (toggleRow('contact-row-wa', c.whatsapp_number, (v) => {
      const el = document.getElementById('contact-wa');
      el.textContent = `+${v}`;
      el.href = c.whatsapp_url || `https://wa.me/${v}`;
    })) visibleCount++;
    if (toggleRow('contact-row-ig', c.instagram_handle, (v) => {
      const el = document.getElementById('contact-ig');
      el.textContent = v;
      el.href = c.instagram_url || `https://instagram.com/${v.replace(/^@/, '')}`;
    })) visibleCount++;
    if (toggleRow('contact-row-email', c.email_contact, (v) => {
      const el = document.getElementById('contact-email');
      el.textContent = v;
      el.href = `mailto:${v}`;
    })) visibleCount++;

    const emptyNote = document.getElementById('contact-empty-note');
    if (emptyNote) emptyNote.classList.toggle('hidden', visibleCount > 0);

    const waBtn = document.getElementById('contact-wa-btn');
    const floatWa = document.getElementById('floating-wa-btn');
    if (c.whatsapp_url) {
      if (waBtn) { waBtn.href = c.whatsapp_url; waBtn.classList.remove('hidden'); }
      if (floatWa) { floatWa.href = c.whatsapp_url; floatWa.classList.remove('hidden'); }
    } else {
      if (waBtn) waBtn.classList.add('hidden');
      if (floatWa) floatWa.classList.add('hidden');
    }
  }

  function prefillCheckoutAddress(s) {
    const addr = document.getElementById('co-address');
    const delivery = document.getElementById('co-delivery');
    if (!addr || !delivery) return;
    if (delivery.value === 'pickup' && !addr.value) {
      addr.value = s.pickup_address || 'Stand KETELA KITA';
    }
    if (KK.state.user) {
      const n = document.getElementById('co-name');
      const w = document.getElementById('co-wa');
      if (n && !n.value) n.value = KK.state.user.name || '';
      if (w && !w.value) w.value = KK.state.user.phone || '';
    }
  }

  function renderPaymentOptions(methods) {
    const sel = document.getElementById('co-payment');
    if (!sel) return;
    const list = Array.isArray(methods) && methods.length
      ? methods
      : [{ value: 'cod', type: 'cod', label: 'Cash on Delivery (COD — Bayar Tunai di Tempat)' }];
    const prevVal = sel.value;
    sel.innerHTML = list
      .map((m) => `<option value="${KK.escapeHtml(m.value)}">${KK.escapeHtml(m.label)}</option>`)
      .join('');
    if (list.some((m) => m.value === prevVal)) {
      sel.value = prevVal;
    }
  }

  function updatePaymentPreview() {
    const sel = document.getElementById('co-payment');
    const hint = document.getElementById('co-payment-hint');
    const preview = document.getElementById('co-payment-preview');
    if (!sel || !bootData) return;
    const s = bootData.settings || {};
    const methods = bootData.payment_methods || [];
    const selected = methods.find((m) => m.value === sel.value) || { type: sel.value };

    if (selected.type === 'qris') {
      hint.textContent = selected.note || 'Scan QRIS lalu unggah bukti pembayaran.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] text-center space-y-1.5">
          ${selected.qris_image ? `<img src="${KK.escapeHtml(selected.qris_image)}" alt="QRIS ${KK.escapeHtml(selected.qris_merchant || 'Pembayaran')}" loading="lazy" decoding="async" class="w-40 mx-auto rounded-xl" />` : ''}
          <div class="text-[11px] font-bold">${KK.escapeHtml(selected.qris_merchant || 'QRIS')}</div>
          ${selected.qris_nmid ? `<div class="text-[10px] text-stone-500">NMID: ${KK.escapeHtml(selected.qris_nmid)}</div>` : ''}
        </div>
      `;
    } else if (selected.type === 'transfer_bank') {
      hint.textContent = selected.note || `Transfer ke ${selected.bank_name || 'Bank'} ${selected.account_number || ''} a.n. ${selected.account_holder || '-'}.`;
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">${KK.escapeHtml(selected.bank_name || 'Transfer Bank')}</div>
          <div>No. Rekening: <strong class="kk-price">${KK.escapeHtml(selected.account_number || '-')}</strong></div>
          <div>Atas Nama: <strong>${KK.escapeHtml(selected.account_holder || '-')}</strong></div>
        </div>
      `;
    } else {
      hint.textContent = selected.note || s.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">Cash on Delivery (COD)</div>
          <div class="text-stone-600">Siapkan uang tunai pas saat pesanan diterima. Tidak perlu unggah bukti transfer, pastikan nomor WhatsApp aktif.</div>
        </div>
      `;
    }
  }

  // Cart & Product Helpers
  window.__addSingleToCart = function (productId) {
    const p = (bootData?.catalog || []).find((x) => x.id === productId);
    if (!p) return;
    const sel = document.getElementById(`single-var-${productId}`);
    const variantId = Number(sel?.value || p.variants?.[0]?.id);
    const variant = (p.variants || []).find((v) => v.id === variantId);
    if (!variant || variant.stock_qty <= 0) {
      KK.toast('Stok varian sedang habis.', 'warn');
      return;
    }

    const cart = KK.getCart();
    const key = `single-${productId}-${variantId}`;
    const existing = cart.find((c) => c.key === key);
    const unitPrice = Number(p.base_price) + Number(variant.extra_price || 0);
    if (existing) {
      existing.quantity += 1;
    } else if (sel.value === 'cod') {
      hint.textContent = s.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">Cash on Delivery (COD)</div>
          <div class="text-stone-600">Siapkan uang tunai pas saat pesanan diterima. Tidak perlu unggah bukti transfer, pastikan nomor WhatsApp aktif.</div>
        </div>
      `;
    } else {
      cart.push({
        key,
        product_id: p.id,
        variant_id: variant.id,
        name: p.name,
        variant_summary: variant.name,
        unit_price: unitPrice,
        quantity: 1,
      });
    }
    KK.saveCart(cart);
    renderCart();
    KK.toast(`${p.name} (${variant.name}) masuk keranjang!`, 'success');
  };

  window.__adjBundle = function (productId, variantId, delta, maxCount) {
    const map = bundleDraftCounts[productId] || {};
    const cur = Number(map[variantId] || 0);
    const sum = Object.values(map).reduce((a, b) => a + Number(b || 0), 0);
    if (delta > 0 && sum >= maxCount) {
      KK.toast(`Total kombinasi paket sudah ${maxCount} pcs.`, 'warn');
      return;
    }
    if (delta < 0 && cur <= 0) return;
    map[variantId] = cur + delta;
    bundleDraftCounts[productId] = map;

    const newSum = sum + delta;
    const qEl = document.getElementById(`bqty-${productId}-${variantId}`);
    if (qEl) qEl.textContent = String(map[variantId]);
    const cEl = document.getElementById(`bundle-counter-${productId}`);
    if (cEl) {
      cEl.textContent = `${newSum} / ${maxCount} pcs`;
      cEl.className = newSum === maxCount ? 'text-emerald-600' : 'text-[#EA580C]';
    }
  };

  window.__addBundleToCart = function (productId) {
    const p = (bootData?.catalog || []).find((x) => x.id === productId);
    if (!p || !p.bundle) return;
    const map = bundleDraftCounts[productId] || {};
    const breakdown = (p.bundle.allowed_variants || [])
      .filter((v) => Number(map[v.id] || 0) > 0)
      .map((v) => ({ variant_id: v.id, variant_name: v.name, qty: Number(map[v.id]) }));

    const sum = breakdown.reduce((a, b) => a + b.qty, 0);
    if (sum !== Number(p.bundle.item_count)) {
      KK.toast(`Pilih tepat ${p.bundle.item_count} pcs varian untuk paket ini.`, 'warn');
      return;
    }

    const summary = breakdown.map((b) => `${b.qty}x ${b.variant_name}`).join(', ');
    const key = `bundle-${p.id}-${summary}`;
    const cart = KK.getCart();
    const existing = cart.find((c) => c.key === key);
    if (existing) {
      existing.quantity += 1;
    } else if (sel.value === 'cod') {
      hint.textContent = s.cod_note || 'Bayar tunai langsung saat pesanan tiba atau saat pengambilan di stand.';
      preview.innerHTML = `
        <div class="p-3 rounded-xl border border-[#F3E5CE] bg-[#FEF6E4]/60 text-xs space-y-1">
          <div class="font-bold text-[#5C3317]">Cash on Delivery (COD)</div>
          <div class="text-stone-600">Siapkan uang tunai pas saat pesanan diterima. Tidak perlu unggah bukti transfer, pastikan nomor WhatsApp aktif.</div>
        </div>
      `;
    } else {
      cart.push({
        key,
        product_id: p.id,
        is_bundle: true,
        name: p.name,
        variant_summary: summary,
        bundle_variants: breakdown.map((b) => ({ variant_id: b.variant_id, qty: b.qty })),
        unit_price: Number(p.bundle.bundle_price),
        quantity: 1,
      });
    }
    KK.saveCart(cart);
    renderCart();
    KK.toast(`${p.name} masuk keranjang!`, 'success');
    window.openCartDrawer();
  };

  function renderCart() {
    const listEl = document.getElementById('cart-items-list');
    const promoBox = document.getElementById('cart-promo-box');
    const totalsBox = document.getElementById('cart-totals-box');
    const form = document.getElementById('checkout-form');
    if (!listEl) return;

    const cart = KK.getCart();
    if (!cart.length) {
      listEl.innerHTML = '<div class="text-center py-8 text-xs text-stone-500">Keranjang belanja masih kosong.</div>';
      promoBox.classList.add('hidden');
      totalsBox.classList.add('hidden');
      form.classList.add('hidden');
      appliedPromo = null;
      return;
    }

    promoBox.classList.remove('hidden');
    totalsBox.classList.remove('hidden');
    form.classList.remove('hidden');

    listEl.innerHTML = cart
      .map(
        (it, idx) => `
      <div class="p-3.5 rounded-2xl kk-glass-subtle flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="font-bold text-sm text-[#5C3317] truncate">${KK.escapeHtml(it.name)}</div>
          <div class="text-xs text-stone-500">${KK.escapeHtml(it.variant_summary)} • ${KK.formatRp(it.unit_price)}</div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" onclick="window.__cartQty(${idx}, -1)" class="w-7 h-7 rounded-full kk-btn-glass !min-h-0 flex items-center justify-center text-xs">-</button>
          <span class="text-xs font-extrabold w-5 text-center">${it.quantity}</span>
          <button type="button" onclick="window.__cartQty(${idx}, 1)" class="w-7 h-7 rounded-full kk-btn-glass !min-h-0 flex items-center justify-center text-xs">+</button>
        </div>
      </div>`
      )
      .join('');

    const subtotal = cart.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0);
    const discount = appliedPromo ? Number(appliedPromo.discount_amount || 0) : 0;
    const total = Math.max(0, subtotal - discount);

    document.getElementById('cart-subtotal').textContent = KK.formatRp(subtotal);
    document.getElementById('cart-discount').textContent = `-${KK.formatRp(discount)}`;
    document.getElementById('cart-total').textContent = KK.formatRp(total);
  }

  window.__cartQty = function (idx, delta) {
    const cart = KK.getCart();
    if (!cart[idx]) return;
    cart[idx].quantity += delta;
    if (cart[idx].quantity <= 0) cart.splice(idx, 1);
    appliedPromo = null;
    KK.saveCart(cart);
    renderCart();
  };

  function bindCheckoutControls() {
    const deliverySel = document.getElementById('co-delivery');
    if (deliverySel) {
      deliverySel.addEventListener('change', () => {
        const addr = document.getElementById('co-address');
        if (deliverySel.value === 'pickup') {
          addr.value = bootData?.settings?.pickup_address || 'Stand KETELA KITA';
        } else {
          addr.value = '';
        }
      });
    }

    const paySel = document.getElementById('co-payment');
    if (paySel) paySel.addEventListener('change', updatePaymentPreview);

    const promoBtn = document.getElementById('apply-promo-btn');
    if (promoBtn) {
      promoBtn.addEventListener('click', async () => {
        const code = document.getElementById('checkout-promo-input').value.trim();
        const fb = document.getElementById('promo-feedback');
        const cart = KK.getCart();
        const subtotal = cart.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0);
        try {
          const res = await KK.api('/api/promo/validate', {
            method: 'POST',
            body: { code, subtotal },
          });
          appliedPromo = { code: res.promo.code, discount_amount: res.discount_amount };
          fb.innerHTML = `<span class="text-emerald-600 font-bold">Kode ${KK.escapeHtml(res.promo.code)} diterapkan! Hemat ${KK.formatRp(res.discount_amount)}.</span>`;
          renderCart();
        } catch (err) {
          appliedPromo = null;
          fb.innerHTML = `<span class="text-red-600 font-semibold">${KK.escapeHtml(err.message)}</span>`;
          renderCart();
        }
      });
    }

    const form = document.getElementById('checkout-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cart = KK.getCart();
        if (!cart.length) return;
        const btn = document.getElementById('co-submit-btn');
        btn.disabled = true;
        try {
          const res = await KK.api('/api/orders', {
            method: 'POST',
            body: {
              customer_name: document.getElementById('co-name').value.trim(),
              customer_whatsapp: document.getElementById('co-wa').value.trim(),
              delivery_method: document.getElementById('co-delivery').value,
              delivery_address: document.getElementById('co-address').value.trim(),
              notes: document.getElementById('co-notes').value.trim(),
              payment_method: document.getElementById('co-payment').value,
              promo_code: appliedPromo?.code || '',
              items: cart.map((c) => ({
                product_id: c.product_id,
                variant_id: c.variant_id || undefined,
                quantity: c.quantity,
                bundle_variants: c.bundle_variants || undefined,
              })),
            },
          });
          KK.saveCart([]);
          appliedPromo = null;
          renderCart();
          window.closeCartDrawer();
          openPaymentInstructionModal(res.order, res.payment_info);
          KK.toast(`Pesanan ${res.order.order_code} berhasil dibuat!`, 'success');
        } catch (err) {
          KK.toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    }
  }

  function openPaymentInstructionModal(order, paymentInfo) {
    const modal = document.getElementById('payment-instruction-modal');
    const body = document.getElementById('payment-instruction-body');
    const isQris = order.payment_method === 'qris';
    const isCod = order.payment_method === 'cod';

    body.innerHTML = `
      <div class="space-y-4">
        <div class="pr-8">
          <span class="kk-kicker">Pesanan Berhasil Dibuat</span>
          <h3 class="kk-display text-2xl text-[#5C3317] mt-1">${KK.escapeHtml(order.order_code)}</h3>
          <div class="kk-price text-xl font-extrabold text-[#EA580C] mt-1">Total: ${KK.formatRp(order.total_amount)}</div>
        </div>

        <div class="p-4 rounded-2xl kk-glass-subtle text-xs space-y-2">
          ${
            isCod
              ? `<div class="space-y-1.5">
                  <div><strong>Metode:</strong> Cash on Delivery (COD — Bayar Tunai di Tempat)</div>
                  <div><strong>Pengiriman:</strong> ${order.delivery_method === 'delivery' ? 'Diantar ke Alamat' : 'Ambil di Stand'} (${KK.escapeHtml(order.delivery_address)})</div>
                  <div class="text-stone-600 pt-1">${KK.escapeHtml(paymentInfo.cod_note || 'Siapkan uang tunai sesuai total pembayaran saat pesanan diterima.')}</div>
                </div>`
              : isQris
                ? `<div class="text-center space-y-2">
                    ${paymentInfo.qris_image ? `<img src="${KK.escapeHtml(paymentInfo.qris_image)}" alt="QRIS ${KK.escapeHtml(paymentInfo.qris_merchant || 'Pembayaran')}" loading="lazy" decoding="async" class="w-48 mx-auto rounded-xl" />` : ''}
                    <div class="font-bold">${KK.escapeHtml(paymentInfo.qris_merchant || 'QRIS')}</div>
                    ${paymentInfo.qris_nmid ? `<div class="text-stone-500">NMID: ${KK.escapeHtml(paymentInfo.qris_nmid)}</div>` : ''}
                    ${paymentInfo.qris_note ? `<div class="text-stone-600 pt-1">${KK.escapeHtml(paymentInfo.qris_note)}</div>` : ''}
                  </div>`
                : `<div><strong>Bank:</strong> ${KK.escapeHtml(paymentInfo.bank_name || '-')}</div>
                   <div><strong>No. Rekening:</strong> <span class="font-extrabold text-sm">${KK.escapeHtml(paymentInfo.bank_account_number || '-')}</span></div>
                   <div><strong>Atas Nama:</strong> ${KK.escapeHtml(paymentInfo.bank_account_holder || '-')}</div>
                   ${paymentInfo.note ? `<div class="text-stone-600 pt-1">${KK.escapeHtml(paymentInfo.note)}</div>` : ''}`
          }
        </div>

        ${
          isCod
            ? `<div class="pt-2 border-t border-[#F3E5CE] space-y-3">
                <p class="text-xs text-stone-600">Pesanan COD Anda langsung diteruskan ke admin untuk diproses. Tidak perlu unggah bukti pembayaran.</p>
                <button type="button" onclick="closePaymentModal()" class="w-full kk-btn-primary py-3 rounded-full text-sm">Selesai &amp; Tutup</button>
              </div>`
            : `<form id="modal-proof-upload" class="space-y-3 pt-2 border-t border-[#F3E5CE]">
                <div class="text-xs font-bold text-[#5C3317]">Unggah Bukti Pembayaran</div>
                <input type="text" name="sender_name" value="${KK.escapeHtml(order.customer_name)}" required placeholder="Nama pengirim" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                <input type="text" name="transfer_note" placeholder="Catatan transfer (opsional)" class="w-full px-3 py-2 rounded-xl border border-stone-300 text-sm" />
                <input type="file" name="proof" accept="image/jpeg,image/png,image/webp" required class="w-full text-xs" />
                <button type="submit" class="w-full kk-btn-primary py-3 rounded-full text-sm">Kirim Bukti Pembayaran</button>
              </form>`
        }
      </div>
    `;
    modal.classList.remove('hidden');

    const proofForm = document.getElementById('modal-proof-upload');
    if (proofForm) {
      proofForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const fd = new FormData(e.target);
          await KK.api(`/api/orders/${encodeURIComponent(order.order_code)}/payment-proof`, {
            method: 'POST',
            body: fd,
          });
          KK.toast('Bukti pembayaran diterima! Admin akan segera memverifikasi.', 'success');
          window.closePaymentModal();
        } catch (err) {
          KK.toast(err.message, 'error');
        }
      });
    }
  }

  window.openDetailModal = function (productId) {
    const p = (bootData?.catalog || []).find((x) => x.id === productId);
    if (!p) return;
    const body = document.getElementById('product-detail-body');
    body.innerHTML = `
      <div class="space-y-4">
        <img src="${KK.escapeHtml(p.primary_image || '/images/ketela-original.jpg')}" alt="${KK.escapeHtml(p.name)}" decoding="async" class="w-full h-64 object-cover rounded-2xl" />
        <h3 class="kk-display text-2xl text-[#5C3317]">${KK.escapeHtml(p.name)}</h3>
        <div class="kk-price text-xl font-extrabold text-[#EA580C]">${KK.formatRp(p.base_price)}</div>
        <p class="text-sm text-stone-600 leading-relaxed">${KK.escapeHtml(p.description)}</p>
        ${
          (p.variants || []).length
            ? `<div class="space-y-1.5 text-xs">
                <div class="font-bold text-[#5C3317]">Varian &amp; Stok Tersedia:</div>
                ${p.variants.map((v) => `<div>• <strong>${KK.escapeHtml(v.name)}</strong> — Stok ${v.stock_qty} pcs</div>`).join('')}
              </div>`
            : ''
        }
      </div>
    `;
    document.getElementById('product-detail-modal').classList.remove('hidden');
  };

  window.closeDetailModal = function () {
    document.getElementById('product-detail-modal').classList.add('hidden');
  };
  window.openCartDrawer = function () {
    renderCart();
    document.getElementById('cart-drawer').classList.remove('hidden');
  };
  window.closeCartDrawer = function () {
    document.getElementById('cart-drawer').classList.add('hidden');
  };
  window.closePaymentModal = function () {
    document.getElementById('payment-instruction-modal').classList.add('hidden');
  };

  document.addEventListener('DOMContentLoaded', init);
})();
