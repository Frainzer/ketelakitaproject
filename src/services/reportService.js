const { buildWorkbookXlsx } = require('./xlsxBuilder');

function formatPaymentMethodLabel(method) {
  if (method === 'transfer_bank') return 'Transfer Bank';
  if (method === 'qris') return 'QRIS';
  if (method === 'cod') return 'Cash on Delivery (COD)';
  if (method === 'bayar_langsung') return 'Bayar Langsung';
  return method || '-';
}

function getBiSummary(db, { period = 'daily', includeSimulated = true } = {}) {
  const simFilter = includeSimulated ? '' : 'AND is_simulated = 0';

  const revenueRow = db.prepare(`
    SELECT
      COUNT(*) AS paid_orders,
      COALESCE(SUM(total_amount), 0) AS gross_revenue,
      COALESCE(SUM(discount_amount), 0) AS total_discount,
      COALESCE(SUM(subtotal), 0) AS gross_subtotal
    FROM orders
    WHERE payment_status = 'Berhasil'
      AND order_status != 'Dibatalkan'
      ${simFilter}
  `).get();

  const allOrdersRow = db.prepare(`
    SELECT
      COUNT(*) AS total_orders,
      SUM(CASE WHEN order_status = 'Selesai' THEN 1 ELSE 0 END) AS completed_orders,
      SUM(CASE WHEN order_status = 'Dibatalkan' THEN 1 ELSE 0 END) AS cancelled_orders,
      SUM(CASE WHEN payment_status = 'Menunggu Verifikasi' THEN 1 ELSE 0 END) AS pending_verifications
    FROM orders
    WHERE 1=1 ${simFilter}
  `).get();

  const expenseRow = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total_expenses FROM expenses').get();

  const grossRevenue = Number(revenueRow.gross_revenue || 0);
  const totalExpenses = Number(expenseRow.total_expenses || 0);
  const netProfit = grossRevenue - totalExpenses;
  const paidOrders = Number(revenueRow.paid_orders || 0);
  const avgOrderValue = paidOrders > 0 ? Math.round(grossRevenue / paidOrders) : 0;

  let dateExpr = "substr(created_at, 1, 10)";
  if (period === 'monthly') {
    dateExpr = "substr(created_at, 1, 7)";
  } else if (period === 'weekly') {
    dateExpr = "strftime('%Y-W%W', created_at)";
  }

  const trend = db.prepare(`
    SELECT
      ${dateExpr} AS bucket,
      COUNT(*) AS order_count,
      COALESCE(SUM(total_amount), 0) AS revenue
    FROM orders
    WHERE payment_status = 'Berhasil'
      AND order_status != 'Dibatalkan'
      ${simFilter}
    GROUP BY bucket
    ORDER BY bucket ASC
  `).all();

  const paymentBreakdown = db.prepare(`
    SELECT
      payment_method,
      COUNT(*) AS count,
      COALESCE(SUM(total_amount), 0) AS total
    FROM orders
    WHERE payment_status = 'Berhasil'
      AND order_status != 'Dibatalkan'
      ${simFilter}
    GROUP BY payment_method
  `).all().map((r) => ({
    ...r,
    label: formatPaymentMethodLabel(r.payment_method),
  }));

  const topProducts = db.prepare(`
    SELECT
      oi.item_name,
      oi.variant_summary,
      SUM(oi.quantity) AS total_qty,
      SUM(oi.subtotal) AS total_sales
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE o.payment_status = 'Berhasil'
      AND o.order_status != 'Dibatalkan'
      ${includeSimulated ? '' : 'AND o.is_simulated = 0'}
    GROUP BY oi.item_name, oi.variant_summary
    ORDER BY total_sales DESC
    LIMIT 10
  `).all();

  const expensesByCategory = db.prepare(`
    SELECT category, COALESCE(SUM(amount), 0) AS total
    FROM expenses
    GROUP BY category
    ORDER BY total DESC
  `).all();

  return {
    period,
    include_simulated: includeSimulated,
    summary: {
      gross_revenue: grossRevenue,
      gross_subtotal: Number(revenueRow.gross_subtotal || 0),
      total_discount: Number(revenueRow.total_discount || 0),
      total_expenses: totalExpenses,
      net_profit: netProfit,
      paid_orders: paidOrders,
      total_orders: Number(allOrdersRow.total_orders || 0),
      completed_orders: Number(allOrdersRow.completed_orders || 0),
      cancelled_orders: Number(allOrdersRow.cancelled_orders || 0),
      pending_verifications: Number(allOrdersRow.pending_verifications || 0),
      avg_order_value: avgOrderValue,
    },
    trend,
    payment_breakdown: paymentBreakdown,
    top_products: topProducts,
    expenses_by_category: expensesByCategory,
  };
}

function getExportOrders(db, { includeSimulated = true } = {}) {
  const simWhere = includeSimulated ? '' : 'WHERE is_simulated = 0';
  return db.prepare(`
    SELECT order_code, created_at, customer_name, customer_whatsapp, delivery_method,
           subtotal, discount_amount, total_amount, payment_method, payment_status,
           order_status, is_simulated
    FROM orders
    ${simWhere}
    ORDER BY created_at DESC, id DESC
  `).all();
}

function csvCell(val) {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

function exportOrdersCsv(db, { includeSimulated = true } = {}) {
  const headers = [
    'Kode Pesanan',
    'Tanggal',
    'Pelanggan',
    'WhatsApp',
    'Pengiriman',
    'Subtotal',
    'Diskon',
    'Total Bayar',
    'Metode Bayar',
    'Status Pembayaran',
    'Status Pesanan',
    'Tipe Data',
  ];
  const orders = getExportOrders(db, { includeSimulated });
  const lines = [headers.map(csvCell).join(';')];

  for (const o of orders) {
    lines.push(
      [
        o.order_code,
        o.created_at,
        o.customer_name,
        o.customer_whatsapp,
        o.delivery_method === 'delivery' ? 'Kirim' : 'Ambil Langsung',
        Number(o.subtotal || 0),
        Number(o.discount_amount || 0),
        Number(o.total_amount || 0),
        formatPaymentMethodLabel(o.payment_method),
        o.payment_status,
        o.order_status,
        o.is_simulated ? 'Simulasi Demo' : 'Transaksi Nyata',
      ]
        .map(csvCell)
        .join(';')
    );
  }

  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(lines.join('\r\n'), 'utf8')]);
}

function exportOrdersXlsx(db, { includeSimulated = true } = {}) {
  const headers = [
    'Kode Pesanan',
    'Tanggal',
    'Pelanggan',
    'WhatsApp',
    'Pengiriman',
    'Subtotal',
    'Diskon',
    'Total Bayar',
    'Metode Bayar',
    'Status Pembayaran',
    'Status Pesanan',
    'Tipe Data',
  ];
  const orders = getExportOrders(db, { includeSimulated });
  const bi = getBiSummary(db, { period: 'daily', includeSimulated });

  const ordersRows = [
    headers.map((h) => ({ value: h, style: 2 })),
  ];

  for (const o of orders) {
    ordersRows.push([
      { value: o.order_code, style: 1 },
      { value: o.created_at, style: 1 },
      { value: o.customer_name, style: 1 },
      { value: o.customer_whatsapp, style: 1 },
      { value: o.delivery_method === 'delivery' ? 'Kirim' : 'Ambil Langsung', style: 1 },
      { value: Number(o.subtotal || 0), style: 3 },
      { value: Number(o.discount_amount || 0), style: 3 },
      { value: Number(o.total_amount || 0), style: 3 },
      { value: formatPaymentMethodLabel(o.payment_method), style: 1 },
      { value: o.payment_status, style: 1 },
      { value: o.order_status, style: 1 },
      { value: o.is_simulated ? 'Simulasi Demo' : 'Transaksi Nyata', style: 1 },
    ]);
  }

  const lastDataRow = Math.max(2, ordersRows.length);
  ordersRows.push([
    { value: 'TOTAL', style: 4 },
    { value: '', style: 4 },
    { value: '', style: 4 },
    { value: '', style: 4 },
    { value: '', style: 4 },
    { formula: orders.length ? `SUM(F2:F${lastDataRow})` : 'SUM(F2:F2)', style: 5 },
    { formula: orders.length ? `SUM(G2:G${lastDataRow})` : 'SUM(G2:G2)', style: 5 },
    { formula: orders.length ? `SUM(H2:H${lastDataRow})` : 'SUM(H2:H2)', style: 5 },
    { value: '', style: 4 },
    { value: '', style: 4 },
    { value: '', style: 4 },
    { value: '', style: 4 },
  ]);

  const summaryRows = [
    [{ value: 'Ringkasan Keuangan', style: 2 }, { value: 'Nilai', style: 2 }],
    [{ value: 'Total Pesanan', style: 1 }, { value: bi.summary.total_orders, style: 1 }],
    [{ value: 'Pesanan Terbayar', style: 1 }, { value: bi.summary.paid_orders, style: 1 }],
    [{ value: 'Pendapatan Kotor (Terbayar)', style: 1 }, { value: bi.summary.gross_revenue, style: 3 }],
    [{ value: 'Total Diskon Promo', style: 1 }, { value: bi.summary.total_discount, style: 3 }],
    [{ value: 'Total Pengeluaran Operasional', style: 1 }, { value: bi.summary.total_expenses, style: 3 }],
    [{ value: 'Estimasi Laba Bersih', style: 4 }, { value: bi.summary.net_profit, style: 5 }],
  ];

  return buildWorkbookXlsx({ ordersRows, summaryRows });
}

module.exports = {
  formatPaymentMethodLabel,
  getBiSummary,
  exportOrdersCsv,
  exportOrdersXlsx,
};
