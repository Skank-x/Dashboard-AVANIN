'use strict';

// =========================================================================
// 2. SECURITY, FORMATTING, COD RISK CHECK & ANALYTICS ENGINE
// =========================================================================
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCurrency(amount) {
  return `${Math.round(Number(amount || 0)).toLocaleString('en-US')} ج.م`;
}

function formatDateAr(isoString) {
  try {
    const d = new Date(isoString);
    return new Intl.DateTimeFormat('ar-EG', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit'
    }).format(d);
  } catch {
    return isoString || '';
  }
}

function formatShortDateAr(isoString, includeYear = false) {
  try {
    const d = new Date(isoString);
    const opts = includeYear
      ? { day: 'numeric', month: 'short', year: '2-digit' }
      : { day: 'numeric', month: 'short' };
    return new Intl.DateTimeFormat('ar-EG', opts).format(d);
  } catch {
    return '';
  }
}

function buildWhatsAppUrl(egyptPhone, message) {
  const digits = String(egyptPhone || '').replace(/\D/g, '');
  const normalized = digits.startsWith('20')
    ? digits
    : digits.startsWith('0')
      ? `2${digits}`
      : `20${digits}`;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

function getOrderStatusMeta(key) {
  return ORDER_STATUSES.find(s => s.key === key) || ORDER_STATUSES[0];
}

function getCustomStatusMeta(key) {
  return CUSTOM_STATUSES.find(s => s.key === key) || CUSTOM_STATUSES[0];
}

function getOrderCollectAmount(order) {
  if (!order) return 0;
  if (order.payment_method === 'deposit_50') {
    const rem = Number(order.remaining_amount);
    if (Number.isFinite(rem) && rem >= 0) return rem;
    return Math.max(0, Number(order.total_amount || 0) - Number(order.deposit_amount || 0));
  }
  return Number(order.total_amount || 0);
}

function getOrderPaymentBadgeHtml(order) {
  if (!order || order.payment_method !== 'deposit_50') {
    return '<span class="badge badge-cod">كاش عند الاستلام</span>';
  }
  if (order.deposit_verified) {
    return `<span class="badge badge-emerald tabular">ديبوزت مؤكد (${formatCurrency(order.deposit_amount)})</span>`;
  }
  return `<span class="badge badge-deposit tabular">ديبوزت للمراجعة (${formatCurrency(order.deposit_amount)})</span>`;
}

function buildGovLookup(govs) {
  const map = new Map();
  (govs || []).forEach(g => map.set(g.id, g.name));
  return (govId, fallbackName = '') => map.get(govId) || fallbackName || 'غير محدد';
}

function buildCategoryLookup(categories) {
  const map = new Map();
  (categories || []).forEach(c => map.set(c.id, c.name));
  return catId => map.get(catId) || 'عام';
}

function getCustomerOrderHistory(allOrders, phone, excludeOrderId = null) {
  const targetPhone = normalizePhoneDigits(phone);
  if (!targetPhone) return { cancelledCount: 0, deliveredCount: 0 };
  let cancelledCount = 0;
  let deliveredCount = 0;
  allOrders.forEach(o => {
    if (excludeOrderId && o.id === excludeOrderId) return;
    if (normalizePhoneDigits(o.customer_phone) === targetPhone) {
      if (o.status === 'cancelled') cancelledCount += 1;
      else if (o.status === 'delivered') deliveredCount += 1;
    }
  });
  return { cancelledCount, deliveredCount };
}

function calculateOrderProfit(order) {
  if (!order || order.status === 'cancelled') return { cost: 0, profit: 0 };
  let cost = Number(order.total_cost);
  if (!Number.isFinite(cost) || cost <= 0) {
    cost = (order.items || []).reduce((sum, it) => {
      const rawUnitCost = Number(it.unit_cost);
      const uCost =
        Number.isFinite(rawUnitCost) && rawUnitCost > 0
          ? rawUnitCost
          : Math.round(Number(it.unit_price || 0) * 0.45);
      return sum + uCost * Number(it.quantity || 1);
    }, 0);
  }
  const profit = Number(order.subtotal || 0) - cost;
  return { cost, profit };
}

// XSS-safe resilient image renderer (handled by global capture-phase error listener)
function renderResilientImg(url, altText, extraClass = '') {
  const safeAlt = escapeHtml(altText || 'صورة');
  const safeUrl = escapeHtml(url);
  if (!url) {
    return `<div class="img-fallback"><span>${safeAlt}</span></div>`;
  }
  return `<img src="${safeUrl}" alt="${safeAlt}" data-resilient-alt="${safeAlt}" class="${escapeHtml(extraClass)}" referrerpolicy="no-referrer" loading="lazy" />`;
}

function filterByTimeframe(items, timeframe) {
  if (timeframe === 'all') return items;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let cutoff = 0;
  if (timeframe === 'today') cutoff = startOfToday;
  else if (timeframe === '7d') cutoff = now.getTime() - 7 * 86400000;
  else if (timeframe === '30d') cutoff = now.getTime() - 30 * 86400000;
  else if (timeframe === 'year') cutoff = new Date(now.getFullYear(), 0, 1).getTime();
  return items.filter(item => new Date(item.created_at).getTime() >= cutoff);
}

function computeAnalytics(allOrders, allCustom, govs, timeframe = '30d') {
  const getGovName = buildGovLookup(govs);
  const orders = filterByTimeframe(allOrders, timeframe);
  const custom = filterByTimeframe(allCustom, timeframe);

  const nonCancelled = orders.filter(o => o.status !== 'cancelled');
  const totalRevenue = nonCancelled.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const netProductSales = nonCancelled.reduce((sum, o) => sum + Number(o.subtotal || 0), 0);
  const totalShipping = nonCancelled.reduce((sum, o) => sum + Number(o.shipping_fee || 0), 0);
  const verifiedDepositsTotal = nonCancelled
    .filter(o => o.payment_method === 'deposit_50' && o.deposit_verified)
    .reduce((sum, o) => sum + Number(o.deposit_amount || 0), 0);
  const pendingDepositsCount = nonCancelled.filter(
    o => o.payment_method === 'deposit_50' && !o.deposit_verified
  ).length;

  const totalProductCost = nonCancelled.reduce((sum, o) => sum + calculateOrderProfit(o).cost, 0);
  const realNetProfit = netProductSales - totalProductCost;
  const profitMargin = netProductSales > 0 ? Math.round((realNetProfit / netProductSales) * 100) : 0;

  const deliveredCount = orders.filter(o => o.status === 'delivered').length;
  const cancelledCount = orders.filter(o => o.status === 'cancelled').length;
  const activeOrdersCount = orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length;
  const aov = nonCancelled.length ? Math.round(totalRevenue / nonCancelled.length) : 0;

  const settledCount = deliveredCount + cancelledCount;
  const deliveryRate = settledCount ? Math.round((deliveredCount / settledCount) * 100) : 0;
  const returnRate = settledCount ? Math.round((cancelledCount / settledCount) * 100) : 0;

  const activeCustom = custom.filter(r => ['new', 'designing', 'quoted', 'approved'].includes(r.status)).length;
  const convertedCustom = custom.filter(r => r.status === 'converted').length;
  const customConversionRate = custom.length ? Math.round((convertedCustom / custom.length) * 100) : 0;

  const convertedRevenue = nonCancelled
    .filter(o => Boolean(o.source_custom_request_id))
    .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
  const regularRevenue = Math.max(0, totalRevenue - convertedRevenue);

  const phoneOrderCounts = {};
  allOrders.forEach(o => {
    const ph = normalizePhoneDigits(o.customer_phone);
    if (ph) phoneOrderCounts[ph] = (phoneOrderCounts[ph] || 0) + 1;
  });
  const uniquePhonesInPeriod = [...new Set(orders.map(o => normalizePhoneDigits(o.customer_phone)).filter(Boolean))];
  const repeatCustomers = uniquePhonesInPeriod.filter(ph => (phoneOrderCounts[ph] || 0) > 1).length;
  const newCustomers = uniquePhonesInPeriod.length - repeatCustomers;

  const statusCounts = ORDER_STATUSES.map(st => ({
    ...st,
    count: orders.filter(o => o.status === st.key).length
  }));

  const govMap = {};
  nonCancelled.forEach(o => {
    const name = getGovName(o.governorate_id, o.governorate_name);
    if (!govMap[name]) govMap[name] = { name, revenue: 0, orders: 0 };
    govMap[name].revenue += Number(o.total_amount || 0);
    govMap[name].orders += 1;
  });
  const topGovernorates = Object.values(govMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  const prodMap = {};
  nonCancelled.forEach(o => {
    (o.items || []).forEach(it => {
      const isCustom = it.product_id === 'custom_item';
      const key = isCustom ? '__custom_bespoke__' : it.title;
      const displayTitle = isCustom ? 'لوحات مقاس خاص مخصصة' : it.title;
      if (!prodMap[key]) {
        prodMap[key] = {
          title: displayTitle,
          image_url: resolveProductImageUrl(it.product_id, it.image_url),
          units: 0,
          revenue: 0
        };
      }
      prodMap[key].units += Number(it.quantity || 1);
      prodMap[key].revenue += Number(it.unit_price || 0) * Number(it.quantity || 1);
    });
  });
  const totalItemRev = Object.values(prodMap).reduce((s, p) => s + p.revenue, 0) || 1;
  const topPaintings = Object.values(prodMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)
    .map(p => ({ ...p, share: Math.round((p.revenue / totalItemRev) * 100) }));

  // Year-aware bucketing prevents colliding dates across years
  const bucketMap = new Map();
  const sortedOrders = [...nonCancelled].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const yearsSet = new Set(sortedOrders.map(o => new Date(o.created_at).getFullYear()));
  const multiYear = timeframe === 'all' || yearsSet.size > 1;

  sortedOrders.forEach(o => {
    const d = new Date(o.created_at);
    const key =
      timeframe === 'today'
        ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`
        : `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const label =
      timeframe === 'today'
        ? new Intl.DateTimeFormat('ar-EG', { hour: 'numeric' }).format(d)
        : formatShortDateAr(o.created_at, multiYear);
    if (!bucketMap.has(key)) bucketMap.set(key, { label, revenue: 0, orders: 0 });
    const b = bucketMap.get(key);
    b.revenue += Number(o.total_amount || 0);
    b.orders += 1;
  });
  const trendSeries = Array.from(bucketMap.values());

  return {
    timeframe,
    totalRevenue,
    netProductSales,
    totalProductCost,
    realNetProfit,
    profitMargin,
    totalShipping,
    verifiedDepositsTotal,
    pendingDepositsCount,
    totalOrders: orders.length,
    activeOrdersCount,
    deliveredCount,
    cancelledCount,
    aov,
    deliveryRate,
    returnRate,
    activeCustom,
    convertedCustom,
    customTotal: custom.length,
    customConversionRate,
    regularRevenue,
    convertedRevenue,
    newCustomers,
    repeatCustomers,
    statusCounts,
    topGovernorates,
    topPaintings,
    trendSeries
  };
}

// =========================================================================
// 3. APPLICATION STATE, PWA INSTALL, NAVIGATION, TOASTS & MODALS
// =========================================================================
const SECTION_META = {
  analytics: { title: 'التحليلات الشاملة', quickLabel: '+ لوحة جديدة', quickAction: () => openProductModal() },
  orders: { title: 'الأوردرات والديبوزت', quickLabel: 'تصدير شيت الشحن', quickAction: () => openExportShippingModal() },
  custom: { title: 'طلبات المقاس الخاص', quickLabel: 'عرض الأوردرات', quickAction: () => navigateTo('orders') },
  paintings: { title: 'إدارة اللوحات', quickLabel: '+ إضافة لوحة جديدة', quickAction: () => openProductModal() },
  categories: { title: 'إدارة الأقسام', quickLabel: '+ إضافة قسم', quickAction: () => openCategoryModal() },
  reels: { title: 'فيديوهات وتجارب العملاء', quickLabel: '+ إضافة فيديو', quickAction: () => openReelModal() },
  shipping: { title: 'أسعار الشحن (27 محافظة)', quickLabel: 'حفظ كل الأسعار', quickAction: () => saveAllShippingRates() },
  settings: { title: 'الإعدادات والديبوزت والـ SEO', quickLabel: 'حفظ الإعدادات', quickAction: () => saveStoreSettings() },
  account: { title: 'حساب المدير والأمان', quickLabel: 'حفظ بيانات الحساب', quickAction: () => saveAdminAccountForm() }
};

const AppState = {
  section: 'analytics',
  timeframe: '30d',
  trendMetric: 'revenue',
  orderStatusFilter: 'all',
  orderPaymentFilter: 'all',
  orderSearch: '',
  orderGovFilter: 'all',
  customStatusFilter: 'all',
  customSearch: '',
  paintingSearch: '',
  paintingCatFilter: 'all',
  shippingSearch: '',
  shippingDraft: null,
  shippingDirty: false,
  charts: { trend: null, status: null, gov: null },
  confirmCallback: null,
  activeObjectUrls: [],
  pwaDeferredPrompt: null,
  isStandalone: false
};

function trackObjectUrl(file) {
  const url = URL.createObjectURL(file);
  AppState.activeObjectUrls.push(url);
  return url;
}

function revokeAllModalObjectUrls() {
  while (AppState.activeObjectUrls.length > 0) {
    const u = AppState.activeObjectUrls.pop();
    try {
      URL.revokeObjectURL(u);
    } catch {
      // Ignore
    }
  }
}

function isRunningStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true
  );
}

function updatePwaInstallButtons() {
  AppState.isStandalone = isRunningStandalone();
  const buttons = document.querySelectorAll('.pwa-install-trigger');
  buttons.forEach(btn => {
    btn.classList.toggle('hidden', AppState.isStandalone);
  });
}

async function triggerPwaInstall() {
  if (AppState.isStandalone) {
    showToast('لوحة التحكم مثبّتة بالفعل كتطبيق على جهازك', 'info');
    return;
  }

  if (AppState.pwaDeferredPrompt) {
    try {
      AppState.pwaDeferredPrompt.prompt();
      const { outcome } = await AppState.pwaDeferredPrompt.userChoice;
      AppState.pwaDeferredPrompt = null;
      if (outcome === 'accepted') {
        showToast('تمت إضافة لوحة تحكم أفانين إلى الشاشة الرئيسية بنجاح');
        updatePwaInstallButtons();
      }
      return;
    } catch {
      AppState.pwaDeferredPrompt = null;
    }
  }

  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const stepsHtml = isIos
    ? `
      <ol style="margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:10px;font-size:14px;color:var(--navy-royal);line-height:1.7;">
        <li>اضغط على زر <strong>المشاركة (Share)</strong> أسفل متصفح Safari.</li>
        <li>اسحب للأسفل واختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong>.</li>
        <li>اضغط <strong>«إضافة» (Add)</strong> لتظهر أيقونة <strong>إدارة أفانين</strong> على شاشتك الرئيسية.</li>
      </ol>
    `
    : `
      <ol style="margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:10px;font-size:14px;color:var(--navy-royal);line-height:1.7;">
        <li>اضغط على قائمة المتصفح (الثلاث نقاط <strong>⋮</strong> أو الثلاث شرطات <strong>≡</strong> في Chrome أو Firefox أو Samsung Internet).</li>
        <li>اختر <strong>«تثبيت التطبيق»</strong> أو <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong>.</li>
        <li>اضغط <strong>«تثبيت»</strong> لتعمل لوحة التحكم كتطبيق مستقل بشاشة كاملة.</li>
      </ol>
    `;

  openModal({
    title: 'تثبيت لوحة التحكم على الشاشة الرئيسية',
    small: true,
    bodyHtml: `
      <p style="margin:0 0 12px;font-size:13.5px;color:var(--navy-muted);">
        يمكنك تثبيت لوحة إدارة أفانين على شاشة هاتفك الرئيسية للفتح السريع بضغطة واحدة بدون شريط المتصفح:
      </p>
      ${stepsHtml}
    `,
    footHtml: `<button type="button" class="btn btn-primary" id="pwa-guide-ok">فهمت</button>`,
    onMount(_, footEl) {
      footEl.querySelector('#pwa-guide-ok')?.addEventListener('click', closeModal);
    }
  });
}

function initPwaSupport() {
  updatePwaInstallButtons();

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration is optional in local file mode
    });
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    AppState.pwaDeferredPrompt = e;
    updatePwaInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    AppState.pwaDeferredPrompt = null;
    AppState.isStandalone = true;
    updatePwaInstallButtons();
    showToast('تم تثبيت تطبيق إدارة أفانين على الشاشة الرئيسية');
  });

  document.querySelectorAll('.pwa-install-trigger').forEach(btn => {
    btn.addEventListener('click', triggerPwaInstall);
  });
}

function showLoading(container, label = 'جاري تحميل البيانات...') {
  if (!container) return;
  container.innerHTML = `
    <div class="loading-state" role="status">
      <div class="spinner" aria-hidden="true"></div>
      <span>${escapeHtml(label)}</span>
    </div>
  `;
}

function showToast(message, type = 'success', action = null) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  if (action && action.label && typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      action.onClick();
      el.remove();
    });
    el.appendChild(btn);
  }
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-6px)';
    el.style.transition = 'all 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, 4400);
}

function openModal({ title, bodyHtml, footHtml = '', small = false, onMount = null }) {
  revokeAllModalObjectUrls();
  const backdrop = document.getElementById('modal-backdrop');
  const panel = document.getElementById('modal-panel');
  const titleEl = document.getElementById('modal-title-el');
  const bodyEl = document.getElementById('modal-body-el');
  const footEl = document.getElementById('modal-foot-el');

  panel.classList.toggle('modal-sm', Boolean(small));
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  footEl.innerHTML = footHtml;
  footEl.classList.toggle('hidden', !footHtml);
  backdrop.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  bodyEl.scrollTop = 0;

  if (typeof onMount === 'function') onMount(bodyEl, footEl);
}

function closeModal() {
  revokeAllModalObjectUrls();
  const backdrop = document.getElementById('modal-backdrop');
  backdrop.classList.add('hidden');
  document.body.style.overflow = '';
}

function openConfirm({ title = 'تأكيد الحذف', message, confirmLabel = 'تأكيد الحذف', onConfirm }) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  document.getElementById('confirm-ok-btn').textContent = confirmLabel;
  AppState.confirmCallback = onConfirm;
  document.getElementById('confirm-backdrop').classList.remove('hidden');
}

function closeConfirm() {
  document.getElementById('confirm-backdrop').classList.add('hidden');
  AppState.confirmCallback = null;
}

async function updateLiveBadges() {
  const [allOrders, allCustom, govs] = await Promise.all([
    StoreService.orders.getAll(),
    StoreService.customRequests.getAll(),
    StoreService.governorates.getAll()
  ]);

  const newOrdersCount = allOrders.filter(o => o.status === 'new').length;
  const activeCustomCount = allCustom.filter(r => ['new', 'designing', 'quoted', 'approved'].includes(r.status)).length;
  const totalNotifs = newOrdersCount + allCustom.filter(r => r.status === 'new').length;

  const setBadge = (id, count) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(count);
    el.classList.toggle('hidden', count <= 0);
  };
  setBadge('side-badge-orders', newOrdersCount);
  setBadge('bnav-badge-orders', newOrdersCount);
  setBadge('side-badge-custom', activeCustomCount);
  setBadge('bnav-badge-custom', activeCustomCount);
  setBadge('notif-bell-count', totalNotifs);
  renderNotificationsList(allOrders, allCustom, govs);
}

function renderNotificationsList(allOrders, allCustom, govs) {
  const list = document.getElementById('notif-list');
  if (!list) return;
  const getGovName = buildGovLookup(govs);
  const latestOrders = allOrders.filter(o => ['new', 'confirming'].includes(o.status)).slice(0, 3);
  const latestCustom = allCustom.filter(r => ['new', 'approved'].includes(r.status)).slice(0, 3);

  const items = [
    ...latestOrders.map(o => ({
      type: 'order',
      id: o.id,
      title: `أوردر جديد ${o.order_code} — ${o.customer_name}`,
      sub: `${getGovName(o.governorate_id, o.governorate_name)} · ${formatCurrency(o.total_amount)}${o.payment_method === 'deposit_50' ? ' · ديبوزت 50%' : ''}`,
      badge: getOrderStatusMeta(o.status)
    })),
    ...latestCustom.map(r => ({
      type: 'custom',
      id: r.id,
      title: `طلب مقاس خاص ${r.request_code} (${r.width_cm}×${r.height_cm} سم)`,
      sub: `هاتف: ${r.customer_phone}`,
      badge: getCustomStatusMeta(r.status)
    }))
  ];

  if (!items.length) {
    list.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:13px;">لا توجد تنبيهات جديدة حالياً</div>`;
    return;
  }

  list.innerHTML = items.map(it => `
    <button type="button" class="notif-item" data-notif-type="${it.type}" data-notif-id="${escapeHtml(it.id)}">
      <div>
        <div class="notif-title">${escapeHtml(it.title)}</div>
        <div class="notif-sub tabular">${escapeHtml(it.sub)}</div>
      </div>
      <span class="badge ${it.badge.badge}">${escapeHtml(it.badge.label)}</span>
    </button>
  `).join('');

  list.querySelectorAll('.notif-item').forEach(btn => {
    btn.addEventListener('click', async () => {
      toggleNotifications(false);
      const type = btn.dataset.notifType;
      const id = btn.dataset.notifId;
      if (type === 'order') {
        await navigateTo('orders');
        openOrderDetailsModal(id);
      } else {
        await navigateTo('custom');
        openCustomDetailsModal(id);
      }
    });
  });
}

function toggleNotifications(forceState) {
  const pop = document.getElementById('notif-popover');
  const bell = document.getElementById('notif-bell-btn');
  const show = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
  pop.classList.toggle('hidden', !show);
  bell.setAttribute('aria-expanded', String(show));
}

async function openMoreBottomSheet() {
  const [categories, reels] = await Promise.all([
    StoreService.categories.getAll(),
    StoreService.reels.getAll()
  ]);
  const acc = StoreService.auth.getAccount();

  const secondarySections = [
    { key: 'categories', label: 'إدارة الأقسام', sub: `${categories.length} أقسام نشطة` },
    { key: 'reels', label: 'فيديوهات وتجارب العملاء', sub: `${reels.length} فيديو من بيوت عملائنا` },
    { key: 'shipping', label: 'أسعار الشحن (27 محافظة)', sub: 'تعديل رسوم ومدة التوصيل لكل المحافظات' },
    { key: 'settings', label: 'الإعدادات والديبوزت والـ SEO', sub: 'الديبوزت 50%، تحسين الـ SEO، الواتساب، والبيكسل' },
    { key: 'account', label: 'حساب المدير والأمان', sub: `${acc.email}${acc.phone ? ` · ${acc.phone}` : ''}` }
  ];

  openModal({
    title: 'المزيد من الأقسام والإعدادات',
    small: true,
    bodyHtml: `
      <div class="more-sheet-list">
        ${secondarySections.map(s => `
          <button type="button" class="more-sheet-item" data-more-nav="${s.key}">
            <div>
              <div>${escapeHtml(s.label)}</div>
              <div style="font-size:12px;font-weight:400;color:var(--text-muted);margin-top:2px;">${escapeHtml(s.sub)}</div>
            </div>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
          </button>
        `).join('')}
        ${!AppState.isStandalone ? `
          <button type="button" class="more-sheet-item install" id="more-install-btn">
            <div>
              <div>تثبيت لوحة التحكم على الشاشة الرئيسية</div>
              <div style="font-size:12px;font-weight:400;color:var(--navy-muted);margin-top:2px;">افتح لوحة الإدارة كتطبيق مستقل بضغطة واحدة</div>
            </div>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
          </button>
        ` : ''}
        <button type="button" class="more-sheet-item danger" id="more-logout-btn">
          <span>تسجيل الخروج</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
        </button>
      </div>
    `,
    onMount(bodyEl) {
      bodyEl.querySelectorAll('[data-more-nav]').forEach(btn => {
        btn.addEventListener('click', () => {
          closeModal();
          navigateTo(btn.dataset.moreNav);
        });
      });
      bodyEl.querySelector('#more-install-btn')?.addEventListener('click', () => {
        closeModal();
        triggerPwaInstall();
      });
      bodyEl.querySelector('#more-logout-btn')?.addEventListener('click', () => {
        closeModal();
        handleLogout();
      });
    }
  });
}

function destroyCharts() {
  Object.keys(AppState.charts).forEach(k => {
    if (AppState.charts[k]) {
      AppState.charts[k].destroy();
      AppState.charts[k] = null;
    }
  });
}

async function navigateTo(sectionKey) {
  if (!SECTION_META[sectionKey]) sectionKey = 'analytics';

  if (AppState.section === 'shipping' && sectionKey !== 'shipping' && AppState.shippingDirty) {
    showToast('تذكير: لديك تعديلات غير محفوظة في أسعار الشحن', 'info');
  }

  AppState.section = sectionKey;
  toggleNotifications(false);

  document.querySelectorAll('.side-btn[data-section]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.section === sectionKey);
  });
  const moreSections = ['categories', 'reels', 'shipping', 'settings', 'account'];
  document.querySelectorAll('.bnav-btn[data-section]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.section === sectionKey);
  });
  const moreBtn = document.getElementById('bnav-more-btn');
  if (moreBtn) moreBtn.classList.toggle('active', moreSections.includes(sectionKey));

  const meta = SECTION_META[sectionKey];
  document.getElementById('topbar-section-title').textContent = meta.title;
  const quickBtn = document.getElementById('topbar-quick-action');
  quickBtn.textContent = meta.quickLabel;
  quickBtn.onclick = meta.quickAction;
  const sectionsWithOwnCta = ['orders', 'paintings', 'categories', 'reels', 'shipping', 'settings', 'account'];
  quickBtn.classList.toggle('topbar-dup-cta', sectionsWithOwnCta.includes(sectionKey));

  window.scrollTo({ top: 0, behavior: 'instant' });
  const main = document.getElementById('main-content');
  main.scrollTop = 0;
  main.classList.remove('page-enter');
  void main.offsetWidth;
  main.classList.add('page-enter');

  await renderCurrentSection(sectionKey !== 'shipping' || !AppState.shippingDirty);
  await updateLiveBadges();
}

async function renderCurrentSection(forceRefresh = false) {
  destroyCharts();
  const main = document.getElementById('main-content');
  switch (AppState.section) {
    case 'analytics': await renderAnalyticsView(main, forceRefresh); break;
    case 'orders': await renderOrdersView(main, forceRefresh); break;
    case 'custom': await renderCustomRequestsView(main, forceRefresh); break;
    case 'paintings': await renderPaintingsView(main, forceRefresh); break;
    case 'categories': await renderCategoriesView(main, forceRefresh); break;
    case 'reels': await renderReelsView(main, forceRefresh); break;
    case 'shipping': await renderShippingView(main, forceRefresh); break;
    case 'settings': await renderSettingsView(main, forceRefresh); break;
    case 'account': await renderAccountView(main); break;
  }
}

async function handleRealtimeEvent(table, payload) {
  await updateLiveBadges();

  if (table === 'orders' && payload.eventType === 'INSERT' && payload.new) {
    const o = payload.new;
    showToast(
      `وصل أوردر جديد ${o.order_code || ''} من ${o.customer_name || 'عميل'}${o.payment_method === 'deposit_50' ? ' (بديبوزت)' : ''}`,
      'success',
      {
        label: 'عرض',
        onClick: async () => {
          await navigateTo('orders');
          openOrderDetailsModal(o.id);
        }
      }
    );
  }

  if (table === 'custom_requests' && payload.eventType === 'INSERT' && payload.new) {
    const r = payload.new;
    showToast(
      `وصل طلب مقاس خاص جديد ${r.request_code || ''} (${r.width_cm}×${r.height_cm} سم)`,
      'info',
      {
        label: 'عرض',
        onClick: async () => {
          await navigateTo('custom');
          openCustomDetailsModal(r.id);
        }
      }
    );
  }

  const activeEl = document.activeElement;
  const isTyping =
    activeEl &&
    (activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.tagName === 'SELECT');
  const modalOpen = !document.getElementById('modal-backdrop')?.classList.contains('hidden');

  // If user is typing in search bar, update only results list without losing input focus
  if (table === 'orders' && AppState.section === 'orders') {
    const [allOrders, govs] = await Promise.all([
      StoreService.orders.getAll(true),
      StoreService.governorates.getAll()
    ]);
    const resultsWrap = document.getElementById('orders-results');
    if (resultsWrap) {
      resultsWrap.innerHTML = buildOrdersResultsHtml(allOrders, govs);
      bindOrdersResultsEvents(document.getElementById('main-content'), allOrders, govs);
      return;
    }
  }

  if (table === 'custom_requests' && AppState.section === 'custom') {
    const allReqs = await StoreService.customRequests.getAll(true);
    const resultsWrap = document.getElementById('custom-results');
    if (resultsWrap) {
      resultsWrap.innerHTML = buildCustomResultsHtml(allReqs);
      bindCustomResultsEvents(document.getElementById('main-content'));
      return;
    }
  }

  if (!isTyping && !modalOpen && AppState.section === 'analytics') {
    await renderCurrentSection(true);
  }
}

// =========================================================================
// 4. SECTION B: COMPREHENSIVE ANALYTICS DASHBOARD
// =========================================================================
async function renderAnalyticsView(container, forceRefresh = false) {
  const [allOrders, allCustom, govs] = await Promise.all([
    StoreService.orders.getAll(forceRefresh),
    StoreService.customRequests.getAll(forceRefresh),
    StoreService.governorates.getAll(forceRefresh)
  ]);

  const getGovName = buildGovLookup(govs);
  const stats = computeAnalytics(allOrders, allCustom, govs, AppState.timeframe);
  const timeframes = [
    { key: 'today', label: 'اليوم' },
    { key: '7d', label: 'آخر 7 أيام' },
    { key: '30d', label: 'آخر 30 يوم' },
    { key: 'year', label: 'هذا العام' },
    { key: 'all', label: 'الكل' }
  ];

  const latestOrders = allOrders.slice(0, 3);
  const latestCustom = allCustom.slice(0, 2);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">ملخص أداء المتجر والأرباح</h2>
        <p class="section-sub">متابعة لحظية للمبيعات، الديبوزت المحصّل، صافي الربح الحقيقي، والأوردرات مباشرة من قاعدة البيانات</p>
      </div>
      <div class="filter-scroll" style="margin-bottom:0;" role="tablist" aria-label="تصفية الفترة الزمنية">
        ${timeframes.map(tf => `
          <button type="button" role="tab" aria-selected="${AppState.timeframe === tf.key}" class="filter-tab ${AppState.timeframe === tf.key ? 'active' : ''}" data-tf="${tf.key}">
            ${tf.label}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="kpi-grid">
      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">إجمالي المبيعات</span>
          <span class="kpi-trend up tabular">${escapeHtml(timeframes.find(t => t.key === AppState.timeframe)?.label || '')}</span>
        </div>
        <div class="kpi-value tabular">${formatCurrency(stats.totalRevenue)}</div>
        <div class="kpi-sub tabular">شامل الشحن (${formatCurrency(stats.totalShipping)})</div>
      </article>

      <article class="card kpi-card kpi-card--highlight">
        <div class="kpi-top">
          <span class="kpi-label">صافي الربح الحقيقي</span>
          <span class="kpi-trend up tabular">هامش ${stats.profitMargin}%</span>
        </div>
        <div class="kpi-value tabular" style="color:var(--status-emerald);">${formatCurrency(stats.realNetProfit)}</div>
        <div class="kpi-sub tabular">بعد خصم تكلفة الإنتاج (${formatCurrency(stats.totalProductCost)})</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">صافي مبيعات اللوحات</span>
          <span class="kpi-trend up tabular">${stats.totalRevenue ? Math.round((stats.netProductSales / stats.totalRevenue) * 100) : 0}% من الإجمالي</span>
        </div>
        <div class="kpi-value tabular">${formatCurrency(stats.netProductSales)}</div>
        <div class="kpi-sub">قيمة اللوحات المباعة بدون الشحن</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">الديبوزت المؤكد تحصيله</span>
          <span class="kpi-trend ${stats.pendingDepositsCount > 0 ? 'warn' : 'up'} tabular">${stats.pendingDepositsCount > 0 ? `${stats.pendingDepositsCount} للمراجعة` : 'محدّث'}</span>
        </div>
        <div class="kpi-value tabular">${formatCurrency(stats.verifiedDepositsTotal)}</div>
        <div class="kpi-sub">إجمالي تحويلات الـ 50% المؤكدة</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">إجمالي الأوردرات</span>
          <span class="kpi-trend up tabular">${stats.totalOrders} أوردر</span>
        </div>
        <div class="kpi-value tabular">${stats.totalOrders}</div>
        <div class="kpi-sub tabular">نشطة: ${stats.activeOrdersCount} · تم تسليمها: ${stats.deliveredCount}</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">متوسط قيمة الأوردر</span>
          <span class="kpi-trend up tabular">متوسط الفاتورة</span>
        </div>
        <div class="kpi-value tabular">${formatCurrency(stats.aov)}</div>
        <div class="kpi-sub">متوسط الفاتورة للأوردرات المؤكدة</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">التسليم الناجح مقابل المرتجعات</span>
          <span class="kpi-trend ${stats.returnRate > 20 ? 'warn' : 'up'} tabular">مرتجع ${stats.returnRate}%</span>
        </div>
        <div class="kpi-value tabular">${stats.deliveryRate}%</div>
        <div class="kpi-sub tabular">تسليم (${stats.deliveredCount}) مقابل ملغي/مرتجع (${stats.cancelledCount})</div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">طلبات المقاس الخاص النشطة</span>
          <span class="kpi-trend up tabular">تحويل ${stats.customConversionRate}%</span>
        </div>
        <div class="kpi-value tabular">${stats.activeCustom}</div>
        <div class="kpi-sub tabular">تحويل ${stats.convertedCustom} من أصل ${stats.customTotal} طلب</div>
      </article>
    </div>

    <div class="summary-strip">
      <div class="card summary-metric">
        <span class="summary-metric-title">تكلفة الإنتاج والخامات (سري)</span>
        <span class="summary-metric-val tabular">${formatCurrency(stats.totalProductCost)}</span>
        <span class="summary-metric-meta">كانفاس وخشب وطباعة وتغليف</span>
      </div>
      <div class="card summary-metric">
        <span class="summary-metric-title">الأوردرات العادية مقابل المقاس الخاص</span>
        <span class="summary-metric-val tabular">${formatCurrency(stats.regularRevenue)} / ${formatCurrency(stats.convertedRevenue)}</span>
        <span class="summary-metric-meta">مساهمة المقاس الخاص المحوّل في الإيرادات</span>
      </div>
      <div class="card summary-metric">
        <span class="summary-metric-title">عملاء جدد مقابل عملاء متكررين</span>
        <span class="summary-metric-val tabular">${stats.newCustomers} جديد · ${stats.repeatCustomers} متكرر</span>
        <span class="summary-metric-meta">حسب رقم الهاتف المسجل في المتجر</span>
      </div>
    </div>

    <div class="charts-main-grid">
      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">مسار المبيعات والأوردرات</h3>
            <p class="card-subtitle">تطور الأداء خلال الفترة المختارة</p>
          </div>
          <div class="segmented" role="group" aria-label="تبديل مؤشر الرسم البياني">
            <button type="button" class="${AppState.trendMetric === 'revenue' ? 'active' : ''}" data-trend-metric="revenue">قيمة المبيعات (ج.م)</button>
            <button type="button" class="${AppState.trendMetric === 'orders' ? 'active' : ''}" data-trend-metric="orders">عدد الأوردرات</button>
          </div>
        </div>
        <div class="chart-wrap">
          <canvas id="chart-sales-trend" aria-label="رسم بياني لمسار المبيعات والأوردرات"></canvas>
        </div>
      </section>

      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">توزيع حالات الأوردرات</h3>
            <p class="card-subtitle">نسبة كل حالة من إجمالي الأوردرات</p>
          </div>
        </div>
        <div class="chart-wrap">
          <canvas id="chart-order-status" aria-label="رسم بياني دائري لتوزيع حالات الأوردرات"></canvas>
        </div>
      </section>
    </div>

    <div class="charts-sub-grid">
      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">أعلى المحافظات المصرية مبيعاً</h3>
            <p class="card-subtitle">إجمالي الإيرادات وعدد الأوردرات لكل محافظة</p>
          </div>
        </div>
        <div class="chart-wrap-sm">
          <canvas id="chart-top-govs" aria-label="رسم بياني لأعلى المحافظات المصرية مبيعاً"></canvas>
        </div>
      </section>

      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">الأكثر مبيعاً من اللوحات</h3>
            <p class="card-subtitle">ترتيب اللوحات حسب إجمالي الإيرادات</p>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="analytics-goto-paintings">إدارة اللوحات</button>
        </div>
        <div class="leaderboard-list">
          ${stats.topPaintings.length ? stats.topPaintings.map(p => `
            <div class="lb-row">
              <div class="lb-thumb">${renderResilientImg(p.image_url, p.title)}</div>
              <div class="lb-info">
                <div class="lb-head">
                  <span class="lb-name">${escapeHtml(p.title)}</span>
                  <span class="lb-rev tabular">${formatCurrency(p.revenue)}</span>
                </div>
                <div class="lb-bar-track">
                  <div class="lb-bar-fill" style="width:${Math.max(8, p.share)}%"></div>
                </div>
                <div class="lb-meta tabular">${p.units} لوحة مباعة · ${p.share}% من المبيعات</div>
              </div>
            </div>
          `).join('') : `<p style="color:var(--text-muted);font-size:13.5px;margin:8px 0;">لا توجد مبيعات مسجلة حتى الآن — ستظهر اللوحات الأكثر مبيعاً تلقائياً مع وصول أول أوردر.</p>`}
        </div>
      </section>
    </div>

    <div class="activity-grid">
      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">أحدث 3 أوردرات</h3>
            <p class="card-subtitle">انتقل مباشرة لتفاصيل أي أوردر للتأكيد أو مراجعة الديبوزت</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="feed-all-orders">كل الأوردرات</button>
        </div>
        <div class="activity-list">
          ${latestOrders.length ? latestOrders.map(o => {
            const st = getOrderStatusMeta(o.status);
            return `
              <button type="button" class="activity-item" data-open-order="${escapeHtml(o.id)}">
                <div>
                  <div class="activity-title tabular">${escapeHtml(o.order_code)} — ${escapeHtml(o.customer_name)}</div>
                  <div class="activity-meta tabular">${escapeHtml(getGovName(o.governorate_id, o.governorate_name))} · ${formatCurrency(o.total_amount)} · ${formatDateAr(o.created_at)}</div>
                </div>
                <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
              </button>
            `;
          }).join('') : `<p style="color:var(--text-muted);font-size:13.5px;margin:8px 0;">لا توجد أوردرات واردة بعد.</p>`}
        </div>
      </section>

      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">أحدث طلبي مقاس خاص</h3>
            <p class="card-subtitle">طلبات تصميم وتنفيذ بمقاسات جدران مخصصة</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="feed-all-custom">كل الطلبات</button>
        </div>
        <div class="activity-list">
          ${latestCustom.length ? latestCustom.map(r => {
            const st = getCustomStatusMeta(r.status);
            return `
              <button type="button" class="activity-item" data-open-custom="${escapeHtml(r.id)}">
                <div>
                  <div class="activity-title tabular">${escapeHtml(r.request_code)} — ${r.width_cm} × ${r.height_cm} سم</div>
                  <div class="activity-meta tabular">${escapeHtml(r.customer_phone)} · ${r.quoted_price ? formatCurrency(r.quoted_price) : 'بانتظار التسعير'}</div>
                </div>
                <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
              </button>
            `;
          }).join('') : `<p style="color:var(--text-muted);font-size:13.5px;margin:8px 0;">لا توجد طلبات مقاس خاص واردة بعد.</p>`}
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-tf]').forEach(btn => {
    btn.addEventListener('click', () => {
      AppState.timeframe = btn.dataset.tf;
      destroyCharts();
      renderAnalyticsView(container, false);
    });
  });

  container.querySelectorAll('[data-trend-metric]').forEach(btn => {
    btn.addEventListener('click', () => {
      AppState.trendMetric = btn.dataset.trendMetric;
      destroyCharts();
      renderAnalyticsView(container, false);
    });
  });

  container.querySelector('#analytics-goto-paintings')?.addEventListener('click', () => navigateTo('paintings'));
  container.querySelector('#feed-all-orders')?.addEventListener('click', () => navigateTo('orders'));
  container.querySelector('#feed-all-custom')?.addEventListener('click', () => navigateTo('custom'));
  container.querySelectorAll('[data-open-order]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await navigateTo('orders');
      openOrderDetailsModal(btn.dataset.openOrder);
    });
  });
  container.querySelectorAll('[data-open-custom]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await navigateTo('custom');
      openCustomDetailsModal(btn.dataset.openCustom);
    });
  });

  initAnalyticsCharts(stats);
}

function initAnalyticsCharts(stats) {
  if (typeof window.Chart === 'undefined') {
    ['chart-sales-trend', 'chart-order-status', 'chart-top-govs'].forEach(id => {
      const canvas = document.getElementById(id);
      if (canvas && canvas.parentElement) {
        canvas.parentElement.innerHTML =
          '<div class="chart-fallback">تعذر تحميل مكتبة الرسوم البيانية — تأكد من الاتصال بالإنترنت وأعد تحديث الصفحة.</div>';
      }
    });
    return;
  }

  Chart.defaults.font.family = "'IBM Plex Sans Arabic', sans-serif";
  Chart.defaults.color = '#4A5A75';

  const trendCtx = document.getElementById('chart-sales-trend');
  if (trendCtx) {
    const labels = stats.trendSeries.length ? stats.trendSeries.map(d => d.label) : ['لا توجد بيانات'];
    const values = stats.trendSeries.length
      ? stats.trendSeries.map(d => (AppState.trendMetric === 'revenue' ? d.revenue : d.orders))
      : [0];
    const isRev = AppState.trendMetric === 'revenue';

    AppState.charts.trend = new Chart(trendCtx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: isRev ? 'قيمة المبيعات (ج.م)' : 'عدد الأوردرات',
          data: values,
          borderColor: isRev ? '#FF6B2C' : '#0F1E36',
          backgroundColor: isRev ? 'rgba(255, 107, 44, 0.14)' : 'rgba(15, 30, 54, 0.12)',
          borderWidth: 2.5,
          fill: true,
          tension: 0.35,
          pointRadius: 4,
          pointBackgroundColor: '#FFFFFF',
          pointBorderWidth: 2.5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            rtl: true,
            backgroundColor: '#0F1E36',
            padding: 10,
            callbacks: {
              label: ctx => isRev ? `${ctx.parsed.y.toLocaleString('en-US')} ج.م` : `${ctx.parsed.y} أوردر`
            }
          }
        },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            grid: { color: 'rgba(15, 30, 54, 0.06)' },
            ticks: { precision: 0 }
          }
        }
      }
    });
  }

  const statusCtx = document.getElementById('chart-order-status');
  if (statusCtx) {
    const colorMap = {
      new: '#1d4ed8',
      confirming: '#FFA500',
      preparing: '#b45309',
      shipped: '#6d28d9',
      delivered: '#15803d',
      cancelled: '#dc2626'
    };
    const activeStatuses = stats.statusCounts.filter(s => s.count > 0);
    const list = activeStatuses.length ? activeStatuses : [{ label: 'لا توجد أوردرات', count: 1, key: 'new' }];

    AppState.charts.status = new Chart(statusCtx, {
      type: 'doughnut',
      data: {
        labels: list.map(s => s.label),
        datasets: [{
          data: list.map(s => s.count),
          backgroundColor: activeStatuses.length ? list.map(s => colorMap[s.key] || '#0F1E36') : ['#E2E8F0'],
          borderWidth: 2,
          borderColor: '#FFFFFF'
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'bottom',
            rtl: true,
            labels: { boxWidth: 11, padding: 12, font: { size: 12 } }
          },
          tooltip: {
            rtl: true,
            backgroundColor: '#0F1E36',
            callbacks: {
              label: ctx => activeStatuses.length ? ` ${ctx.label}: ${ctx.parsed} أوردر` : ' لا توجد بيانات'
            }
          }
        }
      }
    });
  }

  const govCtx = document.getElementById('chart-top-govs');
  if (govCtx) {
    const govs = stats.topGovernorates.length ? stats.topGovernorates : [{ name: 'لا توجد بيانات', revenue: 0, orders: 0 }];
    AppState.charts.gov = new Chart(govCtx, {
      type: 'bar',
      data: {
        labels: govs.map(g => g.name),
        datasets: [{
          label: 'الإيرادات (ج.م)',
          data: govs.map(g => g.revenue),
          backgroundColor: '#0F1E36',
          hoverBackgroundColor: '#FF6B2C',
          borderRadius: 7,
          barThickness: 22
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            rtl: true,
            backgroundColor: '#0F1E36',
            callbacks: {
              label: ctx => {
                const g = govs[ctx.dataIndex];
                return ` ${g.revenue.toLocaleString('en-US')} ج.م (${g.orders} أوردر)`;
              }
            }
          }
        },
        scales: {
          x: { grid: { color: 'rgba(15, 30, 54, 0.06)' }, beginAtZero: true },
          y: { grid: { display: false } }
        }
      }
    });
  }
}

// =========================================================================
// 5. SECTION C: REGULAR ORDERS + 50% DEPOSIT PROOF VERIFICATION + EXCEL EXPORT
// =========================================================================
function getFilteredOrdersList(allOrders) {
  const q = AppState.orderSearch.trim().toLowerCase();
  return allOrders.filter(o => {
    if (AppState.orderStatusFilter !== 'all' && o.status !== AppState.orderStatusFilter) return false;
    if (AppState.orderGovFilter !== 'all' && o.governorate_id !== AppState.orderGovFilter) return false;
    if (AppState.orderPaymentFilter === 'deposit_pending') {
      if (!(o.payment_method === 'deposit_50' && !o.deposit_verified)) return false;
    } else if (AppState.orderPaymentFilter === 'deposit_50') {
      if (o.payment_method !== 'deposit_50') return false;
    } else if (AppState.orderPaymentFilter === 'cod') {
      if (o.payment_method === 'deposit_50') return false;
    }
    if (q) {
      const hay = `${o.order_code} ${o.customer_name} ${o.customer_phone}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function escapeCsvCell(val) {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadShippingCsv(ordersList, govs, filenamePrefix = 'afaneen-shipping') {
  if (!ordersList || ordersList.length === 0) {
    showToast('لا توجد أوردرات للتصدير في هذه القائمة', 'error');
    return;
  }
  const getGovName = buildGovLookup(govs);
  const headers = [
    'كود الأوردر',
    'اسم المستلم',
    'رقم الموبايل',
    'المحافظة',
    'العنوان التفصيلي',
    'محتويات الشحنة',
    'عدد القطع',
    'الإجمالي الكلي (ج.م)',
    'الديبوزت المحوّل (ج.م)',
    'حالة الديبوزت',
    'المبلغ المطلوب تحصيله عند الاستلام (ج.م)',
    'طريقة الدفع',
    'الحالة',
    'ملاحظات'
  ];

  const rows = ordersList.map(o => {
    const itemsText = (o.items || [])
      .map(it => `${it.title} (${it.size}) × ${it.quantity}`)
      .join(' + ');
    const totalQty = (o.items || []).reduce((s, i) => s + Number(i.quantity || 1), 0);
    const isDep = o.payment_method === 'deposit_50';
    const collectCash = getOrderCollectAmount(o);
    return [
      o.order_code,
      o.customer_name,
      o.customer_phone,
      getGovName(o.governorate_id, o.governorate_name),
      o.address,
      itemsText,
      totalQty,
      o.total_amount,
      isDep ? Number(o.deposit_amount || 0) : 0,
      isDep ? (o.deposit_verified ? 'مؤكد' : 'قيد المراجعة') : 'لا يوجد',
      collectCash,
      isDep ? 'ديبوزت 50% + باقي كاش عند الاستلام' : 'الدفع عند الاستلام (كاش)',
      getOrderStatusMeta(o.status).label,
      o.admin_notes || ''
    ].map(escapeCsvCell).join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenamePrefix}-${dateStamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`تم تصدير ${ordersList.length} أوردر لشيت الشحن (Excel / CSV) بنجاح`);
}

async function openExportShippingModal() {
  const [allOrders, govs] = await Promise.all([
    StoreService.orders.getAll(),
    StoreService.governorates.getAll()
  ]);
  const preparingOrders = allOrders.filter(o => o.status === 'preparing');
  const filteredOrders = getFilteredOrdersList(allOrders);

  openModal({
    title: 'تصدير شيت شركة الشحن (Excel / CSV)',
    small: true,
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:13.5px;color:var(--navy-muted);line-height:1.65;">
        اختر مجموعة الأوردرات لتصديرها في ملف Excel جاهز بالعربي يحتوي على بيانات المستلم، الديبوزت المحوّل، والمبلغ المتبقي المطلوب تحصيله:
      </p>
      <div class="more-sheet-list">
        <button type="button" class="more-sheet-item" id="export-preparing-btn">
          <div>
            <div>أوردرات «جاري التجهيز» الجاهزة للشحن</div>
            <div class="tabular" style="font-size:12px;font-weight:600;color:var(--terracotta);margin-top:2px;">${preparingOrders.length} أوردر جاهز</div>
          </div>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
        </button>
        <button type="button" class="more-sheet-item" id="export-filtered-btn">
          <div>
            <div>جميع الأوردرات المعروضة حالياً بالجدول</div>
            <div class="tabular" style="font-size:12px;font-weight:600;color:var(--navy-muted);margin-top:2px;">${filteredOrders.length} أوردر</div>
          </div>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
        </button>
      </div>
    `,
    onMount(bodyEl) {
      bodyEl.querySelector('#export-preparing-btn')?.addEventListener('click', () => {
        closeModal();
        downloadShippingCsv(preparingOrders, govs, 'afaneen-ready-to-ship');
      });
      bodyEl.querySelector('#export-filtered-btn')?.addEventListener('click', () => {
        closeModal();
        downloadShippingCsv(filteredOrders, govs, 'afaneen-orders');
      });
    }
  });
}

function buildOrdersResultsHtml(allOrders, govs) {
  const getGovName = buildGovLookup(govs);
  const filtered = getFilteredOrdersList(allOrders);

  if (filtered.length === 0) {
    return `
      <div class="empty-state">
        <h3>${allOrders.length === 0 ? 'لا توجد أوردرات مسجلة حتى الآن' : 'لا توجد أوردرات مطابقة للبحث'}</h3>
        <p>${allOrders.length === 0 ? 'سيظهر هنا كل أوردر يطلبه العميل من متجر أفـــانـيـن أو يتم تحويله من قسم المقاسات الخاصة تلقائياً.' : 'جرّب تغيير حالة التصفية أو مسح كلمة البحث لعرض جميع الأوردرات.'}</p>
        ${allOrders.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="orders-reset-filters">إعادة ضبط الفلاتر</button>` : ''}
      </div>
    `;
  }

  return `
    <div class="card desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>كود الأوردر</th>
            <th>التاريخ</th>
            <th>العميل</th>
            <th>المحافظة</th>
            <th>الدفع والديبوزت</th>
            <th>الإجمالي / المتبقي</th>
            <th>الحالة</th>
            <th>تحديث سريع</th>
            <th>التفاصيل</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(o => {
            const st = getOrderStatusMeta(o.status);
            const history = getCustomerOrderHistory(allOrders, o.customer_phone, o.id);
            const isDep = o.payment_method === 'deposit_50';
            const collectAmt = getOrderCollectAmount(o);
            return `
              <tr>
                <td class="code-tag tabular">
                  ${escapeHtml(o.order_code)}
                  ${o.source_custom_request_id ? `<div style="font-size:11px;font-weight:600;color:var(--terracotta);">مقاس خاص محوّل</div>` : ''}
                </td>
                <td class="tabular" style="color:var(--text-muted);white-space:nowrap;">${formatDateAr(o.created_at)}</td>
                <td>
                  <div style="font-weight:600;">${escapeHtml(o.customer_name)}</div>
                  <div class="tabular" style="font-size:12px;color:var(--text-muted);">${escapeHtml(o.customer_phone)}</div>
                  ${history.cancelledCount > 0 ? `<div style="margin-top:4px;"><span class="badge badge-crimson tabular" style="font-size:11px;">⚠ تنبيه: مرتجع سابق (${history.cancelledCount})</span></div>` : ''}
                </td>
                <td>${escapeHtml(getGovName(o.governorate_id, o.governorate_name))}</td>
                <td>
                  ${getOrderPaymentBadgeHtml(o)}
                  ${isDep && o.deposit_proof_path ? `<div style="font-size:11px;color:var(--navy-muted);margin-top:3px;">📎 إسكرين شوت مرفق</div>` : ''}
                </td>
                <td class="tabular">
                  <div style="font-weight:700;">${formatCurrency(o.total_amount)}</div>
                  ${isDep ? `<div style="font-size:11.5px;color:var(--status-emerald);font-weight:600;">متبقي: ${formatCurrency(collectAmt)}</div>` : ''}
                </td>
                <td><span class="badge ${st.badge}">${escapeHtml(st.label)}</span></td>
                <td>
                  <select class="quick-status-select" data-quick-order-status="${escapeHtml(o.id)}" aria-label="تغيير حالة الأوردر ${escapeHtml(o.order_code)}">
                    ${ORDER_STATUSES.map(opt => `<option value="${opt.key}" ${o.status === opt.key ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <button type="button" class="btn btn-soft btn-sm" data-view-order="${escapeHtml(o.id)}">التفاصيل</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>

    <div class="mobile-card-list">
      ${filtered.map(o => {
        const st = getOrderStatusMeta(o.status);
        const qty = (o.items || []).reduce((s, i) => s + Number(i.quantity || 1), 0);
        const history = getCustomerOrderHistory(allOrders, o.customer_phone, o.id);
        const isDep = o.payment_method === 'deposit_50';
        const collectAmt = getOrderCollectAmount(o);
        return `
          <article class="card order-card">
            <div class="order-card-head">
              <div>
                <span class="code-tag tabular">${escapeHtml(o.order_code)}</span>
                <div class="tabular" style="font-size:12px;color:var(--text-muted);">${formatDateAr(o.created_at)}</div>
              </div>
              <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div style="font-weight:700;font-size:15px;">${escapeHtml(o.customer_name)}</div>
              ${getOrderPaymentBadgeHtml(o)}
            </div>
            ${history.cancelledCount > 0 ? `<div><span class="badge badge-crimson tabular" style="font-size:11px;">⚠ تنبيه: لهذا الرقم مرتجع سابق (${history.cancelledCount})</span></div>` : ''}
            <div class="order-card-meta tabular">
              <span>${escapeHtml(getGovName(o.governorate_id, o.governorate_name))}</span>
              <span>·</span>
              <span>${qty} لوحة</span>
              <span>·</span>
              <strong style="color:var(--navy-royal);">${formatCurrency(o.total_amount)}</strong>
              ${isDep ? `<span style="color:var(--status-emerald);font-weight:700;">(متبقي: ${formatCurrency(collectAmt)})</span>` : ''}
            </div>
            <div class="order-card-foot">
              <select class="quick-status-select" style="flex:1;" data-quick-order-status="${escapeHtml(o.id)}" aria-label="تغيير حالة الأوردر ${escapeHtml(o.order_code)}">
                ${ORDER_STATUSES.map(opt => `<option value="${opt.key}" ${o.status === opt.key ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-navy btn-sm" data-view-order="${escapeHtml(o.id)}">${isDep && !o.deposit_verified ? 'مراجعة الإسكرين' : 'التفاصيل'}</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function bindOrdersResultsEvents(container, allOrders, govs) {
  container.querySelector('#orders-reset-filters')?.addEventListener('click', () => {
    AppState.orderStatusFilter = 'all';
    AppState.orderPaymentFilter = 'all';
    AppState.orderSearch = '';
    AppState.orderGovFilter = 'all';
    renderOrdersView(container, false);
  });

  container.querySelectorAll('[data-quick-order-status]').forEach(sel => {
    const prevValue = sel.value;
    sel.addEventListener('change', async () => {
      sel.disabled = true;
      const order = await StoreService.orders.updateStatus(sel.dataset.quickOrderStatus, sel.value);
      sel.disabled = false;
      if (order) {
        showToast(`تم تحديث حالة ${order.order_code} إلى «${getOrderStatusMeta(order.status).label}»`);
        await updateLiveBadges();
        renderOrdersView(container, false);
      } else {
        sel.value = prevValue;
      }
    });
  });

  container.querySelectorAll('[data-view-order]').forEach(btn => {
    btn.addEventListener('click', () => openOrderDetailsModal(btn.dataset.viewOrder));
  });
}

async function renderOrdersView(container, forceRefresh = false) {
  const [allOrders, govs] = await Promise.all([
    StoreService.orders.getAll(forceRefresh),
    StoreService.governorates.getAll(forceRefresh)
  ]);

  const counts = { all: allOrders.length };
  ORDER_STATUSES.forEach(s => {
    counts[s.key] = allOrders.filter(o => o.status === s.key).length;
  });
  const pendingDepositsCount = allOrders.filter(
    o => o.payment_method === 'deposit_50' && !o.deposit_verified && o.status !== 'cancelled'
  ).length;
  const tabs = [{ key: 'all', label: 'الكل' }, ...ORDER_STATUSES];

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">إدارة الأوردرات والديبوزت</h2>
        <p class="section-sub">متابعة أوردرات اللوحات ومراجعة إسكرين شوت تحويلات الديبوزت 50% لحظياً</p>
      </div>
      <button type="button" class="btn btn-navy btn-sm" id="btn-export-shipping-sheet">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
        <span>تصدير شيت الشحن (Excel)</span>
      </button>
    </div>

    <div class="filter-scroll" role="tablist" aria-label="تصفية حالات الأوردرات">
      ${tabs.map(t => `
        <button type="button" role="tab" aria-selected="${AppState.orderStatusFilter === t.key}" class="filter-tab ${AppState.orderStatusFilter === t.key ? 'active' : ''}" data-order-tab="${t.key}">
          <span>${escapeHtml(t.label)}</span>
          <span class="tab-count tabular">${counts[t.key] || 0}</span>
        </button>
      `).join('')}
    </div>

    <div class="toolbar">
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="orders-search-input" class="form-input" type="search" placeholder="ابحث بكود الأوردر (AFN-) أو اسم العميل أو رقم الهاتف..." value="${escapeHtml(AppState.orderSearch)}" />
      </div>
      <select id="orders-pay-filter" class="form-select toolbar-select" aria-label="تصفية حسب طريقة الدفع">
        <option value="all" ${AppState.orderPaymentFilter === 'all' ? 'selected' : ''}>كل طرق الدفع</option>
        <option value="deposit_pending" ${AppState.orderPaymentFilter === 'deposit_pending' ? 'selected' : ''}>ديبوزت بانتظار المراجعة (${pendingDepositsCount})</option>
        <option value="deposit_50" ${AppState.orderPaymentFilter === 'deposit_50' ? 'selected' : ''}>كل أوردرات الديبوزت 50%</option>
        <option value="cod" ${AppState.orderPaymentFilter === 'cod' ? 'selected' : ''}>الدفع عند الاستلام (كاش)</option>
      </select>
      <select id="orders-gov-filter" class="form-select toolbar-select" aria-label="تصفية حسب المحافظة">
        <option value="all">كل المحافظات (27)</option>
        ${govs.map(g => `<option value="${escapeHtml(g.id)}" ${AppState.orderGovFilter === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
      </select>
    </div>

    <div id="orders-results">${buildOrdersResultsHtml(allOrders, govs)}</div>
  `;

  const resultsWrap = container.querySelector('#orders-results');
  const refreshResultsOnly = () => {
    resultsWrap.innerHTML = buildOrdersResultsHtml(allOrders, govs);
    bindOrdersResultsEvents(container, allOrders, govs);
  };

  bindOrdersResultsEvents(container, allOrders, govs);
  container.querySelector('#btn-export-shipping-sheet')?.addEventListener('click', openExportShippingModal);

  container.querySelectorAll('[data-order-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      AppState.orderStatusFilter = btn.dataset.orderTab;
      container.querySelectorAll('[data-order-tab]').forEach(b => {
        const active = b.dataset.orderTab === AppState.orderStatusFilter;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      refreshResultsOnly();
    });
  });

  container.querySelector('#orders-search-input')?.addEventListener('input', e => {
    AppState.orderSearch = e.target.value;
    refreshResultsOnly();
  });

  container.querySelector('#orders-pay-filter')?.addEventListener('change', e => {
    AppState.orderPaymentFilter = e.target.value;
    refreshResultsOnly();
  });

  container.querySelector('#orders-gov-filter')?.addEventListener('change', e => {
    AppState.orderGovFilter = e.target.value;
    refreshResultsOnly();
  });
}

async function openOrderDetailsModal(orderId) {
  const [order, allOrders, govs] = await Promise.all([
    StoreService.orders.getById(orderId),
    StoreService.orders.getAll(),
    StoreService.governorates.getAll()
  ]);
  if (!order) return;
  const getGovName = buildGovLookup(govs);
  const st = getOrderStatusMeta(order.status);
  const govName = getGovName(order.governorate_id, order.governorate_name);
  const history = getCustomerOrderHistory(allOrders, order.customer_phone, order.id);
  const profitInfo = calculateOrderProfit(order);
  const isDeposit = order.payment_method === 'deposit_50';
  const collectAmt = getOrderCollectAmount(order);

  const waMsg = isDeposit
    ? `أهلاً بك أستاذ/ة ${order.customer_name} من متجر أفـــانـيـن.\nنؤكد استلام أوردرك رقم ${order.order_code} وإثبات تحويل الديبوزت بقيمة ${Math.round(order.deposit_amount)} ج.م.\nالمتبقي عند الاستلام كاش بعد المعاينة الكاملة للوحة: ${Math.round(collectAmt)} ج.م.\nالعنوان: ${govName} - ${order.address}.\nهل نؤكد التجهيز والشحن؟`
    : `أهلاً بك أستاذ/ة ${order.customer_name} من متجر أفـــانـيـن.\nنؤكد استلام أوردرك رقم ${order.order_code} بقيمة إجمالية ${Math.round(order.total_amount)} ج.م (الدفع عند الاستلام كاش بعد المعاينة الكاملة للوحة).\nالعنوان: ${govName} - ${order.address}.\nهل نؤكد التجهيز والشحن؟`;
  const waUrl = buildWhatsAppUrl(order.customer_phone, waMsg);

  const depositBoxHtml = isDeposit
    ? `
      <div class="deposit-admin-box" id="order-deposit-box">
        <div class="deposit-admin-head">
          <div>
            <strong style="font-size:14.5px;color:var(--navy-royal);">إثبات تحويل ديبوزت 50%</strong>
            <div style="font-size:12px;color:var(--navy-muted);">الوسيلة: ${escapeHtml(DEPOSIT_METHOD_LABELS[order.deposit_method] || order.deposit_method || 'تحويل إلكتروني')}</div>
          </div>
          <span id="deposit-verified-badge" class="badge ${order.deposit_verified ? 'badge-emerald' : 'badge-amber'}">
            ${order.deposit_verified ? '✓ تم تأكيد استلام الديبوزت' : 'بانتظار مراجعة الإسكرين شوت'}
          </span>
        </div>

        <div class="deposit-admin-grid">
          <div class="deposit-admin-stat">
            <span>قيمة الديبوزت المحوّل</span>
            <strong class="tabular" style="color:var(--terracotta);">${formatCurrency(order.deposit_amount)}</strong>
          </div>
          <div class="deposit-admin-stat">
            <span>المتبقي للتحصيل عند الاستلام</span>
            <strong class="tabular" style="color:var(--status-emerald);">${formatCurrency(collectAmt)}</strong>
          </div>
        </div>

        <div class="deposit-proof-frame" id="deposit-proof-viewer">
          ${order.deposit_proof_path ? '<span style="font-size:13px;color:var(--navy-muted);padding:16px;">جاري تحميل إسكرين شوت التحويل...</span>' : '<span style="font-size:13px;color:var(--status-crimson);padding:16px;">لا يوجد إسكرين شوت مرفق لهذا الطلب</span>'}
        </div>

        <div class="deposit-actions-row">
          <button type="button" id="btn-toggle-deposit-verify" class="btn ${order.deposit_verified ? 'btn-outline' : 'btn-emerald'} btn-sm" style="flex:1;">
            ${order.deposit_verified ? 'إلغاء تأكيد الديبوزت' : '✓ تأكيد استلام الديبوزت'}
          </button>
          <a id="btn-open-proof-full" href="#" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm hidden">فتح الصورة كاملة</a>
        </div>
      </div>
    `
    : '';

  openModal({
    title: `تفاصيل الأوردر ${order.order_code}`,
    bodyHtml: `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
          ${getOrderPaymentBadgeHtml(order)}
          ${history.deliveredCount > 0 ? `<span class="badge badge-emerald tabular">عميل موثوق (${history.deliveredCount} تسليم)</span>` : ''}
        </div>
        <span class="tabular" style="font-size:12.5px;color:var(--text-muted);">${formatDateAr(order.created_at)}</span>
      </div>

      ${history.cancelledCount > 0 ? `
        <div class="risk-alert-box" role="alert">
          <span style="font-size:17px;line-height:1;">⚠</span>
          <div>
            تنبيه حماية الشحن: لهذا الرقم <strong class="tabular">${history.cancelledCount}</strong> أوردر ملغي / مرتجع سابقاً — يُنصح بتأكيد الجدية هاتفياً قبل الشحن.
          </div>
        </div>
      ` : ''}

      ${depositBoxHtml}

      <div class="card card-pad" style="margin-bottom:14px;box-shadow:none;background:var(--vanilla-main);">
        <div style="font-weight:700;font-size:15px;margin-bottom:4px;">${escapeHtml(order.customer_name)}</div>
        <div class="tabular" style="font-size:13.5px;color:var(--navy-muted);margin-bottom:4px;">الهاتف: ${escapeHtml(order.customer_phone)}</div>
        <div style="font-size:13.5px;color:var(--navy-royal);">${escapeHtml(govName)} — ${escapeHtml(order.address)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
          <a href="tel:${escapeHtml(order.customer_phone)}" class="btn btn-navy btn-sm" style="flex:1;">اتصال هاتفي</a>
          <a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-sm" style="flex:1;">تأكيد عبر واتساب</a>
        </div>
      </div>

      <div style="margin-bottom:14px;">
        <div class="form-label" style="margin-bottom:8px;">اللوحات المطلوبة</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${(order.items || []).map(it => `
            <div style="display:flex;align-items:center;gap:12px;padding:10px;border:1px solid var(--border-soft);border-radius:12px;">
              <div class="lb-thumb">${renderResilientImg(resolveProductImageUrl(it.product_id, it.image_url), it.title)}</div>
              <div style="flex:1;min-width:0;">
                <div style="font-weight:700;font-size:14px;">${escapeHtml(it.title)}</div>
                <div class="tabular" style="font-size:12.5px;color:var(--text-muted);">المقاس: ${escapeHtml(it.size)} · الكمية: ${it.quantity}</div>
              </div>
              <div class="tabular" style="font-weight:700;white-space:nowrap;">${formatCurrency(it.unit_price * it.quantity)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="invoice-box" style="margin-bottom:16px;">
        <div class="invoice-row"><span>قيمة اللوحات</span><span class="tabular">${formatCurrency(order.subtotal)}</span></div>
        <div class="invoice-row"><span>الشحن (${escapeHtml(govName)})</span><span class="tabular">${formatCurrency(order.shipping_fee)}</span></div>
        <div class="invoice-row"><span>الإجمالي الكلي</span><span class="tabular" style="font-weight:700;color:var(--navy-royal);">${formatCurrency(order.total_amount)}</span></div>
        ${isDeposit ? `
          <div class="invoice-row" style="color:var(--terracotta);font-weight:600;"><span>يُخصم الديبوزت المحوّل</span><span class="tabular">- ${formatCurrency(order.deposit_amount)}</span></div>
        ` : ''}
        <div class="invoice-row total">
          <span>${isDeposit ? 'المتبقي المطلوب تحصيله (كاش)' : 'الإجمالي المطلوب تحصيله (كاش)'}</span>
          <span class="tabular">${formatCurrency(collectAmt)}</span>
        </div>
        ${order.status !== 'cancelled' ? `
          <div class="invoice-row" style="padding-top:6px;border-top:1px solid var(--border-soft);font-size:12.5px;color:var(--status-emerald);font-weight:700;">
            <span>صافي ربح الإدارة التقديري (بعد التكلفة)</span>
            <span class="tabular">${formatCurrency(profitInfo.profit)}</span>
          </div>
        ` : ''}
      </div>

      <div class="form-group">
        <label class="form-label" for="modal-order-status">تحديث حالة الأوردر</label>
        <select id="modal-order-status" class="form-select">
          ${ORDER_STATUSES.map(opt => `<option value="${opt.key}" ${order.status === opt.key ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" for="modal-order-notes">ملاحظات داخلية للإدارة</label>
        <textarea id="modal-order-notes" class="form-textarea" placeholder="أضف ملاحظات التجهيز أو موعد التسليم...">${escapeHtml(order.admin_notes || '')}</textarea>
      </div>
    `,
    footHtml: `
      <button type="button" class="btn btn-outline" id="btn-print-waybill">طباعة بوليصة الشحن</button>
      <button type="button" class="btn btn-primary" id="btn-save-order">حفظ التعديلات</button>
    `,
    async onMount(bodyEl, footEl) {
      let currentVerified = Boolean(order.deposit_verified);

      // Load signed deposit proof image asynchronously
      if (isDeposit && order.deposit_proof_path) {
        const viewerEl = bodyEl.querySelector('#deposit-proof-viewer');
        const fullLinkEl = bodyEl.querySelector('#btn-open-proof-full');
        const signedUrl = await StoreService.getDepositProofUrl(order.deposit_proof_path);
        if (viewerEl && document.body.contains(viewerEl)) {
          if (signedUrl) {
            viewerEl.innerHTML = `<img src="${escapeHtml(signedUrl)}" alt="إسكرين شوت تحويل الديبوزت" data-resilient-alt="تعذر عرض صورة التحويل" class="deposit-proof-img" referrerpolicy="no-referrer" />`;
            if (fullLinkEl) {
              fullLinkEl.href = signedUrl;
              fullLinkEl.classList.remove('hidden');
            }
          } else {
            viewerEl.innerHTML =
              '<span style="font-size:13px;color:var(--status-crimson);padding:16px;">تعذر تحميل صورة التحويل من التخزين</span>';
          }
        }
      }

      const verifyBtn = bodyEl.querySelector('#btn-toggle-deposit-verify');
      const verifyBadge = bodyEl.querySelector('#deposit-verified-badge');
      verifyBtn?.addEventListener('click', async () => {
        verifyBtn.disabled = true;
        const nextState = !currentVerified;
        const updated = await StoreService.orders.setDepositVerified(order.id, nextState);
        verifyBtn.disabled = false;
        if (updated) {
          currentVerified = Boolean(updated.deposit_verified);
          verifyBtn.className = `btn ${currentVerified ? 'btn-outline' : 'btn-emerald'} btn-sm`;
          verifyBtn.textContent = currentVerified ? 'إلغاء تأكيد الديبوزت' : '✓ تأكيد استلام الديبوزت';
          if (verifyBadge) {
            verifyBadge.className = `badge ${currentVerified ? 'badge-emerald' : 'badge-amber'}`;
            verifyBadge.textContent = currentVerified
              ? '✓ تم تأكيد استلام الديبوزت'
              : 'بانتظار مراجعة الإسكرين شوت';
          }
          showToast(
            currentVerified
              ? `تم تأكيد استلام ديبوزت ${order.order_code} بنجاح`
              : `تمت إعادة ديبوزت ${order.order_code} لحالة المراجعة`,
            currentVerified ? 'success' : 'info'
          );
          if (AppState.section === 'orders') renderOrdersView(document.getElementById('main-content'), false);
        }
      });

      const saveBtn = footEl.querySelector('#btn-save-order');
      saveBtn.addEventListener('click', async () => {
        const newStatus = bodyEl.querySelector('#modal-order-status').value;
        const newNotes = bodyEl.querySelector('#modal-order-notes').value;
        saveBtn.disabled = true;
        saveBtn.textContent = 'جاري الحفظ...';

        const updated = await StoreService.orders.update(order.id, {
          status: newStatus,
          admin_notes: newNotes
        });

        if (!updated) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'حفظ التعديلات';
          return;
        }

        closeModal();
        showToast(`تم حفظ تحديثات الأوردر ${order.order_code}`);
        await updateLiveBadges();
        if (AppState.section === 'orders') renderOrdersView(document.getElementById('main-content'), false);
      });

      footEl.querySelector('#btn-print-waybill').addEventListener('click', () => {
        openWaybillModal(order.id);
      });
    }
  });
}

async function openWaybillModal(orderId) {
  const [order, govs] = await Promise.all([
    StoreService.orders.getById(orderId),
    StoreService.governorates.getAll()
  ]);
  if (!order) return;
  const getGovName = buildGovLookup(govs);
  const govName = getGovName(order.governorate_id, order.governorate_name);
  const isDeposit = order.payment_method === 'deposit_50';
  const collectAmt = getOrderCollectAmount(order);

  const waybillInnerHtml = `
    <div class="waybill-sheet">
      <div class="waybill-head">
        <div>
          <div class="brand-wordmark" style="font-size:24px;">أفـــانـيـن</div>
          <div style="font-size:12px;color:var(--navy-muted);">لوحات كانفس بدوية عصرية — مصر</div>
        </div>
        <div style="text-align:left;">
          <div class="tabular" style="font-size:18px;font-weight:700;">${escapeHtml(order.order_code)}</div>
          <div class="tabular" style="font-size:12px;color:var(--text-muted);">${formatDateAr(order.created_at)}</div>
        </div>
      </div>

      <div class="waybill-grid">
        <div class="waybill-box">
          <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">بيانات المستلم</div>
          <div style="font-weight:700;">${escapeHtml(order.customer_name)}</div>
          <div class="tabular" style="margin-top:3px;">${escapeHtml(order.customer_phone)}</div>
        </div>
        <div class="waybill-box">
          <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">وجهة التوصيل</div>
          <div style="font-weight:700;">${escapeHtml(govName)}</div>
          <div style="margin-top:3px;">${escapeHtml(order.address)}</div>
        </div>
      </div>

      <div class="waybill-box" style="margin-bottom:14px;">
        <div style="font-size:12px;font-weight:700;margin-bottom:6px;">محتويات الشحنة (قابلة للكسر — يُسمح بالمعاينة قبل الاستلام)</div>
        ${(order.items || []).map(it => `
          <div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid var(--border-soft);">
            <span>${escapeHtml(it.title)} (${escapeHtml(it.size)}) × ${it.quantity}</span>
            <strong class="tabular">${formatCurrency(it.unit_price * it.quantity)}</strong>
          </div>
        `).join('')}
        ${isDeposit ? `
          <div style="display:flex;justify-content:space-between;font-size:12.5px;padding-top:8px;color:var(--navy-muted);">
            <span>الإجمالي الكلي: ${formatCurrency(order.total_amount)}</span>
            <strong class="tabular">ديبوزت مدفوع: ${formatCurrency(order.deposit_amount)}</strong>
          </div>
        ` : ''}
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;background:var(--navy-royal);color:#FFFFFF;border-radius:8px;">
        <span>${isDeposit ? 'المتبقي المطلوب تحصيله من العميل (بعد خصم الديبوزت)' : 'المبلغ المطلوب تحصيله — الدفع عند الاستلام (كاش)'}</span>
        <strong class="tabular" style="font-size:18px;color:var(--vanilla-soft);">${formatCurrency(collectAmt)}</strong>
      </div>
    </div>
  `;

  openModal({
    title: `بوليصة شحن — ${order.order_code}`,
    bodyHtml: waybillInnerHtml,
    footHtml: `
      <button type="button" class="btn btn-outline no-print" id="waybill-back-btn">العودة لتفاصيل الأوردر</button>
      <button type="button" class="btn btn-primary no-print" id="waybill-do-print">طباعة الآن</button>
    `,
    onMount(_, footEl) {
      footEl.querySelector('#waybill-back-btn').addEventListener('click', () => openOrderDetailsModal(order.id));
      footEl.querySelector('#waybill-do-print').addEventListener('click', () => {
        const printRoot = document.getElementById('print-waybill-root');
        if (printRoot) {
          printRoot.innerHTML = waybillInnerHtml;
          const cleanup = () => {
            printRoot.innerHTML = '';
            window.removeEventListener('afterprint', cleanup);
          };
          window.addEventListener('afterprint', cleanup);
          window.print();
          setTimeout(cleanup, 3000);
        } else {
          window.print();
        }
      });
    }
  });
}

// =========================================================================
// 6. SECTION D: CUSTOM DIMENSIONS & BESPOKE REQUESTS
// =========================================================================
function buildCustomResultsHtml(allReqs) {
  const q = AppState.customSearch.trim().toLowerCase();
  const filtered = allReqs.filter(r => {
    if (AppState.customStatusFilter !== 'all' && r.status !== AppState.customStatusFilter) return false;
    if (q) {
      const hay = `${r.request_code} ${r.customer_phone} ${r.design_notes} ${r.width_cm}x${r.height_cm}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    return `
      <div class="empty-state">
        <h3>${allReqs.length === 0 ? 'لا توجد طلبات مقاس خاص مسجلة حتى الآن' : 'لا توجد طلبات مقاس خاص مطابقة'}</h3>
        <p>${allReqs.length === 0 ? 'سيظهر هنا كل طلب مقاس أو تصميم خاص يرسله العميل من المتجر تلقائياً لتسعيره وتحويله لأوردر.' : 'يمكنك إعادة ضبط الفلتر لمشاهدة كافة طلبات المقاسات الخاصة.'}</p>
        ${allReqs.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" id="custom-reset-btn">عرض الكل</button>` : ''}
      </div>
    `;
  }

  return `
    <div class="custom-grid">
      ${filtered.map(r => {
        const st = getCustomStatusMeta(r.status);
        return `
          <article class="card custom-card">
            <div>
              <div class="order-card-head" style="margin-bottom:12px;">
                <div>
                  <span class="code-tag tabular">${escapeHtml(r.request_code)}</span>
                  <div class="tabular" style="font-size:12px;color:var(--text-muted);">${formatDateAr(r.created_at)}</div>
                </div>
                <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
                <span class="dims-badge tabular">${r.width_cm} × ${r.height_cm} سم</span>
                <span class="tabular" style="font-size:13.5px;font-weight:700;color:${r.quoted_price ? 'var(--terracotta)' : 'var(--text-muted)'};">
                  ${r.quoted_price ? formatCurrency(r.quoted_price) : 'لم يُسعّر بعد'}
                </span>
              </div>

              ${r.wall_photo_url ? `
                <div style="margin-bottom:10px;border-radius:10px;overflow:hidden;border:1px solid var(--border-soft);position:relative;max-height:140px;">
                  ${renderResilientImg(r.wall_photo_url, 'صورة حائط العميل')}
                  <span class="badge badge-navy" style="position:absolute;top:8px;right:8px;font-size:11px;">صورة حائط العميل مرفقة</span>
                </div>
              ` : ''}

              <div class="tabular" style="font-size:13px;color:var(--navy-muted);margin-bottom:10px;">
                هاتف العميل: <strong style="color:var(--navy-royal);">${escapeHtml(r.customer_phone)}</strong>
              </div>

              <div class="custom-notes-box">${escapeHtml(r.design_notes || 'بدون ملاحظات إضافية')}</div>
              ${r.converted_order_code ? `
                <div style="margin-top:8px;font-size:12.5px;font-weight:700;color:var(--status-emerald);">
                  تم التحويل إلى الأوردر: <span class="tabular">${escapeHtml(r.converted_order_code)}</span>
                </div>
              ` : ''}
            </div>

            <div style="display:flex;gap:8px;padding-top:12px;border-top:1px solid var(--border-soft);">
              <button type="button" class="btn btn-navy btn-sm" style="flex:1;" data-manage-custom="${escapeHtml(r.id)}">إدارة وتسعير الطلب</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function bindCustomResultsEvents(container) {
  container.querySelector('#custom-reset-btn')?.addEventListener('click', () => {
    AppState.customStatusFilter = 'all';
    AppState.customSearch = '';
    renderCustomRequestsView(container, false);
  });
  container.querySelectorAll('[data-manage-custom]').forEach(btn => {
    btn.addEventListener('click', () => openCustomDetailsModal(btn.dataset.manageCustom));
  });
}

async function renderCustomRequestsView(container, forceRefresh = false) {
  const allReqs = await StoreService.customRequests.getAll(forceRefresh);
  const counts = { all: allReqs.length };
  CUSTOM_STATUSES.forEach(s => {
    counts[s.key] = allReqs.filter(r => r.status === s.key).length;
  });
  const tabs = [{ key: 'all', label: 'الكل' }, ...CUSTOM_STATUSES];

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">طلبات المقاس الخاص والتصميم المخصص</h2>
        <p class="section-sub">قسم مستقل لإدارة مقاسات الجدران الخاصة، صور حوائط العملاء، التسعير، والتحويل لأوردر رسمي</p>
      </div>
    </div>

    <div class="filter-scroll" role="tablist" aria-label="تصفية حالات المقاس الخاص">
      ${tabs.map(t => `
        <button type="button" role="tab" aria-selected="${AppState.customStatusFilter === t.key}" class="filter-tab ${AppState.customStatusFilter === t.key ? 'active' : ''}" data-custom-tab="${t.key}">
          <span>${escapeHtml(t.label)}</span>
          <span class="tab-count tabular">${counts[t.key] || 0}</span>
        </button>
      `).join('')}
    </div>

    <div class="toolbar">
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="custom-search-input" class="form-input" type="search" placeholder="ابحث بكود الطلب (CST-) أو رقم الهاتف أو وصف التصميم..." value="${escapeHtml(AppState.customSearch)}" />
      </div>
    </div>

    <div id="custom-results">${buildCustomResultsHtml(allReqs)}</div>
  `;

  const resultsWrap = container.querySelector('#custom-results');
  const refreshResultsOnly = () => {
    resultsWrap.innerHTML = buildCustomResultsHtml(allReqs);
    bindCustomResultsEvents(container);
  };

  bindCustomResultsEvents(container);

  container.querySelectorAll('[data-custom-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      AppState.customStatusFilter = btn.dataset.customTab;
      container.querySelectorAll('[data-custom-tab]').forEach(b => {
        const active = b.dataset.customTab === AppState.customStatusFilter;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      refreshResultsOnly();
    });
  });

  container.querySelector('#custom-search-input')?.addEventListener('input', e => {
    AppState.customSearch = e.target.value;
    refreshResultsOnly();
  });
}

async function openCustomDetailsModal(reqId) {
  const req = await StoreService.customRequests.getById(reqId);
  if (!req) return;
  const st = getCustomStatusMeta(req.status);

  const getQuoteWaUrl = priceVal => {
    const priceText = priceVal ? `${Number(priceVal).toLocaleString('en-US')} ج.م` : 'حسب المقاس المطلوب';
    const msg = `أهلاً بك من متجر أفـــانـيـن.\nبخصوص طلب المقاس الخاص ${req.request_code} بمقاس ${req.width_cm} × ${req.height_cm} سم:\nالسعر المقترح للتنفيذ على الكانفس هو ${priceText} (الدفع عند الاستلام كاش بعد المعاينة الكاملة).\nهل نبدأ في تجهيز المعاينة النهائية؟`;
    return buildWhatsAppUrl(req.customer_phone, msg);
  };

  let pendingMockupFile = null;

  openModal({
    title: `إدارة طلب المقاس الخاص ${req.request_code}`,
    bodyHtml: `
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;">
        <span class="dims-badge tabular">${req.width_cm} × ${req.height_cm} سم</span>
        <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
      </div>

      <div class="card card-pad" style="box-shadow:none;background:var(--vanilla-main);margin-bottom:14px;">
        <div class="tabular" style="font-weight:700;margin-bottom:6px;">رقم العميل: ${escapeHtml(req.customer_phone)}</div>
        <div style="font-size:13.5px;color:var(--navy-royal);line-height:1.65;">${escapeHtml(req.design_notes || 'بدون ملاحظات إضافية')}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
          <a href="tel:${escapeHtml(req.customer_phone)}" class="btn btn-navy btn-sm" style="flex:1;">اتصال بالعميل</a>
          <a id="custom-wa-quote-link" href="${escapeHtml(getQuoteWaUrl(req.quoted_price))}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-sm" style="flex:1;">إرسال السعر عبر واتساب</a>
        </div>
      </div>

      ${req.wall_photo_url ? `
        <div class="form-group">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span class="form-label" style="margin:0;">صورة حائط العميل المرفوعة</span>
            <a href="${escapeHtml(req.wall_photo_url)}" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">فتح الصورة بالحجم الكامل</a>
          </div>
          <div style="border-radius:12px;overflow:hidden;border:1px solid var(--border-soft);max-height:220px;">
            ${renderResilientImg(req.wall_photo_url, 'صورة حائط العميل')}
          </div>
        </div>
      ` : ''}

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="cst-quoted-price">السعر المقترح (ج.م)</label>
          <input id="cst-quoted-price" class="form-input tabular" type="number" min="0" step="50" placeholder="مثال: 2400" value="${req.quoted_price ?? ''}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="cst-status-select">حالة الطلب</label>
          <select id="cst-status-select" class="form-select">
            ${CUSTOM_STATUSES.map(opt => `<option value="${opt.key}" ${req.status === opt.key ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="cst-mockup-url">رابط صورة المعاينة الرقمية أو رفع من جهازك</label>
        <input id="cst-mockup-url" class="form-input ltr-inline" style="width:100%;text-align:right;margin-bottom:8px;" type="url" placeholder="https://..." value="${escapeHtml(req.mockup_url || '')}" />
        <input id="cst-mockup-file" type="file" accept="image/*" class="form-input" style="padding:8px 12px;" aria-label="رفع صورة المعاينة" />
        <div id="cst-mockup-preview" style="margin-top:10px;border-radius:12px;overflow:hidden;border:1px solid var(--border-soft);max-height:190px;${req.mockup_url ? '' : 'display:none;'}">
          ${req.mockup_url ? renderResilientImg(req.mockup_url, 'معاينة رقمية للمقاس الخاص') : ''}
        </div>
      </div>

      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" for="cst-admin-notes">ملاحظات المصمم</label>
        <textarea id="cst-admin-notes" class="form-textarea" placeholder="تعديلات الألوان، ملاحظات العميل...">${escapeHtml(req.admin_notes || '')}</textarea>
      </div>
    `,
    footHtml: `
      ${req.status !== 'converted' ? `<button type="button" class="btn btn-navy" id="btn-open-convert-flow">تحويل إلى أوردر رسمي</button>` : `<span class="badge badge-emerald tabular">محوّل إلى ${escapeHtml(req.converted_order_code || '')}</span>`}
      <button type="button" class="btn btn-primary" id="btn-save-custom">حفظ التغييرات</button>
    `,
    onMount(bodyEl, footEl) {
      const priceInput = bodyEl.querySelector('#cst-quoted-price');
      const waLink = bodyEl.querySelector('#custom-wa-quote-link');
      const mockupInput = bodyEl.querySelector('#cst-mockup-url');
      const mockupFile = bodyEl.querySelector('#cst-mockup-file');
      const mockupPreview = bodyEl.querySelector('#cst-mockup-preview');

      priceInput.addEventListener('input', () => {
        waLink.href = getQuoteWaUrl(priceInput.value);
      });

      mockupInput.addEventListener('input', () => {
        pendingMockupFile = null;
        const url = mockupInput.value.trim();
        if (url) {
          mockupPreview.style.display = 'block';
          mockupPreview.innerHTML = renderResilientImg(url, 'معاينة رقمية');
        } else {
          mockupPreview.style.display = 'none';
          mockupPreview.innerHTML = '';
        }
      });

      mockupFile.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (!file) return;
        pendingMockupFile = file;
        const previewUrl = trackObjectUrl(file);
        mockupPreview.style.display = 'block';
        mockupPreview.innerHTML = renderResilientImg(previewUrl, 'معاينة رقمية');
      });

      footEl.querySelector('#btn-save-custom').addEventListener('click', async () => {
        const saveBtn = footEl.querySelector('#btn-save-custom');
        saveBtn.disabled = true;
        saveBtn.textContent = 'جاري الحفظ...';
        try {
          let finalMockupUrl = mockupInput.value.trim();
          if (pendingMockupFile) {
            finalMockupUrl = await StoreService.uploadStoreMedia(pendingMockupFile, 'mockups');
          }
          const quotedVal = priceInput.value.trim() === '' ? null : Number(priceInput.value);
          const updated = await StoreService.customRequests.update(req.id, {
            quoted_price: quotedVal,
            status: bodyEl.querySelector('#cst-status-select').value,
            mockup_url: finalMockupUrl,
            admin_notes: bodyEl.querySelector('#cst-admin-notes').value.trim()
          });
          if (!updated) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'حفظ التغييرات';
            return;
          }
          closeModal();
          showToast(`تم تحديث طلب المقاس الخاص ${req.request_code}`);
          await updateLiveBadges();
          if (AppState.section === 'custom') renderCustomRequestsView(document.getElementById('main-content'), false);
        } catch (err) {
          showToast(err.message || 'تعذر الحفظ', 'error');
          saveBtn.disabled = false;
          saveBtn.textContent = 'حفظ التغييرات';
        }
      });

      footEl.querySelector('#btn-open-convert-flow')?.addEventListener('click', () => {
        const latestPrice = priceInput.value.trim() ? Number(priceInput.value) : req.quoted_price;
        openConvertToOrderModal(req.id, latestPrice);
      });
    }
  });
}

async function openConvertToOrderModal(reqId, prefillPrice) {
  const [req, allGovs] = await Promise.all([
    StoreService.customRequests.getById(reqId),
    StoreService.governorates.getAll()
  ]);
  if (!req) return;
  const govs = allGovs.filter(g => g.is_active);
  const initialGov = govs[0] || allGovs[0] || { id: '', name: 'غير محدد', shipping_fee: 65 };
  const initialPrice = prefillPrice || req.quoted_price || 2200;
  const initialCost = Math.round(initialPrice * 0.45);

  openModal({
    title: `تحويل ${req.request_code} إلى أوردر رسمي`,
    bodyHtml: `
      <div class="card card-pad" style="box-shadow:none;background:var(--vanilla-main);margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong>لوحة مقاس خاص (${req.width_cm} × ${req.height_cm} سم)</strong>
          <span class="tabular" style="font-size:13px;color:var(--navy-muted);">هاتف: ${escapeHtml(req.customer_phone)}</span>
        </div>
      </div>

      <form id="convert-order-form" novalidate>
        <div class="form-group">
          <label class="form-label" for="conv-name">اسم العميل الكامل *</label>
          <input id="conv-name" class="form-input" type="text" placeholder="مثال: أحمد محمود المنصور" required />
        </div>

        <div class="form-grid-2">
          <div class="form-group">
            <label class="form-label" for="conv-gov">المحافظة *</label>
            <select id="conv-gov" class="form-select">
              ${govs.map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)} (${g.shipping_fee} ج.م)</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="conv-price">سعر البيع المتفق عليه (ج.م) *</label>
            <input id="conv-price" class="form-input tabular" type="number" min="100" step="50" value="${initialPrice}" required />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="conv-cost">تكلفة الإنتاج التقديرية (سري لحساب صافي الربح)</label>
          <input id="conv-cost" class="form-input tabular" type="number" min="0" step="10" value="${initialCost}" />
        </div>

        <div class="form-group">
          <label class="form-label" for="conv-address">العنوان التفصيلي *</label>
          <textarea id="conv-address" class="form-textarea" placeholder="الحي، الشارع، رقم العمارة والدور والشقة..." required></textarea>
        </div>

        <div id="conv-error" class="form-error" role="alert"></div>

        <div class="invoice-box">
          <div class="invoice-row"><span>قيمة اللوحة</span><span id="conv-sum-sub" class="tabular">${formatCurrency(initialPrice)}</span></div>
          <div class="invoice-row"><span>رسوم الشحن</span><span id="conv-sum-ship" class="tabular">${formatCurrency(initialGov.shipping_fee)}</span></div>
          <div class="invoice-row total"><span>الإجمالي (الدفع عند الاستلام كاش)</span><span id="conv-sum-total" class="tabular">${formatCurrency(initialPrice + initialGov.shipping_fee)}</span></div>
        </div>
      </form>
    `,
    footHtml: `
      <button type="button" class="btn btn-outline" id="conv-back-btn">رجوع</button>
      <button type="button" class="btn btn-primary" id="conv-submit-btn">تأكيد وإنشاء الأوردر</button>
    `,
    onMount(bodyEl, footEl) {
      const govSel = bodyEl.querySelector('#conv-gov');
      const priceInp = bodyEl.querySelector('#conv-price');
      const costInp = bodyEl.querySelector('#conv-cost');
      const refreshSummary = () => {
        const g = allGovs.find(x => x.id === govSel.value);
        const p = Math.max(0, Number(priceInp.value) || 0);
        const s = g ? Number(g.shipping_fee) : 65;
        bodyEl.querySelector('#conv-sum-sub').textContent = formatCurrency(p);
        bodyEl.querySelector('#conv-sum-ship').textContent = formatCurrency(s);
        bodyEl.querySelector('#conv-sum-total').textContent = formatCurrency(p + s);
      };
      govSel.addEventListener('change', refreshSummary);
      priceInp.addEventListener('input', refreshSummary);

      footEl.querySelector('#conv-back-btn').addEventListener('click', () => openCustomDetailsModal(req.id));
      footEl.querySelector('#conv-submit-btn').addEventListener('click', async () => {
        const name = bodyEl.querySelector('#conv-name').value.trim();
        const address = bodyEl.querySelector('#conv-address').value.trim();
        const agreedPrice = Number(priceInp.value);
        const costPrice = Number(costInp.value);
        const errEl = bodyEl.querySelector('#conv-error');

        if (!govSel.value) {
          errEl.textContent = 'لا توجد محافظة مفعّلة للشحن حالياً.';
          return;
        }
        if (!name || !address || !agreedPrice || agreedPrice <= 0) {
          errEl.textContent = 'يرجى استكمال اسم العميل والعنوان والسعر المتفق عليه.';
          return;
        }
        const submitBtn = footEl.querySelector('#conv-submit-btn');
        submitBtn.disabled = true;
        submitBtn.textContent = 'جاري التحويل...';
        const res = await StoreService.customRequests.convertToOrder(req.id, {
          customer_name: name,
          governorate_id: govSel.value,
          address,
          agreed_price: agreedPrice,
          cost_price: costPrice
        });
        if (res) {
          closeModal();
          await updateLiveBadges();
          if (AppState.section === 'custom') renderCustomRequestsView(document.getElementById('main-content'), true);
          showToast(`تم إنشاء الأوردر الرسمي ${res.order.order_code} بنجاح`, 'success', {
            label: 'عرض الأوردر',
            onClick: async () => {
              await navigateTo('orders');
              openOrderDetailsModal(res.order.id);
            }
          });
        } else {
          submitBtn.disabled = false;
          submitBtn.textContent = 'تأكيد وإنشاء الأوردر';
        }
      });
    }
  });
}

// =========================================================================
// 7. SECTION E: PAINTINGS & EXCLUSIVE 3-PIECE SET
// =========================================================================
function buildPaintingsGridHtml(products, categories) {
  const getCategoryName = buildCategoryLookup(categories);
  const exclusiveSet = products.find(p => p.is_exclusive_set);
  const q = AppState.paintingSearch.trim().toLowerCase();

  const singlePaintings = products.filter(p => {
    if (exclusiveSet && p.id === exclusiveSet.id) return false;
    if (AppState.paintingCatFilter !== 'all' && p.category_id !== AppState.paintingCatFilter) return false;
    if (q) {
      const hay = `${p.title} ${p.subtitle || ''} ${getCategoryName(p.category_id)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (singlePaintings.length === 0) {
    return `
      <div class="empty-state">
        <h3>لا توجد لوحات مطابقة لبحثك</h3>
        <p>يمكنك إضافة لوحة جديدة أو إعادة ضبط فلاتر القسم والبحث.</p>
        <button type="button" class="btn btn-outline btn-sm" id="paintings-reset-btn">عرض كل اللوحات</button>
      </div>
    `;
  }

  return `
    <div class="paintings-grid">
      ${singlePaintings.map(p => `
        <article class="card painting-card">
          <div class="painting-media">
            ${renderResilientImg(p.image_url, p.title)}
          </div>
          <div class="painting-body">
            <div>
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
                <div>
                  <h3 class="painting-title">${escapeHtml(p.title)}</h3>
                  <div class="painting-meta">${escapeHtml(getCategoryName(p.category_id))} · ترتيب #${Number(p.sort_order || 0)}</div>
                </div>
                <span class="badge ${p.is_available ? 'badge-emerald' : 'badge-crimson'}">${p.is_available ? 'متاحة' : 'مخفية'}</span>
              </div>
              <p style="margin:8px 0 10px;font-size:13px;color:var(--navy-muted);">${escapeHtml(p.subtitle || '')}</p>
              <div class="sizes-preview">
                ${(p.sizes || []).map(sz => {
                  const cost = typeof sz.cost_price === 'number' ? sz.cost_price : Math.round(sz.price * 0.45);
                  const net = sz.price - cost;
                  return `
                    <span class="size-chip tabular" title="التكلفة السرية: ${cost} ج.م · صافي الربح: ${net} ج.م">
                      ${escapeHtml(sz.label)} — ${formatCurrency(sz.price)} <span style="color:var(--status-emerald);font-size:11px;">(ربح ${net})</span>
                    </span>
                  `;
                }).join('')}
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:12px;border-top:1px solid var(--border-soft);">
              <label class="switch">
                <input type="checkbox" ${p.is_available ? 'checked' : ''} data-switch-product="${escapeHtml(p.id)}" aria-label="تغيير إتاحة ${escapeHtml(p.title)}" />
                <span class="switch-track"></span>
                <span class="switch-label">${p.is_available ? 'متاحة' : 'مخفية'}</span>
              </label>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" data-edit-product="${escapeHtml(p.id)}">تعديل</button>
                <button type="button" class="btn btn-danger-soft btn-sm" data-delete-product="${escapeHtml(p.id)}" aria-label="حذف ${escapeHtml(p.title)}">حذف</button>
              </div>
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function bindPaintingsGridEvents(container) {
  container.querySelector('#paintings-reset-btn')?.addEventListener('click', () => {
    AppState.paintingSearch = '';
    AppState.paintingCatFilter = 'all';
    renderPaintingsView(container, false);
  });

  container.querySelectorAll('[data-switch-product]').forEach(cb => {
    cb.addEventListener('change', async () => {
      cb.disabled = true;
      const updated = await StoreService.products.toggleAvailability(cb.dataset.switchProduct);
      cb.disabled = false;
      if (updated) {
        showToast(`تم تحديث إتاحة «${updated.title}» إلى ${updated.is_available ? 'متاحة' : 'مخفية'}`);
        renderPaintingsView(container, false);
      } else {
        cb.checked = !cb.checked;
      }
    });
  });

  container.querySelectorAll('[data-edit-product]').forEach(btn => {
    btn.addEventListener('click', () => openProductModal(btn.dataset.editProduct));
  });

  container.querySelectorAll('[data-delete-product]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const p = await StoreService.products.getById(btn.dataset.deleteProduct);
      if (!p) return;
      openConfirm({
        title: 'حذف اللوحة من الكتالوج',
        message: `هل أنت متأكد من حذف «${p.title}» نهائياً من كتالوج المتجر؟`,
        onConfirm: async () => {
          const ok = await StoreService.products.delete(p.id);
          if (ok) {
            showToast(`تم حذف «${p.title}» بنجاح`, 'info');
            renderPaintingsView(container, true);
          }
        }
      });
    });
  });
}

async function renderPaintingsView(container, forceRefresh = false) {
  const [products, categories] = await Promise.all([
    StoreService.products.getAll(forceRefresh),
    StoreService.categories.getAll(forceRefresh)
  ]);
  const exclusiveSet = products.find(p => p.is_exclusive_set);
  const baseExPrice = exclusiveSet?.sizes[0]?.price || 3999;
  const baseExCost = exclusiveSet?.sizes[0]?.cost_price ?? 1650;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">إدارة اللوحات والكتالوج</h2>
        <p class="section-sub">أي تعديل هنا يظهر فوراً في المتجر — وأسعار التكلفة تظل سرية في قاعدة البيانات</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-painting">+ إضافة لوحة جديدة</button>
    </div>

    ${exclusiveSet ? `
      <section class="exclusive-banner" aria-label="الطقم الحصري المثبت">
        <div class="exclusive-img-wrap">
          ${renderResilientImg(exclusiveSet.image_url, exclusiveSet.title)}
        </div>
        <div class="exclusive-body">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <span class="badge badge-vanilla">${escapeHtml(exclusiveSet.badge_text || 'طقم 3 قطع حصري')}</span>
              <span class="badge ${exclusiveSet.is_available ? 'badge-emerald' : 'badge-crimson'}">${exclusiveSet.is_available ? 'متاحة للطلب' : 'مخفية'}</span>
            </div>
            <h3 style="margin:0;font-size:21px;font-weight:700;color:#FFFFFF;">${escapeHtml(exclusiveSet.title)}</h3>
            <p style="margin:6px 0 12px;font-size:13.5px;color:rgba(255,255,255,0.8);">${escapeHtml(exclusiveSet.subtitle || '')}</p>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px;">
              <span class="exclusive-price tabular">${formatCurrency(baseExPrice)}</span>
              <span class="tabular" style="font-size:13px;color:rgba(243,229,171,0.92);">المقاس: ${escapeHtml(exclusiveSet.sizes[0]?.label || '150×60 سم')}</span>
              <span class="badge tabular" style="background:rgba(255,255,255,0.12);color:#A7F3D0;">التكلفة: ${formatCurrency(baseExCost)} · الربح: ${formatCurrency(baseExPrice - baseExCost)}</span>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
            <button type="button" class="btn btn-primary btn-sm" data-edit-product="${escapeHtml(exclusiveSet.id)}">تعديل الطقم الحصري</button>
            <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.12);color:#FFFFFF;" data-toggle-product="${escapeHtml(exclusiveSet.id)}">
              ${exclusiveSet.is_available ? 'إخفاء مؤقتاً' : 'إتاحة في المتجر'}
            </button>
          </div>
        </div>
      </section>
    ` : ''}

    <div class="toolbar">
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="paintings-search-input" class="form-input" type="search" placeholder="ابحث باسم اللوحة أو الوصف..." value="${escapeHtml(AppState.paintingSearch)}" />
      </div>
      <select id="paintings-cat-filter" class="form-select toolbar-select" aria-label="تصفية حسب القسم">
        <option value="all">كل الأقسام</option>
        ${categories.map(c => `<option value="${escapeHtml(c.id)}" ${AppState.paintingCatFilter === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
      </select>
    </div>

    <div id="paintings-results">${buildPaintingsGridHtml(products, categories)}</div>
  `;

  const resultsWrap = container.querySelector('#paintings-results');
  const refreshGridOnly = () => {
    resultsWrap.innerHTML = buildPaintingsGridHtml(products, categories);
    bindPaintingsGridEvents(container);
  };

  bindPaintingsGridEvents(container);
  container.querySelector('#btn-add-painting')?.addEventListener('click', () => openProductModal());

  container.querySelector('#paintings-search-input')?.addEventListener('input', e => {
    AppState.paintingSearch = e.target.value;
    refreshGridOnly();
  });

  container.querySelector('#paintings-cat-filter')?.addEventListener('change', e => {
    AppState.paintingCatFilter = e.target.value;
    refreshGridOnly();
  });

  container.querySelectorAll('[data-toggle-product]').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const updated = await StoreService.products.toggleAvailability(btn.dataset.toggleProduct);
      btn.disabled = false;
      if (updated) {
        showToast(`تم تغيير حالة «${updated.title}» إلى ${updated.is_available ? 'متاحة' : 'مخفية'}`);
        renderPaintingsView(container, false);
      }
    });
  });
}

async function openProductModal(productId = null) {
  const [existing, categories, allProducts] = await Promise.all([
    productId ? StoreService.products.getById(productId) : Promise.resolve(null),
    StoreService.categories.getAll(),
    StoreService.products.getAll()
  ]);

  let sizesState =
    existing && existing.sizes?.length
      ? existing.sizes.map(s => ({
          label: s.label,
          price: s.price,
          cost_price: typeof s.cost_price === 'number' ? s.cost_price : Math.round(s.price * 0.45)
        }))
      : [{ label: '60×40 سم', price: 500, cost_price: 210 }];
  let selectedImageFile = null;
  let previewSrc = existing?.image_url || '';

  openModal({
    title: existing ? `تعديل ${existing.title}` : 'إضافة لوحة جديدة',
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="prod-title">اسم اللوحة *</label>
        <input id="prod-title" class="form-input" type="text" placeholder="مثال: لوحة واحة سيوة" value="${escapeHtml(existing?.title || '')}" />
      </div>

      <div class="form-group">
        <label class="form-label" for="prod-subtitle">وصف مختصر للوحة</label>
        <input id="prod-subtitle" class="form-input" type="text" placeholder="طباعة كانفس فاخرة بألوان بدوية دافئة..." value="${escapeHtml(existing?.subtitle || '')}" />
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="prod-category">القسم *</label>
          <select id="prod-category" class="form-select">
            ${categories.map(c => `<option value="${escapeHtml(c.id)}" ${existing?.category_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="prod-sort-order">ترتيب العرض</label>
          <input id="prod-sort-order" class="form-input tabular" type="number" min="0" value="${existing?.sort_order ?? allProducts.length}" />
        </div>
      </div>

      <div class="form-grid-2" style="margin-bottom:14px;">
        <label class="switch">
          <input id="prod-available" type="checkbox" ${existing ? (existing.is_available ? 'checked' : '') : 'checked'} />
          <span class="switch-track"></span>
          <span class="switch-label">متاحة للطلب في المتجر</span>
        </label>
        <label class="switch">
          <input id="prod-exclusive" type="checkbox" ${existing?.is_exclusive_set ? 'checked' : ''} />
          <span class="switch-track"></span>
          <span class="switch-label">تثبيت كطقم 3 قطع حصري</span>
        </label>
      </div>

      <div class="form-group" id="prod-badge-wrap" style="${existing?.is_exclusive_set ? '' : 'display:none;'}">
        <label class="form-label" for="prod-badge">نص شارة الطقم الحصري</label>
        <input id="prod-badge" class="form-input" type="text" placeholder="طقم 3 قطع حصري" value="${escapeHtml(existing?.badge_text || 'طقم 3 قطع حصري')}" />
      </div>

      <div class="form-group">
        <label class="form-label" for="prod-img-url">رابط صورة اللوحة أو رفع صورة مباشرة (تُضغط تلقائياً)</label>
        <input id="prod-img-url" class="form-input ltr-inline" style="width:100%;text-align:right;margin-bottom:8px;" type="url" placeholder="https://res.cloudinary.com/..." value="${escapeHtml(existing?.image_url || '')}" />
        <input id="prod-img-file" type="file" accept="image/jpeg,image/png,image/webp" class="form-input" style="padding:8px 12px;" aria-label="رفع صورة اللوحة من الجهاز" />
        <div id="prod-img-preview" style="margin-top:10px;border-radius:12px;overflow:hidden;border:1px solid var(--border-soft);max-height:190px;${previewSrc ? '' : 'display:none;'}">
          ${previewSrc ? renderResilientImg(previewSrc, existing?.title || 'معاينة اللوحة') : ''}
        </div>
      </div>

      <div class="form-group" style="margin-bottom:4px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
          <label class="form-label" style="margin:0;">المقاسات، سعر البيع، وسعر التكلفة السري *</label>
          <button type="button" class="btn btn-soft btn-sm" id="btn-add-size-row">+ إضافة مقاس</button>
        </div>
        <p class="form-hint" style="margin:0 0 8px;">سعر التكلفة يُحفظ في جدول سري محمي للإدارة فقط لحساب صافي الربح الحقيقي.</p>
        <div id="sizes-builder-list"></div>
      </div>

      <div id="prod-form-error" class="form-error" role="alert"></div>
    `,
    footHtml: `
      ${existing && !existing.is_exclusive_set ? `<button type="button" class="btn btn-danger-soft" id="btn-modal-delete-prod">حذف اللوحة</button>` : ''}
      <button type="button" class="btn btn-outline" id="btn-cancel-prod">إلغاء</button>
      <button type="button" class="btn btn-primary" id="btn-save-prod">${existing ? 'حفظ التعديلات' : 'إضافة اللوحة'}</button>
    `,
    onMount(bodyEl, footEl) {
      const sizesContainer = bodyEl.querySelector('#sizes-builder-list');
      const imgUrlInp = bodyEl.querySelector('#prod-img-url');
      const imgFileInp = bodyEl.querySelector('#prod-img-file');
      const imgPreview = bodyEl.querySelector('#prod-img-preview');
      const exclusiveCb = bodyEl.querySelector('#prod-exclusive');
      const badgeWrap = bodyEl.querySelector('#prod-badge-wrap');

      exclusiveCb?.addEventListener('change', () => {
        if (badgeWrap) badgeWrap.style.display = exclusiveCb.checked ? 'block' : 'none';
      });

      const renderSizeRows = () => {
        sizesContainer.innerHTML = sizesState.map((sz, idx) => `
          <div class="size-builder-row">
            <input type="text" class="form-input" data-sz-label="${idx}" placeholder="المقاس (60×40 سم)" value="${escapeHtml(sz.label)}" aria-label="المقاس رقم ${idx + 1}" />
            <input type="number" class="form-input tabular" data-sz-price="${idx}" min="50" step="10" placeholder="سعر البيع" value="${sz.price}" aria-label="سعر البيع رقم ${idx + 1}" title="سعر البيع للعميل (ج.م)" />
            <input type="number" class="form-input tabular" data-sz-cost="${idx}" min="0" step="10" placeholder="التكلفة" value="${sz.cost_price ?? 0}" aria-label="سعر التكلفة رقم ${idx + 1}" title="سعر التكلفة السري (ج.م)" />
            <button type="button" class="btn btn-danger-soft btn-icon" style="min-height:44px;min-width:40px;" data-sz-remove="${idx}" aria-label="حذف المقاس رقم ${idx + 1}" ${sizesState.length <= 1 ? 'disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
          </div>
        `).join('');

        sizesContainer.querySelectorAll('[data-sz-label]').forEach(inp => {
          inp.addEventListener('input', () => { sizesState[Number(inp.dataset.szLabel)].label = inp.value; });
        });
        sizesContainer.querySelectorAll('[data-sz-price]').forEach(inp => {
          inp.addEventListener('input', () => { sizesState[Number(inp.dataset.szPrice)].price = Number(inp.value) || 0; });
        });
        sizesContainer.querySelectorAll('[data-sz-cost]').forEach(inp => {
          inp.addEventListener('input', () => { sizesState[Number(inp.dataset.szCost)].cost_price = Math.max(0, Number(inp.value) || 0); });
        });
        sizesContainer.querySelectorAll('[data-sz-remove]').forEach(btn => {
          btn.addEventListener('click', () => {
            if (sizesState.length <= 1) return;
            sizesState.splice(Number(btn.dataset.szRemove), 1);
            renderSizeRows();
          });
        });
      };
      renderSizeRows();

      bodyEl.querySelector('#btn-add-size-row').addEventListener('click', () => {
        sizesState.push({ label: '', price: 800, cost_price: 340 });
        renderSizeRows();
      });

      const updatePreview = src => {
        previewSrc = src;
        if (src) {
          imgPreview.style.display = 'block';
          imgPreview.innerHTML = renderResilientImg(src, 'معاينة اللوحة');
        } else {
          imgPreview.style.display = 'none';
          imgPreview.innerHTML = '';
        }
      };

      imgUrlInp.addEventListener('input', () => {
        selectedImageFile = null;
        updatePreview(imgUrlInp.value.trim());
      });
      imgFileInp.addEventListener('change', e => {
        const file = e.target.files?.[0];
        if (!file) return;
        selectedImageFile = file;
        updatePreview(trackObjectUrl(file));
      });

      footEl.querySelector('#btn-cancel-prod').addEventListener('click', closeModal);
      footEl.querySelector('#btn-modal-delete-prod')?.addEventListener('click', () => {
        closeModal();
        openConfirm({
          title: 'حذف اللوحة',
          message: `هل أنت متأكد من حذف «${existing.title}» من المتجر؟`,
          onConfirm: async () => {
            const ok = await StoreService.products.delete(existing.id);
            if (ok) {
              showToast(`تم حذف «${existing.title}»`, 'info');
              if (AppState.section === 'paintings') renderPaintingsView(document.getElementById('main-content'), true);
            }
          }
        });
      });

      footEl.querySelector('#btn-save-prod').addEventListener('click', async () => {
        const title = bodyEl.querySelector('#prod-title').value.trim();
        const subtitle = bodyEl.querySelector('#prod-subtitle').value.trim();
        const category_id = bodyEl.querySelector('#prod-category').value;
        const sort_order = Number(bodyEl.querySelector('#prod-sort-order').value) || 0;
        const is_available = bodyEl.querySelector('#prod-available').checked;
        const is_exclusive_set = bodyEl.querySelector('#prod-exclusive').checked;
        const badge_text = is_exclusive_set
          ? (bodyEl.querySelector('#prod-badge').value.trim() || 'طقم 3 قطع حصري')
          : '';
        const validSizes = sizesState
          .map(s => ({
            label: String(s.label || '').trim(),
            price: Number(s.price),
            cost_price: Math.max(0, Number(s.cost_price) || 0)
          }))
          .filter(s => s.label && s.price > 0);
        const errEl = bodyEl.querySelector('#prod-form-error');

        if (!title) { errEl.textContent = 'يرجى إدخال اسم اللوحة.'; return; }
        if (!validSizes.length) { errEl.textContent = 'يرجى إدخال مقاس واحد وسعر بيع صحيح على الأقل.'; return; }

        const saveBtn = footEl.querySelector('#btn-save-prod');
        saveBtn.disabled = true;
        saveBtn.textContent = 'جاري الحفظ...';
        errEl.textContent = '';

        try {
          let finalImageUrl = imgUrlInp.value.trim();
          if (selectedImageFile) {
            finalImageUrl = await StoreService.uploadStoreMedia(selectedImageFile, 'products');
          }

          const saved = await StoreService.products.save({
            id: existing?.id,
            title,
            subtitle,
            category_id,
            sort_order,
            is_exclusive_set,
            badge_text,
            image_url: finalImageUrl,
            sizes: validSizes,
            is_available
          });
          if (saved) {
            closeModal();
            showToast(existing ? `تم تحديث «${title}» بنجاح` : `تمت إضافة «${title}» إلى المتجر`);
            if (AppState.section === 'paintings') renderPaintingsView(document.getElementById('main-content'), true);
          } else {
            saveBtn.disabled = false;
            saveBtn.textContent = existing ? 'حفظ التعديلات' : 'إضافة اللوحة';
          }
        } catch (err) {
          errEl.textContent = err.message || 'تعذر رفع الصورة أو حفظ اللوحة.';
          saveBtn.disabled = false;
          saveBtn.textContent = existing ? 'حفظ التعديلات' : 'إضافة اللوحة';
        }
      });
    }
  });
}

// =========================================================================
// 8. SECTION F: CATEGORIES MANAGEMENT
// =========================================================================
async function renderCategoriesView(container, forceRefresh = false) {
  const [categories, products] = await Promise.all([
    StoreService.categories.getAll(forceRefresh),
    StoreService.products.getAll(forceRefresh)
  ]);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">إدارة الأقسام</h2>
        <p class="section-sub">تنظيم أقسام اللوحات وترتيب ظهورها في واجهة متجر أفـــانـيـن</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-category">+ إضافة قسم جديد</button>
    </div>

    <div class="card desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>الترتيب</th>
            <th>اسم القسم</th>
            <th>عدد اللوحات</th>
            <th>الحالة</th>
            <th>إجراءات</th>
          </tr>
        </thead>
        <tbody>
          ${categories.map(c => {
            const count = products.filter(p => p.category_id === c.id).length;
            return `
              <tr>
                <td class="tabular" style="font-weight:700;">#${c.sort_order}</td>
                <td style="font-weight:700;">${escapeHtml(c.name)}</td>
                <td class="tabular">${count} لوحة</td>
                <td>
                  <label class="switch">
                    <input type="checkbox" ${c.is_active ? 'checked' : ''} data-toggle-cat="${escapeHtml(c.id)}" aria-label="تفعيل قسم ${escapeHtml(c.name)}" />
                    <span class="switch-track"></span>
                    <span class="switch-label">${c.is_active ? 'نشط' : 'مخفي'}</span>
                  </label>
                </td>
                <td>
                  <div style="display:flex;gap:8px;">
                    <button type="button" class="btn btn-outline btn-sm" data-edit-cat="${escapeHtml(c.id)}">تعديل</button>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-delete-cat="${escapeHtml(c.id)}">حذف</button>
                  </div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>

    <div class="mobile-card-list">
      ${categories.map(c => {
        const count = products.filter(p => p.category_id === c.id).length;
        return `
          <article class="card order-card">
            <div class="order-card-head">
              <div>
                <div style="font-weight:700;font-size:15.5px;">${escapeHtml(c.name)}</div>
                <div class="tabular" style="font-size:12.5px;color:var(--text-muted);">الترتيب: #${c.sort_order} · ${count} لوحة</div>
              </div>
              <span class="badge ${c.is_active ? 'badge-emerald' : 'badge-crimson'}">${c.is_active ? 'نشط' : 'مخفي'}</span>
            </div>
            <div class="order-card-foot">
              <label class="switch">
                <input type="checkbox" ${c.is_active ? 'checked' : ''} data-toggle-cat="${escapeHtml(c.id)}" aria-label="تفعيل قسم ${escapeHtml(c.name)}" />
                <span class="switch-track"></span>
                <span class="switch-label">${c.is_active ? 'نشط' : 'مخفي'}</span>
              </label>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-outline btn-sm" data-edit-cat="${escapeHtml(c.id)}">تعديل</button>
                <button type="button" class="btn btn-danger-soft btn-sm" data-delete-cat="${escapeHtml(c.id)}">حذف</button>
              </div>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;

  container.querySelector('#btn-add-category')?.addEventListener('click', () => openCategoryModal());
  container.querySelectorAll('[data-toggle-cat]').forEach(cb => {
    cb.addEventListener('change', async () => {
      cb.disabled = true;
      const cat = await StoreService.categories.toggleActive(cb.dataset.toggleCat);
      cb.disabled = false;
      if (cat) {
        showToast(`تم تحديث حالة قسم «${cat.name}»`);
        renderCategoriesView(container, false);
      } else {
        cb.checked = !cb.checked;
      }
    });
  });
  container.querySelectorAll('[data-edit-cat]').forEach(btn => {
    btn.addEventListener('click', () => openCategoryModal(btn.dataset.editCat));
  });
  container.querySelectorAll('[data-delete-cat]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const cat = await StoreService.categories.getById(btn.dataset.deleteCat);
      if (!cat) return;
      openConfirm({
        title: 'حذف القسم',
        message: `هل تريد حذف قسم «${cat.name}»؟ ستبقى اللوحات المرتبطة به محفوظة.`,
        onConfirm: async () => {
          const ok = await StoreService.categories.delete(cat.id);
          if (ok) {
            showToast(`تم حذف قسم «${cat.name}»`, 'info');
            renderCategoriesView(container, true);
          }
        }
      });
    });
  });
}

async function openCategoryModal(catId = null) {
  const [existing, allCats] = await Promise.all([
    catId ? StoreService.categories.getById(catId) : Promise.resolve(null),
    StoreService.categories.getAll()
  ]);

  openModal({
    title: existing ? `تعديل قسم ${existing.name}` : 'إضافة قسم جديد',
    small: true,
    bodyHtml: `
      <div class="form-group">
        <label class="form-label" for="cat-name">اسم القسم *</label>
        <input id="cat-name" class="form-input" type="text" placeholder="مثال: الخط العربي المعاصر" value="${escapeHtml(existing?.name || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label" for="cat-order">ترتيب العرض</label>
        <input id="cat-order" class="form-input tabular" type="number" min="1" value="${existing?.sort_order ?? allCats.length + 1}" />
      </div>
      <label class="switch">
        <input id="cat-active" type="checkbox" ${existing ? (existing.is_active ? 'checked' : '') : 'checked'} />
        <span class="switch-track"></span>
        <span class="switch-label">قسم نشط وظاهر في المتجر</span>
      </label>
      <div id="cat-error" class="form-error" role="alert"></div>
    `,
    footHtml: `
      <button type="button" class="btn btn-outline" id="cat-cancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="cat-save">حفظ القسم</button>
    `,
    onMount(bodyEl, footEl) {
      footEl.querySelector('#cat-cancel').addEventListener('click', closeModal);
      const saveBtn = footEl.querySelector('#cat-save');
      saveBtn.addEventListener('click', async () => {
        const name = bodyEl.querySelector('#cat-name').value.trim();
        if (!name) { bodyEl.querySelector('#cat-error').textContent = 'يرجى إدخال اسم القسم.'; return; }
        saveBtn.disabled = true;
        saveBtn.textContent = 'جاري الحفظ...';
        const saved = await StoreService.categories.save({
          id: existing?.id,
          slug: existing?.slug,
          name,
          sort_order: Number(bodyEl.querySelector('#cat-order').value) || 1,
          is_active: bodyEl.querySelector('#cat-active').checked
        });
        if (saved) {
          closeModal();
          showToast(existing ? 'تم تعديل القسم بنجاح' : 'تمت إضافة القسم بنجاح');
          renderCategoriesView(document.getElementById('main-content'), true);
        } else {
          saveBtn.disabled = false;
          saveBtn.textContent = 'حفظ القسم';
        }
      });
    }
  });
}

// =========================================================================
// 9. SECTION G: CUSTOMER REELS MANAGEMENT
// =========================================================================
async function renderReelsView(container, forceRefresh = false) {
  const [reels, products] = await Promise.all([
    StoreService.reels.getAll(forceRefresh),
    StoreService.products.getAll(forceRefresh)
  ]);
  const prodMap = new Map(products.map(p => [p.id, p.title]));

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">فيديوهات وتجارب العملاء «من بيوت عملائنا»</h2>
        <p class="section-sub">إدارة مقاطع الفيديو الحقيقية وآراء العملاء المرتبطة بلوحات المتجر (حتى 25 ميجابايت)</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-reel">+ إضافة فيديو جديد</button>
    </div>

    ${reels.length === 0 ? `
      <div class="empty-state">
        <h3>لا توجد فيديوهات عملاء بعد</h3>
        <p>أضف أول تجربة مصورة من بيوت عملاء أفـــانـيـن لعرضها في الصفحة الرئيسية.</p>
        <button type="button" class="btn btn-primary btn-sm" id="btn-add-reel-empty">+ إضافة فيديو</button>
      </div>
    ` : `
      <div class="reels-grid">
        ${reels.map(r => {
          const prodTitle = prodMap.get(r.product_id) || 'غير محددة';
          return `
            <article class="card painting-card">
              <div class="reel-cover">
                ${renderResilientImg(r.cover_url, r.customer_name)}
                <span class="reel-duration tabular">${escapeHtml(r.duration || '0:25')}</span>
              </div>
              <div class="painting-body">
                <div>
                  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:6px;">
                    <div>
                      <div style="font-weight:700;font-size:15px;">${escapeHtml(r.customer_name)}</div>
                      <div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(r.governorate)} · ${escapeHtml(r.neighborhood)}</div>
                    </div>
                    <span class="badge ${r.is_visible ? 'badge-emerald' : 'badge-crimson'}">${r.is_visible ? 'ظاهر' : 'مخفي'}</span>
                  </div>
                  <p style="margin:8px 0;font-size:13.5px;color:var(--navy-royal);background:var(--vanilla-main);padding:10px 12px;border-radius:10px;">«${escapeHtml(r.quote)}»</p>
                  <div style="font-size:12.5px;color:var(--navy-muted);">اللوحة المرتبطة: <strong>${escapeHtml(prodTitle)}</strong></div>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:12px;border-top:1px solid var(--border-soft);">
                  <label class="switch">
                    <input type="checkbox" ${r.is_visible ? 'checked' : ''} data-toggle-reel="${escapeHtml(r.id)}" aria-label="إظهار فيديو ${escapeHtml(r.customer_name)}" />
                    <span class="switch-track"></span>
                    <span class="switch-label">${r.is_visible ? 'ظاهر' : 'مخفي'}</span>
                  </label>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-outline btn-sm" data-edit-reel="${escapeHtml(r.id)}">تعديل</button>
                    <button type="button" class="btn btn-danger-soft btn-sm" data-delete-reel="${escapeHtml(r.id)}">حذف</button>
                  </div>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `}
  `;

  container.querySelector('#btn-add-reel')?.addEventListener('click', () => openReelModal());
  container.querySelector('#btn-add-reel-empty')?.addEventListener('click', () => openReelModal());
  container.querySelectorAll('[data-toggle-reel]').forEach(cb => {
    cb.addEventListener('change', async () => {
      cb.disabled = true;
      const r = await StoreService.reels.toggleVisibility(cb.dataset.toggleReel);
      cb.disabled = false;
      if (r) {
        showToast(`تم تحديث ظهور فيديو «${r.customer_name}»`);
        renderReelsView(container, false);
      } else {
        cb.checked = !cb.checked;
      }
    });
  });
  container.querySelectorAll('[data-edit-reel]').forEach(btn => {
    btn.addEventListener('click', () => openReelModal(btn.dataset.editReel));
  });
  container.querySelectorAll('[data-delete-reel]').forEach(btn => {
    btn.addEventListener('click', () => {
      const r = reels.find(x => x.id === btn.dataset.deleteReel);
      if (!r) return;
      openConfirm({
        title: 'حذف فيديو العميل',
        message: `هل تريد حذف تجربة العميل «${r.customer_name}»؟`,
        onConfirm: async () => {
          const ok = await StoreService.reels.delete(r.id);
          if (ok) {
            showToast('تم حذف الفيديو بنجاح', 'info');
            renderReelsView(container, true);
          }
        }
      });
    });
  });
}

async function openReelModal(reelId = null) {
  const [allReels, products, govs] = await Promise.all([
    StoreService.reels.getAll(),
    StoreService.products.getAll(),
    StoreService.governorates.getAll()
  ]);
  const existing = reelId ? allReels.find(r => r.id === reelId) : null;
  let coverFile = null;
  let videoFile = null;

  openModal({
    title: existing ? `تعديل فيديو ${existing.customer_name}` : 'إضافة فيديو تجربة عميل',
    bodyHtml: `
      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="reel-name">اسم العميل *</label>
          <input id="reel-name" class="form-input" type="text" placeholder="مثال: م. سارة المنصور" value="${escapeHtml(existing?.customer_name || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="reel-duration">مدة الفيديو</label>
          <input id="reel-duration" class="form-input tabular" type="text" placeholder="0:30" value="${escapeHtml(existing?.duration || '0:25')}" />
        </div>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="reel-gov">المحافظة</label>
          <select id="reel-gov" class="form-select">
            ${govs.map(g => `<option value="${escapeHtml(g.name)}" ${existing?.governorate === g.name ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="reel-hood">الحي / المنطقة *</label>
          <input id="reel-hood" class="form-input" type="text" placeholder="مثال: المعادي / سموحة" value="${escapeHtml(existing?.neighborhood || '')}" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="reel-product">اللوحة المرتبطة</label>
        <select id="reel-product" class="form-select">
          ${products.map(p => `<option value="${escapeHtml(p.id)}" ${existing?.product_id === p.id ? 'selected' : ''}>${escapeHtml(p.title)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label class="form-label" for="reel-quote">رأي العميل *</label>
        <textarea id="reel-quote" class="form-textarea" placeholder="انطباع العميل عن جودة اللوحة والتغليف...">${escapeHtml(existing?.quote || '')}</textarea>
      </div>

      <div class="form-group">
        <label class="form-label" for="reel-video-url">رابط الفيديو (MP4) أو رفع فيديو (حتى 25 ميجا)</label>
        <input id="reel-video-url" class="form-input ltr-inline" style="width:100%;text-align:right;margin-bottom:8px;" type="url" placeholder="https://..." value="${escapeHtml(existing?.video_url || '')}" />
        <input id="reel-video-file" type="file" accept="video/mp4" class="form-input" style="padding:8px 12px;" aria-label="رفع فيديو MP4" />
      </div>

      <div class="form-group">
        <label class="form-label" for="reel-cover-url">رابط صورة الغلاف أو رفع صورة من جهازك</label>
        <input id="reel-cover-url" class="form-input ltr-inline" style="width:100%;text-align:right;margin-bottom:8px;" type="url" placeholder="https://..." value="${escapeHtml(existing?.cover_url || '')}" />
        <input id="reel-cover-file" type="file" accept="image/jpeg,image/png,image/webp" class="form-input" style="padding:8px 12px;" aria-label="رفع صورة الغلاف" />
        <div id="reel-cover-preview" style="margin-top:10px;border-radius:12px;overflow:hidden;border:1px solid var(--border-soft);max-height:170px;${existing?.cover_url ? '' : 'display:none;'}">
          ${existing?.cover_url ? renderResilientImg(existing.cover_url, 'معاينة غلاف الفيديو') : ''}
        </div>
      </div>

      <label class="switch">
        <input id="reel-visible" type="checkbox" ${existing ? (existing.is_visible ? 'checked' : '') : 'checked'} />
        <span class="switch-track"></span>
        <span class="switch-label">إظهار الفيديو في قسم «من بيوت عملائنا»</span>
      </label>
      <div id="reel-error" class="form-error" role="alert"></div>
    `,
    footHtml: `
      <button type="button" class="btn btn-outline" id="reel-cancel">إلغاء</button>
      <button type="button" class="btn btn-primary" id="reel-save">حفظ الفيديو</button>
    `,
    onMount(bodyEl, footEl) {
      const coverInp = bodyEl.querySelector('#reel-cover-url');
      const coverPrev = bodyEl.querySelector('#reel-cover-preview');

      coverInp.addEventListener('input', () => {
        coverFile = null;
        const url = coverInp.value.trim();
        if (url) {
          coverPrev.style.display = 'block';
          coverPrev.innerHTML = renderResilientImg(url, 'معاينة الغلاف');
        } else {
          coverPrev.style.display = 'none';
          coverPrev.innerHTML = '';
        }
      });

      bodyEl.querySelector('#reel-cover-file')?.addEventListener('change', e => {
        const f = e.target.files?.[0];
        if (!f) return;
        coverFile = f;
        coverPrev.style.display = 'block';
        coverPrev.innerHTML = renderResilientImg(trackObjectUrl(f), 'معاينة الغلاف');
      });

      bodyEl.querySelector('#reel-video-file')?.addEventListener('change', e => {
        videoFile = e.target.files?.[0] || null;
      });

      footEl.querySelector('#reel-cancel').addEventListener('click', closeModal);
      footEl.querySelector('#reel-save').addEventListener('click', async () => {
        const customer_name = bodyEl.querySelector('#reel-name').value.trim();
        const neighborhood = bodyEl.querySelector('#reel-hood').value.trim();
        const quote = bodyEl.querySelector('#reel-quote').value.trim();
        const errEl = bodyEl.querySelector('#reel-error');
        if (!customer_name || !neighborhood || !quote) {
          errEl.textContent = 'يرجى استكمال اسم العميل والمنطقة ورأي العميل.';
          return;
        }
        const saveBtn = footEl.querySelector('#reel-save');
        saveBtn.disabled = true;
        saveBtn.textContent = 'جاري الحفظ...';
        try {
          let finalCover = coverInp.value.trim();
          let finalVideo = bodyEl.querySelector('#reel-video-url').value.trim();
          if (coverFile) finalCover = await StoreService.uploadStoreMedia(coverFile, 'reels');
          if (videoFile) finalVideo = await StoreService.uploadStoreMedia(videoFile, 'reels');

          const saved = await StoreService.reels.save({
            id: existing?.id,
            customer_name,
            governorate: bodyEl.querySelector('#reel-gov').value,
            neighborhood,
            quote,
            product_id: bodyEl.querySelector('#reel-product').value,
            duration: bodyEl.querySelector('#reel-duration').value.trim() || '0:25',
            video_url: finalVideo,
            cover_url: finalCover,
            is_visible: bodyEl.querySelector('#reel-visible').checked
          });
          if (saved) {
            closeModal();
            showToast(existing ? 'تم تعديل الفيديو بنجاح' : 'تمت إضافة فيديو العميل بنجاح');
            renderReelsView(document.getElementById('main-content'), true);
          } else {
            saveBtn.disabled = false;
            saveBtn.textContent = 'حفظ الفيديو';
          }
        } catch (err) {
          errEl.textContent = err.message || 'تعذر رفع الملفات أو الحفظ.';
          saveBtn.disabled = false;
          saveBtn.textContent = 'حفظ الفيديو';
        }
      });
    }
  });
}

// =========================================================================
// 10. SECTION H: SHIPPING RATES — ALL 27 EGYPTIAN GOVERNORATES
// =========================================================================
async function ensureShippingDraft(force = false) {
  if (force || !AppState.shippingDraft) {
    const govs = await StoreService.governorates.getAll(force);
    AppState.shippingDraft = govs.map(g => ({ ...g }));
    AppState.shippingDirty = false;
  }
  return AppState.shippingDraft;
}

async function saveAllShippingRates() {
  const btn = document.getElementById('btn-bulk-save-shipping');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'جاري الحفظ...';
  }
  const draft = await ensureShippingDraft(false);
  const saved = await StoreService.governorates.bulkSave(draft);
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'حفظ جميع التعديلات';
  }
  if (saved) {
    AppState.shippingDraft = saved.map(g => ({ ...g }));
    AppState.shippingDirty = false;
    showToast('تم حفظ أسعار الشحن لجميع المحافظات (27 محافظة) وتحديث المتجر بنجاح');
    if (AppState.section === 'shipping') renderShippingView(document.getElementById('main-content'), false);
  }
}

function buildShippingResultsHtml(draft) {
  const q = AppState.shippingSearch.trim().toLowerCase();
  const filtered = q ? draft.filter(g => g.name.toLowerCase().includes(q)) : draft;

  if (filtered.length === 0) {
    return `
      <div class="empty-state">
        <h3>لم يتم العثور على محافظة بهذا الاسم</h3>
        <p>تحقق من الكتابة أو امسح مربع البحث لعرض كافة المحافظات الـ 27.</p>
      </div>
    `;
  }

  return `
    <div class="card desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th>المحافظة</th>
            <th>سعر الشحن (ج.م)</th>
            <th>مدة التوصيل المتوقعة</th>
            <th>تفعيل الشحن</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map((g, i) => `
            <tr>
              <td class="tabular" style="color:var(--text-muted);">${i + 1}</td>
              <td style="font-weight:700;">${escapeHtml(g.name)}</td>
              <td>
                <div style="display:inline-flex;align-items:center;gap:6px;">
                  <input type="number" min="0" step="5" class="shipping-inline-input shipping-price-input tabular" data-ship-fee="${escapeHtml(g.id)}" value="${g.shipping_fee}" aria-label="سعر الشحن لمحافظة ${escapeHtml(g.name)}" />
                  <span style="font-size:12.5px;color:var(--text-muted);">ج.م</span>
                </div>
              </td>
              <td>
                <input type="text" class="shipping-inline-input" style="max-width:210px;" data-ship-days="${escapeHtml(g.id)}" value="${escapeHtml(g.delivery_days)}" aria-label="مدة التوصيل لمحافظة ${escapeHtml(g.name)}" />
              </td>
              <td>
                <label class="switch">
                  <input type="checkbox" ${g.is_active ? 'checked' : ''} data-ship-active="${escapeHtml(g.id)}" aria-label="تفعيل الشحن لمحافظة ${escapeHtml(g.name)}" />
                  <span class="switch-track"></span>
                  <span class="switch-label">${g.is_active ? 'مفعّل' : 'موقوف'}</span>
                </label>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div class="mobile-card-list">
      ${filtered.map(g => `
        <article class="card order-card">
          <div class="order-card-head">
            <strong style="font-size:15px;">${escapeHtml(g.name)}</strong>
            <label class="switch">
              <input type="checkbox" ${g.is_active ? 'checked' : ''} data-ship-active="${escapeHtml(g.id)}" aria-label="تفعيل الشحن لمحافظة ${escapeHtml(g.name)}" />
              <span class="switch-track"></span>
            </label>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="form-label" style="font-size:12px;">رسوم الشحن (ج.م)</label>
              <input type="number" min="0" step="5" class="shipping-inline-input tabular" data-ship-fee="${escapeHtml(g.id)}" value="${g.shipping_fee}" />
            </div>
            <div>
              <label class="form-label" style="font-size:12px;">مدة التوصيل</label>
              <input type="text" class="shipping-inline-input" data-ship-days="${escapeHtml(g.id)}" value="${escapeHtml(g.delivery_days)}" />
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

function bindShippingResultsEvents(container, draft) {
  container.querySelectorAll('[data-ship-fee]').forEach(inp => {
    inp.addEventListener('input', () => {
      const item = draft.find(g => g.id === inp.dataset.shipFee);
      if (item) {
        item.shipping_fee = Math.max(0, Number(inp.value) || 0);
        AppState.shippingDirty = true;
      }
    });
  });
  container.querySelectorAll('[data-ship-days]').forEach(inp => {
    inp.addEventListener('input', () => {
      const item = draft.find(g => g.id === inp.dataset.shipDays);
      if (item) {
        item.delivery_days = inp.value;
        AppState.shippingDirty = true;
      }
    });
  });
  container.querySelectorAll('[data-ship-active]').forEach(cb => {
    cb.addEventListener('change', () => {
      const item = draft.find(g => g.id === cb.dataset.shipActive);
      if (item) {
        item.is_active = cb.checked;
        AppState.shippingDirty = true;
      }
    });
  });
}

async function renderShippingView(container, forceRefresh = false) {
  const draft = await ensureShippingDraft(forceRefresh);
  const activeCount = draft.filter(g => g.is_active).length;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">أسعار الشحن لجميع محافظات مصر (27 محافظة)</h2>
        <p class="section-sub tabular">إجمالي المحافظات: ${draft.length} · المفعّلة للشحن: ${activeCount} محافظة</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-bulk-save-shipping">حفظ جميع التعديلات</button>
    </div>

    <div class="toolbar">
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="shipping-search-input" class="form-input" type="search" placeholder="ابحث باسم المحافظة (مثال: القاهرة، مطروح، الأقصر)..." value="${escapeHtml(AppState.shippingSearch)}" />
      </div>
    </div>

    <div id="shipping-results">${buildShippingResultsHtml(draft)}</div>
  `;

  const resultsWrap = container.querySelector('#shipping-results');
  bindShippingResultsEvents(container, draft);

  container.querySelector('#shipping-search-input')?.addEventListener('input', e => {
    AppState.shippingSearch = e.target.value;
    resultsWrap.innerHTML = buildShippingResultsHtml(draft);
    bindShippingResultsEvents(container, draft);
  });

  container.querySelector('#btn-bulk-save-shipping')?.addEventListener('click', saveAllShippingRates);
}

// =========================================================================
// 11. SECTION I: STORE, 50% DEPOSIT, SEO & AD PIXELS SETTINGS
// =========================================================================
function collectSettingsFormValues() {
  const waInp = document.getElementById('set-whatsapp');
  const heroInp = document.getElementById('set-hero-subtitle');
  const metaPixelInp = document.getElementById('set-meta-pixel');
  const tiktokPixelInp = document.getElementById('set-tiktok-pixel');
  const depEnabledCb = document.getElementById('set-deposit-enabled');
  const depPercentInp = document.getElementById('set-deposit-percent');
  const depWalletInp = document.getElementById('set-deposit-wallet');
  const depInstaInp = document.getElementById('set-deposit-instapay');
  const depInstrInp = document.getElementById('set-deposit-instructions');
  const seoTitleInp = document.getElementById('set-seo-title');
  const seoDescInp = document.getElementById('set-seo-desc');
  const seoKeywordsInp = document.getElementById('set-seo-keywords');
  const seoOgImgInp = document.getElementById('set-seo-og-image');

  const phrases = Array.from(document.querySelectorAll('[data-marquee-input]'))
    .map(inp => inp.value.trim())
    .filter(Boolean);

  return {
    whatsapp_number: waInp ? waInp.value.trim() : undefined,
    hero_subtitle: heroInp ? heroInp.value.trim() : undefined,
    meta_pixel_id: metaPixelInp ? metaPixelInp.value.trim() : undefined,
    tiktok_pixel_id: tiktokPixelInp ? tiktokPixelInp.value.trim() : undefined,
    deposit_enabled: depEnabledCb ? depEnabledCb.checked : undefined,
    deposit_percent: depPercentInp ? Math.max(1, Math.min(100, Number(depPercentInp.value) || 50)) : undefined,
    deposit_wallet_number: depWalletInp ? depWalletInp.value.trim() : undefined,
    deposit_instapay_handle: depInstaInp ? depInstaInp.value.trim() : undefined,
    deposit_instructions: depInstrInp ? depInstrInp.value.trim() : undefined,
    seo_title: seoTitleInp ? seoTitleInp.value.trim() : undefined,
    seo_description: seoDescInp ? seoDescInp.value.trim() : undefined,
    seo_keywords: seoKeywordsInp ? seoKeywordsInp.value.trim() : undefined,
    og_image_url: seoOgImgInp ? seoOgImgInp.value.trim() : undefined,
    marquee_phrases: phrases.length ? phrases : ['دفع عند الاستلام (كاش)']
  };
}

function buildSeoHeadSnippet(seo) {
  const title = escapeHtml(seo.seo_title || 'أفانين – لوحات بدوية مودرن على كانفاس أصلي');
  const desc = escapeHtml(seo.seo_description || '');
  const keywords = escapeHtml(seo.seo_keywords || '');
  const ogImg = escapeHtml(seo.og_image_url || DEFAULT_OG_IMAGE);
  return `<title>${title}</title>
<meta name="description" content="${desc}" />
<meta name="keywords" content="${keywords}" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${desc}" />
<meta property="og:image" content="${ogImg}" />
<meta property="og:image:secure_url" content="${ogImg}" />
<meta name="twitter:title" content="${title}" />
<meta name="twitter:description" content="${desc}" />
<meta name="twitter:image" content="${ogImg}" />`;
}

async function saveStoreSettings() {
  const topBtn = document.getElementById('btn-save-settings-top');
  const botBtn = document.getElementById('btn-save-settings-bottom');
  [topBtn, botBtn].forEach(b => {
    if (b) {
      b.disabled = true;
      b.textContent = 'جاري الحفظ...';
    }
  });

  const payload = collectSettingsFormValues();
  const saved = await StoreService.settings.save(payload);

  [topBtn, botBtn].forEach(b => {
    if (b) {
      b.disabled = false;
      b.textContent = 'حفظ جميع الإعدادات';
    }
  });

  if (saved) {
    showToast('تم حفظ الإعدادات والديبوزت والـ SEO وتحديث المتجر بنجاح');
    renderSettingsView(document.getElementById('main-content'), false);
  }
}

async function renderSettingsView(container, forceRefresh = false) {
  const settings = await StoreService.settings.get(forceRefresh);
  let phrases = Array.isArray(settings.marquee_phrases) && settings.marquee_phrases.length
    ? [...settings.marquee_phrases]
    : ['دفع عند الاستلام (كاش)'];

  const renderMarqueeBlockHtml = list => {
    const groupInner = list.map(p => `<span>★ ${escapeHtml(p)}</span>`).join('');
    return `
      <div class="marquee-preview" aria-label="معاينة حية للشريط المتحرك">
        <div class="marquee-track">
          <div class="marquee-group">${groupInner}</div>
          <div class="marquee-group" aria-hidden="true">${groupInner}</div>
        </div>
      </div>

      <div id="marquee-phrases-list">
        ${list.map((phrase, idx) => `
          <div class="phrase-row">
            <input type="text" class="form-input" style="min-height:40px;" data-marquee-input="${idx}" value="${escapeHtml(phrase)}" aria-label="عبارة الشريط رقم ${idx + 1}" />
            <button type="button" class="btn btn-outline btn-icon" style="min-width:38px;min-height:38px;" data-phrase-up="${idx}" aria-label="تحريك للأعلى" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="btn btn-outline btn-icon" style="min-width:38px;min-height:38px;" data-phrase-down="${idx}" aria-label="تحريك للأسفل" ${idx === list.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="btn btn-danger-soft btn-icon" style="min-width:38px;min-height:38px;" data-phrase-del="${idx}" aria-label="حذف العبارة رقم ${idx + 1}">✕</button>
          </div>
        `).join('')}
      </div>
    `;
  };

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">إعدادات المتجر، الديبوزت 50%، وتحسين الـ SEO</h2>
        <p class="section-sub">تحكم كامل في تحويل العربون، صورة ومظهر مشاركة الرابط، محركات البحث، الشريط المتحرك، والبكسل</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-save-settings-top">حفظ جميع الإعدادات</button>
    </div>

    <!-- 1. 50% Deposit Configuration Card -->
    <section class="card card-pad" style="margin-bottom:14px;">
      <div class="card-header-row">
        <div>
          <h3 class="card-title">إعدادات تحويل الديبوزت (العربون 50%)</h3>
          <p class="card-subtitle">تفعيل خيار تحويل العربون وإرفاق إسكرين شوت التحويل في صفحة إتمام الطلب</p>
        </div>
        <label class="switch">
          <input id="set-deposit-enabled" type="checkbox" ${settings.deposit_enabled !== false ? 'checked' : ''} />
          <span class="switch-track"></span>
          <span class="switch-label">${settings.deposit_enabled !== false ? 'مفعّل في المتجر' : 'موقوف'}</span>
        </label>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="set-deposit-percent">نسبة الديبوزت (%)</label>
          <input id="set-deposit-percent" class="form-input tabular" type="number" min="5" max="100" step="5" value="${Number(settings.deposit_percent) || 50}" />
          <p class="form-hint">الافتراضي 50% من إجمالي الفاتورة والباقي يُحصّل كاش عند الاستلام.</p>
        </div>
        <div class="form-group">
          <label class="form-label" for="set-deposit-wallet">رقم فودافون كاش / المحفظة الإلكترونية</label>
          <input id="set-deposit-wallet" class="form-input tabular ltr-inline" style="width:100%;text-align:right;" type="tel" placeholder="01012345678" value="${escapeHtml(settings.deposit_wallet_number || '')}" />
        </div>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="set-deposit-instapay">عنوان إنستاباي (InstaPay) — اختياري</label>
          <input id="set-deposit-instapay" class="form-input ltr-inline" style="width:100%;text-align:right;" type="text" placeholder="مثال: afaneen@instapay" value="${escapeHtml(settings.deposit_instapay_handle || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="set-deposit-instructions">رسالة التعليمات للعميل</label>
          <input id="set-deposit-instructions" class="form-input" type="text" value="${escapeHtml(settings.deposit_instructions || '')}" />
        </div>
      </div>
    </section>

    <!-- 2. SEO & Social Link Preview Card -->
    <section class="card card-pad" style="margin-bottom:14px;">
      <div class="card-header-row">
        <div>
          <h3 class="card-title">تعديل وتحسين الـ SEO ومعاينة مشاركة الرابط</h3>
          <p class="card-subtitle">تحكم في عنوان ووصف وصورة المتجر عند إرسال اللينك على واتساب وفيسبوك وظهوره في بحث جوجل</p>
        </div>
        <button type="button" class="btn btn-soft btn-sm" id="btn-copy-seo-tags">نسخ وسوم &lt;head&gt; للمتجر</button>
      </div>

      <div class="seo-preview-grid">
        <div class="seo-preview-og">
          <div class="seo-og-img-wrap" id="seo-og-preview-img">
            ${renderResilientImg(settings.og_image_url || DEFAULT_OG_IMAGE, 'معاينة صورة مشاركة الرابط')}
          </div>
          <div class="seo-og-meta">
            <div class="seo-og-domain">معاينة واتساب / فيسبوك</div>
            <div class="seo-og-title" id="seo-og-preview-title">${escapeHtml(settings.seo_title)}</div>
            <div class="seo-og-desc" id="seo-og-preview-desc">${escapeHtml(settings.seo_description)}</div>
          </div>
        </div>

        <div class="seo-preview-google">
          <div class="seo-google-url">معاينة نتائج بحث Google · أفانين</div>
          <div class="seo-google-title" id="seo-google-preview-title">${escapeHtml(settings.seo_title)}</div>
          <div class="seo-google-desc" id="seo-google-preview-desc">${escapeHtml(settings.seo_description)}</div>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="set-seo-title">عنوان المتجر في محركات البحث ومشاركة الرابط (اسم المتجر – وصف مختصر)</label>
        <input id="set-seo-title" class="form-input" type="text" value="${escapeHtml(settings.seo_title || '')}" />
        <div id="seo-title-counter" class="seo-counter tabular"></div>
      </div>

      <div class="form-group">
        <label class="form-label" for="set-seo-desc">وصف المتجر (Meta Description)</label>
        <textarea id="set-seo-desc" class="form-textarea">${escapeHtml(settings.seo_description || '')}</textarea>
        <div id="seo-desc-counter" class="seo-counter tabular"></div>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label" for="set-seo-keywords">الكلمات المفتاحية (SEO Keywords — مفصولة بفاصلة)</label>
          <input id="set-seo-keywords" class="form-input" type="text" value="${escapeHtml(settings.seo_keywords || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label" for="set-seo-og-image">رابط صورة مشاركة الرابط (OG Image) أو رفع صورة جديدة</label>
          <input id="set-seo-og-image" class="form-input ltr-inline" style="width:100%;text-align:right;margin-bottom:8px;" type="url" value="${escapeHtml(settings.og_image_url || DEFAULT_OG_IMAGE)}" />
          <input id="set-seo-og-file" type="file" accept="image/jpeg,image/png,image/webp" class="form-input" style="padding:8px 12px;" aria-label="رفع صورة مشاركة الرابط" />
        </div>
      </div>
    </section>

    <!-- 3. Marquee + General + Pixels -->
    <div class="charts-sub-grid">
      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">إدارة عبارات الشريط المتحرك</h3>
            <p class="card-subtitle">أضف، عدّل، أعد ترتيب أو احذف عبارات الشريط العلوي بدون فقدان باقي التعديلات</p>
          </div>
          <button type="button" class="btn btn-soft btn-sm" id="btn-add-marquee-phrase">+ إضافة عبارة</button>
        </div>

        <div id="marquee-editor-mount">${renderMarqueeBlockHtml(phrases)}</div>
      </section>

      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">الإعدادات العامة وبكسل الإعلانات</h3>
            <p class="card-subtitle">رقم الواتساب الرسمي وربط Meta Pixel وTikTok Pixel</p>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="set-whatsapp">رقم واتساب المتجر (بالكود الدولي)</label>
          <input id="set-whatsapp" class="form-input tabular ltr-inline" style="width:100%;text-align:right;" type="tel" value="${escapeHtml(settings.whatsapp_number)}" />
        </div>

        <div class="form-group">
          <label class="form-label" for="set-hero-subtitle">النص الفرعي للواجهة الرئيسية</label>
          <textarea id="set-hero-subtitle" class="form-textarea">${escapeHtml(settings.hero_subtitle)}</textarea>
        </div>

        <div class="card card-pad" style="box-shadow:none;background:var(--vanilla-main);margin-bottom:16px;">
          <div style="font-weight:700;font-size:14.5px;margin-bottom:4px;">ربط بكسل الإعلانات (Meta & TikTok Pixel)</div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-muted);line-height:1.55;">
            أدخل معرّف البكسل وسيرسل المتجر تلقائياً أحداث <span class="ltr-inline" style="font-weight:600;">PageView · ViewContent · AddToCart · InitiateCheckout · Purchase</span> لتحسين حملاتك الإعلانية.
          </p>

          <div class="form-grid-2">
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="set-meta-pixel">Meta Pixel ID (فيسبوك / إنستجرام)</label>
              <input id="set-meta-pixel" class="form-input tabular ltr-inline" style="width:100%;text-align:right;" type="text" placeholder="مثال: 1094827364519283" value="${escapeHtml(settings.meta_pixel_id || '')}" />
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="set-tiktok-pixel">TikTok Pixel ID (تيك توك)</label>
              <input id="set-tiktok-pixel" class="form-input tabular ltr-inline" style="width:100%;text-align:right;" type="text" placeholder="مثال: C9K2M8L4P1Q7R5T3" value="${escapeHtml(settings.tiktok_pixel_id || '')}" />
            </div>
          </div>
        </div>

        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary" id="btn-save-settings-bottom">حفظ جميع الإعدادات</button>
        </div>
      </section>
    </div>
  `;

  // Live SEO preview & character counters
  const seoTitleInp = container.querySelector('#set-seo-title');
  const seoDescInp = container.querySelector('#set-seo-desc');
  const seoOgInp = container.querySelector('#set-seo-og-image');
  const seoOgFile = container.querySelector('#set-seo-og-file');

  const syncSeoPreview = () => {
    const tVal = seoTitleInp?.value.trim() || 'أفانين – لوحات بدوية مودرن على كانفاس أصلي';
    const dVal = seoDescInp?.value.trim() || '';
    const imgVal = seoOgInp?.value.trim() || DEFAULT_OG_IMAGE;

    const ogT = container.querySelector('#seo-og-preview-title');
    const ogD = container.querySelector('#seo-og-preview-desc');
    const gT = container.querySelector('#seo-google-preview-title');
    const gD = container.querySelector('#seo-google-preview-desc');
    const ogWrap = container.querySelector('#seo-og-preview-img');
    if (ogT) ogT.textContent = tVal;
    if (ogD) ogD.textContent = dVal;
    if (gT) gT.textContent = tVal;
    if (gD) gD.textContent = dVal;
    if (ogWrap) ogWrap.innerHTML = renderResilientImg(imgVal, 'معاينة صورة مشاركة الرابط');

    const tCounter = container.querySelector('#seo-title-counter');
    if (tCounter) {
      const len = tVal.length;
      tCounter.className = `seo-counter tabular ${len >= 30 && len <= 65 ? 'ok' : 'warn'}`;
      tCounter.textContent = `طول العنوان: ${len} حرف (المثالي لمحركات البحث بين 30 و 65 حرفاً)`;
    }
    const dCounter = container.querySelector('#seo-desc-counter');
    if (dCounter) {
      const len = dVal.length;
      dCounter.className = `seo-counter tabular ${len >= 90 && len <= 165 ? 'ok' : 'warn'}`;
      dCounter.textContent = `طول الوصف: ${len} حرف (المثالي لمحركات البحث بين 90 و 165 حرفاً)`;
    }
  };
  syncSeoPreview();
  seoTitleInp?.addEventListener('input', syncSeoPreview);
  seoDescInp?.addEventListener('input', syncSeoPreview);
  seoOgInp?.addEventListener('input', syncSeoPreview);

  seoOgFile?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    showToast('جاري رفع صورة المشاركة...', 'info');
    try {
      const url = await StoreService.uploadStoreMedia(file, 'seo');
      if (url && seoOgInp) {
        seoOgInp.value = url;
        syncSeoPreview();
        showToast('تم رفع صورة المشاركة — اضغط «حفظ جميع الإعدادات» لتثبيتها');
      }
    } catch (err) {
      showToast(err.message || 'تعذر رفع صورة المشاركة', 'error');
    }
  });

  container.querySelector('#btn-copy-seo-tags')?.addEventListener('click', () => {
    const snippet = buildSeoHeadSnippet(collectSettingsFormValues());
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(snippet)
        .then(() => showToast('تم نسخ وسوم <head> — الصقها في index.html للمتجر لتحديث صورة واتساب فورياً'))
        .catch(() => showToast('تعذر النسخ التلقائي', 'error'));
    }
  });

  const depToggle = container.querySelector('#set-deposit-enabled');
  depToggle?.addEventListener('change', () => {
    const lbl = depToggle.parentElement?.querySelector('.switch-label');
    if (lbl) lbl.textContent = depToggle.checked ? 'مفعّل في المتجر' : 'موقوف';
  });

  // Self-contained marquee editor (never wipes other unsaved inputs in the form!)
  const marqueeMount = container.querySelector('#marquee-editor-mount');
  const bindMarqueeEditor = () => {
    if (!marqueeMount) return;
    marqueeMount.querySelectorAll('[data-marquee-input]').forEach(inp => {
      inp.addEventListener('input', () => {
        phrases[Number(inp.dataset.marqueeInput)] = inp.value;
      });
    });
    marqueeMount.querySelectorAll('[data-phrase-up]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.phraseUp);
        if (idx > 0) {
          [phrases[idx - 1], phrases[idx]] = [phrases[idx], phrases[idx - 1]];
          marqueeMount.innerHTML = renderMarqueeBlockHtml(phrases);
          bindMarqueeEditor();
        }
      });
    });
    marqueeMount.querySelectorAll('[data-phrase-down]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.phraseDown);
        if (idx < phrases.length - 1) {
          [phrases[idx + 1], phrases[idx]] = [phrases[idx], phrases[idx + 1]];
          marqueeMount.innerHTML = renderMarqueeBlockHtml(phrases);
          bindMarqueeEditor();
        }
      });
    });
    marqueeMount.querySelectorAll('[data-phrase-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.phraseDel);
        if (phrases.length <= 1) {
          showToast('يجب الإبقاء على عبارة واحدة على الأقل في الشريط المتحرك', 'error');
          return;
        }
        phrases.splice(idx, 1);
        marqueeMount.innerHTML = renderMarqueeBlockHtml(phrases);
        bindMarqueeEditor();
      });
    });
  };
  bindMarqueeEditor();

  container.querySelector('#btn-add-marquee-phrase')?.addEventListener('click', () => {
    phrases.push('شحن سريع لجميع محافظات مصر');
    if (marqueeMount) {
      marqueeMount.innerHTML = renderMarqueeBlockHtml(phrases);
      bindMarqueeEditor();
    }
  });

  container.querySelector('#btn-save-settings-top')?.addEventListener('click', saveStoreSettings);
  container.querySelector('#btn-save-settings-bottom')?.addEventListener('click', saveStoreSettings);
}

// =========================================================================
// 12. SECTION J: ADMIN ACCOUNT & SECURITY MANAGEMENT
// =========================================================================
async function saveAdminAccountForm() {
  const emailInp = document.getElementById('acc-email');
  const phoneInp = document.getElementById('acc-phone');
  const curPassInp = document.getElementById('acc-current-password');
  const newPassInp = document.getElementById('acc-new-password');
  const confirmPassInp = document.getElementById('acc-confirm-password');
  const errEl = document.getElementById('acc-form-error');
  const topBtn = document.getElementById('btn-save-account-top');
  const botBtn = document.getElementById('btn-save-account-bottom');
  if (!emailInp || !phoneInp || !curPassInp) return;

  const newPass = newPassInp ? newPassInp.value : '';
  const confirmPass = confirmPassInp ? confirmPassInp.value : '';
  if (newPass && newPass !== confirmPass) {
    if (errEl) errEl.textContent = 'كلمة المرور الجديدة وتأكيدها غير متطابقتين.';
    return;
  }

  [topBtn, botBtn].forEach(b => {
    if (b) {
      b.disabled = true;
      b.textContent = 'جاري الحفظ...';
    }
  });

  const res = await StoreService.auth.updateAccount({
    email: emailInp.value,
    phone: phoneInp.value,
    current_password: curPassInp.value,
    new_password: newPass
  });

  [topBtn, botBtn].forEach(b => {
    if (b) {
      b.disabled = false;
      b.textContent = 'حفظ بيانات الحساب';
    }
  });

  if (!res.ok) {
    if (errEl) errEl.textContent = res.error;
    return;
  }

  if (errEl) errEl.textContent = '';
  if (res.emailPendingConfirmation) {
    showToast(
      `تم حفظ الهاتف/كلمة المرور — وأرسلنا رابط تأكيد إلى ${res.pendingEmail} لتفعيل البريد الجديد`,
      'info'
    );
  } else {
    showToast('تم تحديث بيانات حساب المدير وكلمة المرور بنجاح');
  }
  renderAccountView(document.getElementById('main-content'));
}

async function renderAccountView(container) {
  const acc = StoreService.auth.getAccount();

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2 class="section-heading">حساب المدير والأمان</h2>
        <p class="section-sub">تعديل البريد الإلكتروني ورقم الهاتف وكلمة المرور الخاصة بتسجيل الدخول للوحة التحكم</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-save-account-top">حفظ التعديلات</button>
    </div>

    <div class="account-header-banner">
      <div style="display:flex;align-items:center;gap:14px;">
        <div class="account-avatar" aria-hidden="true">أ</div>
        <div>
          <div style="font-size:17px;font-weight:700;color:#FFFFFF;">${escapeHtml(acc.display_name || 'مدير متجر أفـــانـيـن')}</div>
          <div class="tabular" style="font-size:13px;color:var(--vanilla-soft);margin-top:2px;">${escapeHtml(acc.email)}${acc.phone ? ` · ${escapeHtml(acc.phone)}` : ''}</div>
        </div>
      </div>
      <span class="badge badge-vanilla">صلاحية مدير كامل</span>
    </div>

    <div class="charts-sub-grid">
      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">بيانات الدخول الأساسية</h3>
            <p class="card-subtitle">يمكنك تسجيل الدخول بالبريد الإلكتروني أو برقم الهاتف</p>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="acc-email">البريد الإلكتروني للمدير *</label>
          <input id="acc-email" class="form-input ltr-inline" style="width:100%;text-align:right;" type="email" value="${escapeHtml(acc.email)}" />
          <p class="form-hint">عند تغيير البريد الإلكتروني، يبقى الدخول بالبريد الحالي فعالاً حتى تضغط على رابط التأكيد المرسل للبريد الجديد.</p>
        </div>

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label" for="acc-phone">رقم الهاتف المسجل *</label>
          <input id="acc-phone" class="form-input tabular ltr-inline" style="width:100%;text-align:right;" type="tel" inputmode="tel" value="${escapeHtml(acc.phone)}" />
        </div>
      </section>

      <section class="card card-pad">
        <div class="card-header-row">
          <div>
            <h3 class="card-title">تغيير كلمة المرور</h3>
            <p class="card-subtitle">أدخل كلمة المرور الحالية لتأكيد أي تعديل على الحساب</p>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="acc-current-password">كلمة المرور الحالية * (مطلوبة لحفظ أي تعديل)</label>
          <div class="password-wrap">
            <input id="acc-current-password" class="form-input ltr-inline" style="width:100%;text-align:right;" type="password" autocomplete="current-password" placeholder="أدخل كلمة المرور الحالية" />
            <button type="button" class="password-toggle" data-toggle-pass-target="acc-current-password" aria-label="إظهار كلمة المرور الحالية">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="acc-new-password">كلمة المرور الجديدة (اتركها فارغة إذا لم ترد تغييرها)</label>
          <div class="password-wrap">
            <input id="acc-new-password" class="form-input ltr-inline" style="width:100%;text-align:right;" type="password" autocomplete="new-password" placeholder="8 أحرف ورموز على الأقل" />
            <button type="button" class="password-toggle" data-toggle-pass-target="acc-new-password" aria-label="إظهار كلمة المرور الجديدة">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="acc-confirm-password">تأكيد كلمة المرور الجديدة</label>
          <div class="password-wrap">
            <input id="acc-confirm-password" class="form-input ltr-inline" style="width:100%;text-align:right;" type="password" autocomplete="new-password" placeholder="أعد كتابة كلمة المرور الجديدة" />
            <button type="button" class="password-toggle" data-toggle-pass-target="acc-confirm-password" aria-label="إظهار تأكيد كلمة المرور">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>
          </div>
        </div>

        <div id="acc-form-error" class="form-error" role="alert"></div>

        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary" id="btn-save-account-bottom">حفظ بيانات الحساب</button>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-toggle-pass-target]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.togglePassTarget);
      if (!target) return;
      target.type = target.type === 'password' ? 'text' : 'password';
    });
  });

  container.querySelector('#btn-save-account-top')?.addEventListener('click', saveAdminAccountForm);
  container.querySelector('#btn-save-account-bottom')?.addEventListener('click', saveAdminAccountForm);
}

// =========================================================================
// 13. AUTH FLOW & INITIALIZATION
// =========================================================================
function showLoginScreen(reasonMsg = '') {
  destroyCharts();
  closeModal();
  closeConfirm();
  document.getElementById('app-shell')?.classList.add('hidden');
  document.getElementById('login-view')?.classList.remove('hidden');
  const errEl = document.getElementById('login-error');
  if (errEl) errEl.textContent = reasonMsg;
  const passInp = document.getElementById('login-password');
  if (passInp) passInp.value = '';
}

async function enterDashboard() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  showLoading(document.getElementById('main-content'));
  StoreService.startRealtime(handleRealtimeEvent);
  await navigateTo('analytics');
}

async function handleLogout() {
  await StoreService.auth.signOut();
  showLoginScreen('');
  showToast('تم تسجيل الخروج بنجاح', 'info');
}

async function initApp() {
  // Global XSS-safe fallback for any broken <img>
  document.addEventListener(
    'error',
    e => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.fallbackDone === '1') return;
      img.dataset.fallbackDone = '1';
      const fallbackText = img.getAttribute('data-resilient-alt') || img.alt || 'صورة';
      const div = document.createElement('div');
      div.className = 'img-fallback';
      const span = document.createElement('span');
      span.textContent = fallbackText;
      div.appendChild(span);
      img.replaceWith(div);
    },
    true
  );

  initPwaSupport();

  StoreService.initAuthListener(() => {
    const shellVisible = !document.getElementById('app-shell')?.classList.contains('hidden');
    if (shellVisible) {
      showLoginScreen('انتهت جلسة الدخول، يرجى تسجيل الدخول مرة أخرى.');
      showToast('انتهت جلسة الدخول', 'info');
    }
  });

  const loginForm = document.getElementById('login-form');
  const identifierInp = document.getElementById('login-identifier');
  const passInp = document.getElementById('login-password');
  const togglePassBtn = document.getElementById('toggle-password-btn');
  const loginErr = document.getElementById('login-error');
  const submitBtn = loginForm?.querySelector('button[type="submit"]');

  togglePassBtn?.addEventListener('click', () => {
    const isPass = passInp.type === 'password';
    passInp.type = isPass ? 'text' : 'password';
    togglePassBtn.setAttribute('aria-label', isPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
  });

  loginForm?.addEventListener('submit', async e => {
    e.preventDefault();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'جاري التحقق...';
    }
    loginErr.textContent = '';
    const res = await StoreService.auth.signIn(identifierInp.value, passInp.value);
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'تسجيل الدخول';
    }
    if (!res.ok) {
      loginErr.textContent = res.error;
      return;
    }
    await enterDashboard();
    showToast('أهلاً بك في لوحة تحكم أفـــانـيـن');
  });

  document.querySelectorAll('.side-btn[data-section], .bnav-btn[data-section]').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.section));
  });
  document.getElementById('bnav-more-btn')?.addEventListener('click', openMoreBottomSheet);
  document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);

  document.getElementById('notif-bell-btn')?.addEventListener('click', e => {
    e.stopPropagation();
    toggleNotifications();
  });
  document.getElementById('notif-close-btn')?.addEventListener('click', () => toggleNotifications(false));
  document.getElementById('notif-goto-orders')?.addEventListener('click', () => navigateTo('orders'));
  document.getElementById('notif-goto-custom')?.addEventListener('click', () => navigateTo('custom'));
  document.addEventListener('click', e => {
    const pop = document.getElementById('notif-popover');
    const bell = document.getElementById('notif-bell-btn');
    if (pop && !pop.classList.contains('hidden') && !pop.contains(e.target) && !bell.contains(e.target)) {
      toggleNotifications(false);
    }
  });

  document.getElementById('modal-close-btn')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', e => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  document.getElementById('confirm-cancel-btn')?.addEventListener('click', closeConfirm);
  document.getElementById('confirm-cancel-x')?.addEventListener('click', closeConfirm);
  document.getElementById('confirm-backdrop')?.addEventListener('click', e => {
    if (e.target.id === 'confirm-backdrop') closeConfirm();
  });
  document.getElementById('confirm-ok-btn')?.addEventListener('click', () => {
    const cb = AppState.confirmCallback;
    closeConfirm();
    if (typeof cb === 'function') cb();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!document.getElementById('confirm-backdrop').classList.contains('hidden')) closeConfirm();
      else if (!document.getElementById('modal-backdrop').classList.contains('hidden')) closeModal();
      else toggleNotifications(false);
    }
  });

  // Auto-restore active admin session on page reload
  const existingSession = await StoreService.auth.restoreSession();
  if (existingSession.ok) {
    await enterDashboard();
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', initApp);
}
