'use strict';

// =========================================================================
// 0. SUPABASE CLIENT CONFIGURATION & CONSTANTS
// =========================================================================
const supabaseClient = window.afaneenSupabase || null;
const DEFAULT_PRODUCT_IMAGES =
  (window.AFANEEN_CONFIG && window.AFANEEN_CONFIG.DEFAULT_PRODUCT_IMAGES) || {};
const DEFAULT_OG_IMAGE =
  (window.AFANEEN_CONFIG && window.AFANEEN_CONFIG.DEFAULT_OG_IMAGE) ||
  'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796396983/IMG-20261130-WA0006_uoh2o3.jpg';

function resolveProductImageUrl(productId, url) {
  const clean = String(url || '').trim();
  if (clean) return clean;
  return DEFAULT_PRODUCT_IMAGES[productId] || '';
}

const ORDER_STATUSES = [
  { key: 'new', label: 'جديد', badge: 'badge-blue' },
  { key: 'confirming', label: 'قيد التأكيد', badge: 'badge-amber' },
  { key: 'preparing', label: 'جاري التجهيز', badge: 'badge-amber' },
  { key: 'shipped', label: 'تم الشحن', badge: 'badge-purple' },
  { key: 'delivered', label: 'تم التسليم', badge: 'badge-emerald' },
  { key: 'cancelled', label: 'ملغي / مرتجع', badge: 'badge-crimson' }
];

const CUSTOM_STATUSES = [
  { key: 'new', label: 'طلب جديد', badge: 'badge-blue' },
  { key: 'designing', label: 'جاري التصميم والمعاينة', badge: 'badge-purple' },
  { key: 'quoted', label: 'تم إرسال السعر', badge: 'badge-amber' },
  { key: 'approved', label: 'موافقة العميل', badge: 'badge-emerald' },
  { key: 'converted', label: 'تم التحويل لأوردر', badge: 'badge-emerald' },
  { key: 'rejected', label: 'مرفوض', badge: 'badge-crimson' }
];

const DEPOSIT_METHOD_LABELS = {
  vodafone_cash: 'فودافون كاش / محفظة إلكترونية',
  instapay: 'إنستاباي (InstaPay)',
  wallet: 'محفظة إلكترونية',
  bank_transfer: 'تحويل بنكي'
};

function normalizePhoneDigits(raw) {
  const arabicZero = '٠'.charCodeAt(0);
  const easternZero = '۰'.charCodeAt(0);
  const ascii = String(raw ?? '')
    .replace(/[٠-٩]/g, ch => String(ch.charCodeAt(0) - arabicZero))
    .replace(/[۰-۹]/g, ch => String(ch.charCodeAt(0) - easternZero))
    .replace(/[\s\-()]/g, '');
  if (ascii.startsWith('+20')) return '0' + ascii.slice(3);
  if (ascii.startsWith('0020')) return '0' + ascii.slice(4);
  if (ascii.startsWith('20') && ascii.length === 12) return '0' + ascii.slice(2);
  return ascii;
}

// Compress uploaded admin images (products, covers, mockups) to stay fast & < 5MB
function compressAdminImage(file, maxSide = 1600) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      resolve(file);
      return;
    }
    if (file.size <= 1.2 * 1024 * 1024) {
      resolve(file);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة قبل الرفع'));
    reader.onload = ev => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح'));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w >= h) {
            h = Math.round((h * maxSide) / w);
            w = maxSide;
          } else {
            w = Math.round((w * maxSide) / h);
            h = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const tryExport = quality => {
          canvas.toBlob(
            blob => {
              if (!blob) {
                resolve(file);
                return;
              }
              if (blob.size > 4.8 * 1024 * 1024 && quality > 0.62) {
                tryExport(0.62);
                return;
              }
              if (blob.size > 5 * 1024 * 1024) {
                reject(new Error('حجم الصورة بعد الضغط يتجاوز 5 ميجابايت'));
                return;
              }
              resolve(blob);
            },
            'image/jpeg',
            quality
          );
        };
        tryExport(0.86);
      };
      img.src = String(ev.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

// In-memory live cache synced with Supabase + Realtime
const DataCache = {
  orders: null,
  customRequests: null,
  products: null,
  categories: null,
  reels: null,
  governorates: null,
  settings: null,
  adminProfile: null,
  signedProofUrls: new Map(),
  clearAll() {
    this.orders = null;
    this.customRequests = null;
    this.products = null;
    this.categories = null;
    this.reels = null;
    this.governorates = null;
    this.settings = null;
    this.signedProofUrls.clear();
  }
};

function mapCustomRow(row) {
  if (!row) return null;
  return {
    ...row,
    wall_photo_url: row.wall_image_url || row.wall_photo_url || ''
  };
}

function defaultStoreSettings() {
  return {
    id: 'settings_main',
    whatsapp_number: '201142463513',
    hero_subtitle: 'لوحات تحمل بين تفاصيلها سحر التراث العربي وجمال الأصالة',
    marquee_phrases: [
      'معاينة كاملة للوحة قبل الدفع',
      'دفع عند الاستلام (كاش)',
      'تغليف محمي ضد الكسر',
      'تنفيذ مقاسات خاصة حسب طلبك'
    ],
    meta_pixel_id: '',
    tiktok_pixel_id: '',
    deposit_enabled: true,
    deposit_percent: 50,
    deposit_wallet_number: '01142463513',
    deposit_instapay_handle: '',
    deposit_instructions:
      'حوّل 50% عربون لتأكيد الطلب عبر فودافون كاش أو إنستاباي وارفع إسكرين شوت التحويل، والباقي يُدفع عند الاستلام بعد المعاينة.',
    seo_title: 'أفانين – لوحات بدوية مودرن على كانفاس أصلي',
    seo_description:
      'من روح الصحراء إلى جدرانك. لوحات كانفاس أصلية مستوحاة من تراث مطروح ونقوش السدو، معاينة قبل الاستلام وتوصيل لكل محافظات مصر.',
    seo_keywords:
      'أفانين, لوحات كانفاس, لوحات بدوية, نقوش السدو, تابلوهات مودرن, ديكور مصري, مطروح',
    og_image_url: DEFAULT_OG_IMAGE
  };
}

// =========================================================================
// 1. SUPABASE LIVE DATA SERVICE LAYER (AUTH, CRUD, STORAGE, RPC, REALTIME)
// =========================================================================
const StoreService = {
  realtimeChannel: null,
  authSubscription: null,
  lastLocalMutationAt: { orders: 0, custom_requests: 0 },
  realtimeDebounceTimer: null,

  markLocalMutation(table) {
    this.lastLocalMutationAt[table] = Date.now();
  },

  isRecentLocalMutation(table, windowMs = 2500) {
    return Date.now() - (this.lastLocalMutationAt[table] || 0) < windowMs;
  },

  initAuthListener(onForcedSignOut) {
    if (!supabaseClient || this.authSubscription) return;
    const { data } = supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || (!session && this.auth.session)) {
        this.stopRealtime();
        this.auth.session = null;
        DataCache.adminProfile = null;
        DataCache.clearAll();
        if (typeof onForcedSignOut === 'function') {
          onForcedSignOut();
        }
      }
    });
    this.authSubscription = data?.subscription || null;
  },

  startRealtime(onLiveChange) {
    if (!supabaseClient) return;
    this.stopRealtime();

    const dispatchRefresh = (table, payload) => {
      if (table === 'orders') DataCache.orders = null;
      if (table === 'custom_requests') DataCache.customRequests = null;

      // Skip redundant UI re-render when the echo comes from admin's own UPDATE
      if (payload.eventType === 'UPDATE' && this.isRecentLocalMutation(table)) {
        return;
      }

      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = setTimeout(() => {
        if (typeof onLiveChange === 'function') {
          onLiveChange(table, payload);
        }
      }, 280);
    };

    this.realtimeChannel = supabaseClient
      .channel('afaneen-admin-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        payload => dispatchRefresh('orders', payload)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'custom_requests' },
        payload => dispatchRefresh('custom_requests', payload)
      )
      .subscribe();
  },

  stopRealtime() {
    clearTimeout(this.realtimeDebounceTimer);
    if (this.realtimeChannel && supabaseClient) {
      supabaseClient.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  },

  async uploadStoreMedia(file, folder = 'uploads') {
    if (!supabaseClient) throw new Error('تعذر الاتصال بالخادم');
    if (!file) throw new Error('لم يتم اختيار ملف');

    const isVideo = file.type && file.type.startsWith('video/');
    const maxBytes = isVideo ? 25 * 1024 * 1024 : 5 * 1024 * 1024;

    let uploadBody = file;
    let contentType = file.type || (isVideo ? 'video/mp4' : 'image/jpeg');
    let ext = (file.name.split('.').pop() || (isVideo ? 'mp4' : 'jpg'))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

    if (!isVideo && file.type && file.type.startsWith('image/')) {
      uploadBody = await compressAdminImage(file, 1600);
      if (uploadBody !== file) {
        contentType = 'image/jpeg';
        ext = 'jpg';
      }
    }

    if (uploadBody.size > maxBytes) {
      throw new Error(
        isVideo
          ? 'حجم الفيديو يتجاوز الحد الأقصى المسموح به (25 ميجابايت)'
          : 'حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت)'
      );
    }

    const safeExt = ext || (isVideo ? 'mp4' : 'jpg');
    const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;
    const { error: uploadErr } = await supabaseClient.storage
      .from('store-media')
      .upload(path, uploadBody, { contentType, upsert: false });

    if (uploadErr) {
      throw new Error(uploadErr.message || 'تعذر رفع الملف إلى التخزين');
    }
    const { data } = supabaseClient.storage.from('store-media').getPublicUrl(path);
    return data ? data.publicUrl : '';
  },

  async getDepositProofUrl(proofPath) {
    const clean = String(proofPath || '').trim();
    if (!clean || !supabaseClient) return '';
    if (/^https?:\/\//i.test(clean)) return clean;

    const cached = DataCache.signedProofUrls.get(clean);
    if (cached && cached.expiresAt > Date.now() + 60000) {
      return cached.url;
    }

    const { data, error } = await supabaseClient.storage
      .from('deposit-proofs')
      .createSignedUrl(clean, 3600);

    if (error || !data?.signedUrl) {
      return '';
    }
    DataCache.signedProofUrls.set(clean, {
      url: data.signedUrl,
      expiresAt: Date.now() + 3500 * 1000
    });
    return data.signedUrl;
  },

  auth: {
    session: null,
    getAccount() {
      return (
        DataCache.adminProfile || {
          email: this.session?.email || '',
          phone: this.session?.phone || '',
          display_name: 'مدير متجر أفانين'
        }
      );
    },
    async restoreSession() {
      if (!supabaseClient) return { ok: false };
      const {
        data: { session }
      } = await supabaseClient.auth.getSession();
      if (!session || !session.user) return { ok: false };

      let { data: profile, error } = await supabaseClient
        .from('admin_profiles')
        .select('user_id, email, phone, display_name, updated_at')
        .eq('user_id', session.user.id)
        .maybeSingle();

      if (error || !profile) {
        await supabaseClient.auth.signOut();
        return { ok: false };
      }

      // Sync profile email once Supabase Auth finishes confirming an email change
      const confirmedEmail = String(session.user.email || '').trim().toLowerCase();
      if (confirmedEmail && confirmedEmail !== String(profile.email || '').trim().toLowerCase()) {
        const { data: synced } = await supabaseClient
          .from('admin_profiles')
          .update({ email: confirmedEmail })
          .eq('user_id', session.user.id)
          .select('user_id, email, phone, display_name, updated_at')
          .maybeSingle();
        if (synced) profile = synced;
      }

      this.session = {
        user_id: session.user.id,
        email: profile.email || confirmedEmail,
        phone: profile.phone,
        role: 'admin'
      };
      DataCache.adminProfile = profile;
      return { ok: true, user: this.session };
    },
    async signIn(identifier, password) {
      if (!supabaseClient) {
        return { ok: false, error: 'تعذر تحميل مكتبة الاتصال بقاعدة البيانات.' };
      }
      const rawId = String(identifier || '').trim();
      const rawPassword = String(password || '');

      if (!rawId || !rawPassword) {
        return { ok: false, error: 'يرجى إدخال البريد الإلكتروني أو رقم الهاتف مع كلمة المرور.' };
      }

      let resolvedEmail = rawId;
      if (!rawId.includes('@')) {
        const cleanPhone = normalizePhoneDigits(rawId);
        if (!/^01[0125][0-9]{8}$/.test(cleanPhone)) {
          return { ok: false, error: 'صيغة البريد الإلكتروني أو رقم الهاتف غير صحيحة.' };
        }
        const { data: emailFromRpc, error: rpcErr } = await supabaseClient.rpc(
          'resolve_admin_login_email',
          { p_identifier: cleanPhone }
        );
        if (rpcErr || !emailFromRpc) {
          return {
            ok: false,
            error: 'بيانات الدخول غير صحيحة. تأكد من رقم الهاتف وكلمة المرور.'
          };
        }
        resolvedEmail = emailFromRpc;
      } else {
        resolvedEmail = rawId.toLowerCase();
      }

      const { data: authData, error: authErr } = await supabaseClient.auth.signInWithPassword({
        email: resolvedEmail,
        password: rawPassword
      });

      if (authErr || !authData?.user) {
        return {
          ok: false,
          error: 'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني أو رقم الهاتف وكلمة المرور.'
        };
      }

      let { data: profile, error: profErr } = await supabaseClient
        .from('admin_profiles')
        .select('user_id, email, phone, display_name, updated_at')
        .eq('user_id', authData.user.id)
        .maybeSingle();

      if (profErr || !profile) {
        await supabaseClient.auth.signOut();
        return { ok: false, error: 'هذا الحساب لا يملك صلاحية الدخول للوحة تحكم الإدارة.' };
      }

      const confirmedEmail = String(authData.user.email || '').trim().toLowerCase();
      if (confirmedEmail && confirmedEmail !== String(profile.email || '').trim().toLowerCase()) {
        const { data: synced } = await supabaseClient
          .from('admin_profiles')
          .update({ email: confirmedEmail })
          .eq('user_id', authData.user.id)
          .select('user_id, email, phone, display_name, updated_at')
          .maybeSingle();
        if (synced) profile = synced;
      }

      this.session = {
        user_id: authData.user.id,
        email: profile.email || confirmedEmail,
        phone: profile.phone,
        role: 'admin'
      };
      DataCache.adminProfile = profile;
      DataCache.clearAll();
      return { ok: true, user: this.session };
    },
    async updateAccount({ email, phone, current_password, new_password }) {
      if (!supabaseClient || !DataCache.adminProfile) {
        return { ok: false, error: 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.' };
      }

      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPhone = normalizePhoneDigits(phone);

      if (!current_password) {
        return { ok: false, error: 'يرجى إدخال كلمة المرور الحالية لتأكيد التعديل.' };
      }
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { ok: false, error: 'يرجى إدخال بريد إلكتروني صحيح.' };
      }
      if (!/^01[0125][0-9]{8}$/.test(cleanPhone)) {
        return { ok: false, error: 'يرجى إدخال رقم هاتف مصري صحيح مكوّن من 11 رقم.' };
      }
      if (new_password && new_password.length < 8) {
        return { ok: false, error: 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف أو رموز.' };
      }

      // Always verify against the live confirmed Auth email
      const {
        data: { user: activeAuthUser }
      } = await supabaseClient.auth.getUser();
      const currentAuthEmail = String(
        activeAuthUser?.email || DataCache.adminProfile.email || ''
      )
        .trim()
        .toLowerCase();

      const { error: verifyErr } = await supabaseClient.auth.signInWithPassword({
        email: currentAuthEmail,
        password: current_password
      });
      if (verifyErr) {
        return { ok: false, error: 'كلمة المرور الحالية غير صحيحة.' };
      }

      const wantsEmailChange = cleanEmail !== currentAuthEmail;
      const authPatch = {};
      if (wantsEmailChange) authPatch.email = cleanEmail;
      if (new_password) authPatch.password = new_password;

      let emailPendingConfirmation = false;
      let effectiveConfirmedEmail = currentAuthEmail;

      if (Object.keys(authPatch).length > 0) {
        const { data: updAuthData, error: updAuthErr } =
          await supabaseClient.auth.updateUser(authPatch);
        if (updAuthErr) {
          return { ok: false, error: updAuthErr.message || 'تعذر تحديث بيانات المصادقة.' };
        }
        const returnedEmail = String(updAuthData?.user?.email || '')
          .trim()
          .toLowerCase();
        if (wantsEmailChange) {
          if (returnedEmail === cleanEmail) {
            effectiveConfirmedEmail = cleanEmail;
          } else {
            // Keep profile synced to confirmed Auth email until user clicks confirmation link
            emailPendingConfirmation = true;
            effectiveConfirmedEmail = returnedEmail || currentAuthEmail;
          }
        }
      }

      const { data: updatedProfile, error: profUpdErr } = await supabaseClient
        .from('admin_profiles')
        .update({ email: effectiveConfirmedEmail, phone: cleanPhone })
        .eq('user_id', DataCache.adminProfile.user_id)
        .select('user_id, email, phone, display_name, updated_at')
        .single();

      if (profUpdErr) {
        return { ok: false, error: profUpdErr.message || 'تعذر تحديث ملف المدير.' };
      }

      DataCache.adminProfile = updatedProfile;
      if (this.session) {
        this.session.email = updatedProfile.email;
        this.session.phone = updatedProfile.phone;
      }
      return {
        ok: true,
        account: updatedProfile,
        emailPendingConfirmation,
        pendingEmail: wantsEmailChange ? cleanEmail : ''
      };
    },
    async signOut() {
      StoreService.stopRealtime();
      if (supabaseClient) {
        await supabaseClient.auth.signOut();
      }
      this.session = null;
      DataCache.adminProfile = null;
      DataCache.clearAll();
      return { ok: true };
    }
  },

  orders: {
    async getAll(force = false) {
      if (!force && DataCache.orders) return DataCache.orders;
      const { data, error } = await supabaseClient
        .from('orders')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        showToast('تعذر تحميل الأوردرات من قاعدة البيانات', 'error');
        return DataCache.orders || [];
      }
      DataCache.orders = data || [];
      return DataCache.orders;
    },
    async getById(id) {
      if (DataCache.orders) {
        const cached = DataCache.orders.find(o => o.id === id);
        if (cached) return cached;
      }
      const { data } = await supabaseClient
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      return data || null;
    },
    async update(id, patch) {
      const dbPatch = {};
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.admin_notes !== undefined) dbPatch.admin_notes = patch.admin_notes;
      if (patch.deposit_verified !== undefined) {
        dbPatch.deposit_verified = Boolean(patch.deposit_verified);
      }

      StoreService.markLocalMutation('orders');
      const { data, error } = await supabaseClient
        .from('orders')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        showToast('تعذر حفظ تحديثات الأوردر: ' + error.message, 'error');
        return null;
      }
      if (DataCache.orders) {
        const idx = DataCache.orders.findIndex(o => o.id === id);
        if (idx >= 0) DataCache.orders[idx] = data;
      }
      return data;
    },
    async updateStatus(id, status) {
      return await this.update(id, { status });
    },
    async updateNotes(id, admin_notes) {
      return await this.update(id, { admin_notes });
    },
    async setDepositVerified(id, verified) {
      return await this.update(id, { deposit_verified: Boolean(verified) });
    }
  },

  customRequests: {
    async getAll(force = false) {
      if (!force && DataCache.customRequests) return DataCache.customRequests;
      const { data, error } = await supabaseClient
        .from('custom_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        showToast('تعذر تحميل طلبات المقاس الخاص', 'error');
        return DataCache.customRequests || [];
      }
      DataCache.customRequests = (data || []).map(mapCustomRow);
      return DataCache.customRequests;
    },
    async getById(id) {
      if (DataCache.customRequests) {
        const cached = DataCache.customRequests.find(r => r.id === id);
        if (cached) return cached;
      }
      const { data } = await supabaseClient
        .from('custom_requests')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      return mapCustomRow(data);
    },
    async update(id, patch) {
      const dbPatch = {};
      if (patch.quoted_price !== undefined) dbPatch.quoted_price = patch.quoted_price;
      if (patch.estimated_cost !== undefined) dbPatch.estimated_cost = patch.estimated_cost;
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.mockup_url !== undefined) dbPatch.mockup_url = patch.mockup_url;
      if (patch.admin_notes !== undefined) dbPatch.admin_notes = patch.admin_notes;

      StoreService.markLocalMutation('custom_requests');
      const { data, error } = await supabaseClient
        .from('custom_requests')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        showToast('تعذر تحديث طلب المقاس الخاص: ' + error.message, 'error');
        return null;
      }
      const mapped = mapCustomRow(data);
      if (DataCache.customRequests) {
        const idx = DataCache.customRequests.findIndex(r => r.id === id);
        if (idx >= 0) DataCache.customRequests[idx] = mapped;
      }
      return mapped;
    },
    async convertToOrder(id, { customer_name, governorate_id, address, agreed_price, cost_price }) {
      StoreService.markLocalMutation('orders');
      StoreService.markLocalMutation('custom_requests');
      const { data, error } = await supabaseClient.rpc('convert_custom_request_to_order', {
        p_request_id: id,
        p_customer_name: customer_name.trim(),
        p_governorate_id: governorate_id,
        p_address: address.trim(),
        p_agreed_price: Number(agreed_price),
        p_estimated_cost: cost_price !== undefined && cost_price !== '' ? Number(cost_price) : 0
      });
      if (error || !data) {
        showToast((error && error.message) || 'تعذر تحويل الطلب إلى أوردر', 'error');
        return null;
      }
      DataCache.orders = null;
      DataCache.customRequests = null;
      return { order: data.order, request_code: data.request_code };
    }
  },

  products: {
    async getAll(force = false) {
      if (!force && DataCache.products) return DataCache.products;
      const [prodRes, costRes] = await Promise.all([
        supabaseClient
          .from('products')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true }),
        supabaseClient.from('product_costs').select('product_id, size_costs')
      ]);
      if (prodRes.error) {
        showToast('تعذر تحميل اللوحات من قاعدة البيانات', 'error');
        return DataCache.products || [];
      }
      const costMap = new Map();
      (costRes.data || []).forEach(c => {
        costMap.set(c.product_id, c.size_costs || {});
      });

      DataCache.products = (prodRes.data || []).map(p => {
        const sizeCosts = costMap.get(p.id) || {};
        const mergedSizes = (Array.isArray(p.sizes) ? p.sizes : []).map(sz => {
          const label = String(sz.label || '').trim();
          const price = Number(sz.price) || 0;
          const rawCost = sizeCosts[label];
          const cost_price =
            rawCost !== undefined && rawCost !== null && rawCost !== ''
              ? Number(rawCost)
              : Math.round(price * 0.45);
          return { label, price, cost_price };
        });
        return {
          ...p,
          image_url: resolveProductImageUrl(p.id, p.image_url),
          sizes: mergedSizes
        };
      });
      return DataCache.products;
    },
    async getById(id) {
      const all = await this.getAll();
      return all.find(p => p.id === id) || null;
    },
    async save(payload) {
      const prodId = payload.id || `prod_${Date.now()}`;
      const publicSizes = (payload.sizes || []).map(s => ({
        label: String(s.label || '').trim(),
        price: Number(s.price) || 0
      }));
      const sizeCostsObj = {};
      (payload.sizes || []).forEach(s => {
        const lbl = String(s.label || '').trim();
        if (lbl) sizeCostsObj[lbl] = Math.max(0, Number(s.cost_price) || 0);
      });

      const isExclusive = Boolean(payload.is_exclusive_set);
      if (isExclusive) {
        // Keep a single exclusive 3-piece set active
        await supabaseClient
          .from('products')
          .update({ is_exclusive_set: false })
          .neq('id', prodId)
          .eq('is_exclusive_set', true);
      }

      const productRow = {
        id: prodId,
        title: payload.title,
        subtitle: payload.subtitle || '',
        category_id: payload.category_id || null,
        is_exclusive_set: isExclusive,
        badge_text: payload.badge_text || '',
        image_url: payload.image_url || '',
        sizes: publicSizes,
        sort_order: Number.isFinite(Number(payload.sort_order)) ? Number(payload.sort_order) : 0,
        is_available: payload.is_available !== false
      };

      const { error: prodErr } = await supabaseClient
        .from('products')
        .upsert(productRow, { onConflict: 'id' });
      if (prodErr) {
        showToast('تعذر حفظ اللوحة: ' + prodErr.message, 'error');
        return null;
      }

      const { error: costErr } = await supabaseClient
        .from('product_costs')
        .upsert({ product_id: prodId, size_costs: sizeCostsObj }, { onConflict: 'product_id' });
      if (costErr) {
        showToast('تم حفظ اللوحة ولكن تعذر حفظ سعر التكلفة: ' + costErr.message, 'error');
      }

      DataCache.products = null;
      return await this.getById(prodId);
    },
    async toggleAvailability(id) {
      const existing = await this.getById(id);
      if (!existing) return null;
      const nextVal = !existing.is_available;
      const { error } = await supabaseClient
        .from('products')
        .update({ is_available: nextVal })
        .eq('id', id);
      if (error) {
        showToast('تعذر تحديث حالة الإتاحة: ' + error.message, 'error');
        return null;
      }
      existing.is_available = nextVal;
      return existing;
    },
    async delete(id) {
      await supabaseClient.from('reels').update({ product_id: null }).eq('product_id', id);
      await supabaseClient.from('product_costs').delete().eq('product_id', id);
      const { error } = await supabaseClient.from('products').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف اللوحة: ' + error.message, 'error');
        return false;
      }
      DataCache.products = null;
      DataCache.reels = null;
      return true;
    }
  },

  categories: {
    async getAll(force = false) {
      if (!force && DataCache.categories) return DataCache.categories;
      const { data, error } = await supabaseClient
        .from('categories')
        .select('*')
        .order('sort_order', { ascending: true });
      if (error) {
        showToast('تعذر تحميل الأقسام', 'error');
        return DataCache.categories || [];
      }
      DataCache.categories = data || [];
      return DataCache.categories;
    },
    async getById(id) {
      const all = await this.getAll();
      return all.find(c => c.id === id) || null;
    },
    async save(payload) {
      const id = payload.id || `cat_${Date.now()}`;
      const slug = payload.slug || `cat-${Date.now()}`;
      const row = {
        id,
        name: payload.name,
        slug,
        sort_order: Number(payload.sort_order) || 1,
        is_active: payload.is_active !== false
      };
      const { data, error } = await supabaseClient
        .from('categories')
        .upsert(row, { onConflict: 'id' })
        .select('*')
        .single();
      if (error) {
        showToast('تعذر حفظ القسم: ' + error.message, 'error');
        return null;
      }
      DataCache.categories = null;
      return data;
    },
    async toggleActive(id) {
      const existing = await this.getById(id);
      if (!existing) return null;
      const nextVal = !existing.is_active;
      const { error } = await supabaseClient
        .from('categories')
        .update({ is_active: nextVal })
        .eq('id', id);
      if (error) {
        showToast('تعذر تحديث حالة القسم: ' + error.message, 'error');
        return null;
      }
      existing.is_active = nextVal;
      return existing;
    },
    async delete(id) {
      await supabaseClient.from('products').update({ category_id: null }).eq('category_id', id);
      const { error } = await supabaseClient.from('categories').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف القسم: ' + error.message, 'error');
        return false;
      }
      DataCache.categories = null;
      DataCache.products = null;
      return true;
    }
  },

  reels: {
    async getAll(force = false) {
      if (!force && DataCache.reels) return DataCache.reels;
      const { data, error } = await supabaseClient
        .from('reels')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        showToast('تعذر تحميل فيديوهات العملاء', 'error');
        return DataCache.reels || [];
      }
      DataCache.reels = (data || []).map(r => ({
        ...r,
        cover_url: String(r.cover_url || '').trim() || DEFAULT_PRODUCT_IMAGES[r.product_id] || ''
      }));
      return DataCache.reels;
    },
    async save(payload) {
      const id = payload.id || `reel_${Date.now()}`;
      const row = {
        id,
        customer_name: payload.customer_name,
        governorate: payload.governorate || '',
        neighborhood: payload.neighborhood || '',
        quote: payload.quote || '',
        product_id: payload.product_id || null,
        duration: payload.duration || '0:25',
        video_url: payload.video_url || '',
        cover_url: payload.cover_url || '',
        is_visible: payload.is_visible !== false
      };
      const { data, error } = await supabaseClient
        .from('reels')
        .upsert(row, { onConflict: 'id' })
        .select('*')
        .single();
      if (error) {
        showToast('تعذر حفظ الفيديو: ' + error.message, 'error');
        return null;
      }
      DataCache.reels = null;
      return data;
    },
    async toggleVisibility(id) {
      const all = await this.getAll();
      const existing = all.find(r => r.id === id);
      if (!existing) return null;
      const nextVal = !existing.is_visible;
      const { error } = await supabaseClient
        .from('reels')
        .update({ is_visible: nextVal })
        .eq('id', id);
      if (error) {
        showToast('تعذر تحديث حالة الفيديو: ' + error.message, 'error');
        return null;
      }
      existing.is_visible = nextVal;
      return existing;
    },
    async delete(id) {
      const { error } = await supabaseClient.from('reels').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف الفيديو: ' + error.message, 'error');
        return false;
      }
      DataCache.reels = null;
      return true;
    }
  },

  governorates: {
    async getAll(force = false) {
      if (!force && DataCache.governorates) return DataCache.governorates;
      const { data, error } = await supabaseClient
        .from('governorates')
        .select('*')
        .order('sort_order', { ascending: true });
      if (error) {
        showToast('تعذر تحميل أسعار الشحن', 'error');
        return DataCache.governorates || [];
      }
      DataCache.governorates = (data || []).map(g => ({
        ...g,
        shipping_fee: Number(g.shipping_fee) || 0
      }));
      return DataCache.governorates;
    },
    async getById(id) {
      const all = await this.getAll();
      return all.find(g => g.id === id) || null;
    },
    async bulkSave(updatedList) {
      const rows = updatedList.map((g, idx) => ({
        id: g.id,
        name: g.name,
        shipping_fee: Math.max(0, Number(g.shipping_fee) || 0),
        delivery_days: String(g.delivery_days || '').trim() || '3–5 أيام عمل',
        sort_order: Number(g.sort_order) || idx + 1,
        is_active: Boolean(g.is_active)
      }));
      const { error } = await supabaseClient
        .from('governorates')
        .upsert(rows, { onConflict: 'id' });
      if (error) {
        showToast('تعذر حفظ أسعار الشحن: ' + error.message, 'error');
        return null;
      }
      DataCache.governorates = null;
      return await this.getAll(true);
    }
  },

  settings: {
    async get(force = false) {
      if (!force && DataCache.settings) return DataCache.settings;
      const fallback = defaultStoreSettings();
      const { data, error } = await supabaseClient
        .from('store_settings')
        .select('*')
        .eq('id', 'settings_main')
        .maybeSingle();
      if (error || !data) {
        return DataCache.settings || fallback;
      }
      DataCache.settings = { ...fallback, ...data };
      return DataCache.settings;
    },
    async save(patch) {
      const current = await this.get();
      const merged = {
        id: 'settings_main',
        whatsapp_number: patch.whatsapp_number ?? current.whatsapp_number,
        hero_subtitle: patch.hero_subtitle ?? current.hero_subtitle,
        marquee_phrases: patch.marquee_phrases ?? current.marquee_phrases,
        meta_pixel_id: patch.meta_pixel_id ?? current.meta_pixel_id ?? '',
        tiktok_pixel_id: patch.tiktok_pixel_id ?? current.tiktok_pixel_id ?? '',
        deposit_enabled:
          patch.deposit_enabled !== undefined
            ? Boolean(patch.deposit_enabled)
            : Boolean(current.deposit_enabled),
        deposit_percent: Math.max(
          1,
          Math.min(100, Number(patch.deposit_percent ?? current.deposit_percent) || 50)
        ),
        deposit_wallet_number:
          patch.deposit_wallet_number ?? current.deposit_wallet_number ?? '',
        deposit_instapay_handle:
          patch.deposit_instapay_handle ?? current.deposit_instapay_handle ?? '',
        deposit_instructions:
          patch.deposit_instructions ?? current.deposit_instructions ?? '',
        seo_title: patch.seo_title ?? current.seo_title ?? '',
        seo_description: patch.seo_description ?? current.seo_description ?? '',
        seo_keywords: patch.seo_keywords ?? current.seo_keywords ?? '',
        og_image_url: patch.og_image_url ?? current.og_image_url ?? DEFAULT_OG_IMAGE
      };
      const { data, error } = await supabaseClient
        .from('store_settings')
        .upsert(merged, { onConflict: 'id' })
        .select('*')
        .single();
      if (error) {
        showToast('تعذر حفظ الإعدادات: ' + error.message, 'error');
        return null;
      }
      DataCache.settings = { ...defaultStoreSettings(), ...data };
      return DataCache.settings;
    }
  }
};
