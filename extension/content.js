let debugOverlayEl = null;

function getCartStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem('ketela_kita_cart_v1') || '[]');
    if (!Array.isArray(parsed)) return { cartCount: 0, cartLines: 0 };
    const cartCount = parsed.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    return { cartCount, cartLines: parsed.length };
  } catch {
    return { cartCount: 0, cartLines: 0 };
  }
}

function toggleOverlay() {
  if (debugOverlayEl) {
    debugOverlayEl.remove();
    debugOverlayEl = null;
    document.querySelectorAll('[data-kk-debug-outline]').forEach((el) => {
      el.style.outline = '';
      el.removeAttribute('data-kk-debug-outline');
    });
    return false;
  }

  document.querySelectorAll('section, nav, footer').forEach((el) => {
    el.setAttribute('data-kk-debug-outline', '1');
    el.style.outline = '1px dashed rgba(234, 88, 12, 0.45)';
  });

  const { cartCount, cartLines } = getCartStats();
  debugOverlayEl = document.createElement('div');
  debugOverlayEl.id = 'kk-dev-overlay-bar';
  debugOverlayEl.style.cssText =
    'position:fixed;bottom:12px;right:12px;z-index:99999;background:#5C3317;color:#FEF6E4;padding:8px 12px;border-radius:10px;font:12px/1.4 sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.25);';
  debugOverlayEl.textContent = `KETELA KITA Debug • ${window.location.pathname} • Keranjang: ${cartCount} pcs (${cartLines} baris)`;
  document.body.appendChild(debugOverlayEl);
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'GET_PAGE_DEBUG_INFO') {
    const { cartCount, cartLines } = getCartStats();
    sendResponse({
      pathname: window.location.pathname,
      title: document.title,
      cartCount,
      cartLines,
      formsCount: document.forms.length,
      imagesCount: document.images.length,
      overlayActive: Boolean(debugOverlayEl),
    });
  } else if (msg.type === 'TOGGLE_DEBUG_OVERLAY') {
    const active = toggleOverlay();
    sendResponse({ overlayActive: active });
  }
});
