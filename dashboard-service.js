'use strict';

// =========================================================================
// 0. SUPABASE CLIENT CONFIGURATION & CONSTANTS
// =========================================================================
const supabaseClient = window.afaneenSupabase || null;
const DEFAULT_PRODUCT_IMAGES =
  (window.AFANEEN_CONFIG && window.AFANEEN_CONFIG.DEFAULT_PRODUCT_IMAGES) || {};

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
  clearAll() {
    this.orders = null;
    this.customRequests = null;
    this.products = null;
    this.categories = null;
    this.reels = null;
    this.governorates = null;
    this.settings = null;
  }
};

function mapCustomRow(row) {
  if (!row) return null;
  return {
    ...row,
    wall_photo_url: row.wall_image_url || row.wall_photo_url || ''
  };
}

// =========================================================================
// 1. SUPABASE LIVE DATA SERVICE LAYER (AUTH, CRUD, STORAGE, RPC, REALTIME)
// =========================================================================
const StoreService = {
  realtimeChannel: null,

  startRealtime() {
    if (!supabaseClient) return;
    this.stopRealtime();
    this.realtimeChannel = supabaseClient
      .channel('afaneen-admin-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders' },
        async (payload) => {
          DataCache.orders = null;
          await updateLiveBadges();
          if (payload.eventType === 'INSERT' && payload.new) {
            const o = payload.new;
            showToast(
              `وصل أوردر جديد ${o.order_code || ''} من ${o.customer_name || 'عميل'}`,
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
          if (AppState.section === 'analytics') {
            await renderCurrentSection(false);
          } else if (AppState.section === 'orders' && typeof refreshOrdersLiveInPlace === 'function') {
            await refreshOrdersLiveInPlace();
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'custom_requests' },
        async (payload) => {
          DataCache.customRequests = null;
          await updateLiveBadges();
          if (payload.eventType === 'INSERT' && payload.new) {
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
          if (AppState.section === 'analytics') {
            await renderCurrentSection(false);
          } else if (AppState.section === 'custom' && typeof refreshCustomLiveInPlace === 'function') {
            await refreshCustomLiveInPlace();
          }
        }
      )
      .subscribe();
  },

  stopRealtime() {
    if (this.realtimeChannel && supabaseClient) {
      supabaseClient.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  },

  async compressImageFileForStorage(file) {
    if (!file || !String(file.type || '').startsWith('image/')) return file;
    if (file.size <= 1.2 * 1024 * 1024) return file;

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve(file);
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => resolve(file);
        img.onload = () => {
          const maxSide = 1400;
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
          if (!ctx || !canvas.toBlob) {
            resolve(file);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                resolve(file);
                return;
              }
              const compressedFile = new File(
                [blob],
                file.name.replace(/\.[^.]+$/, '') + '.jpg',
                { type: 'image/jpeg' }
              );
              resolve(compressedFile.size < file.size ? compressedFile : file);
            },
            'image/jpeg',
            0.84
          );
        };
        img.src = String(ev.target?.result || '');
      };
      reader.readAsDataURL(file);
    });
  },

  async uploadStoreMedia(file, folder = 'uploads') {
    if (!supabaseClient) throw new Error('تعذر الاتصال بالخادم');
    if (!file) throw new Error('لم يتم اختيار ملف');

    let readyFile = file;
    const isImage = String(file.type || '').startsWith('image/');
    const isVideo = String(file.type || '').startsWith('video/');

    if (isImage) {
      readyFile = await this.compressImageFileForStorage(file);
    }

    if (readyFile.size > 5 * 1024 * 1024) {
      if (isVideo) {
        throw new Error('حجم الفيديو يتجاوز حد التخزين (5 ميجابايت). ارفعه على YouTube أو Cloudinary والصق الرابط في خانة رابط الفيديو.');
      }
      throw new Error('حجم الملف يتجاوز الحد الأقصى المسموح به (5 ميجابايت)');
    }

    const ext = (readyFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: uploadErr } = await supabaseClient.storage
      .from('store-media')
      .upload(path, readyFile, { contentType: readyFile.type || 'image/jpeg', upsert: false });
    if (uploadErr) {
      throw new Error(uploadErr.message || 'تعذر رفع الملف إلى التخزين');
    }
    const { data } = supabaseClient.storage.from('store-media').getPublicUrl(path);
    return data ? data.publicUrl : '';
  },

  async deleteStorageFileByUrl(publicUrl) {
    if (!supabaseClient || !publicUrl) return;
    try {
      const clean = String(publicUrl).trim();
      const markers = [
        '/storage/v1/object/public/store-media/',
        '/storage/v1/object/public/wall-uploads/'
      ];
      for (const marker of markers) {
        const idx = clean.indexOf(marker);
        if (idx >= 0) {
          const bucket = marker.includes('store-media') ? 'store-media' : 'wall-uploads';
          const objectPath = decodeURIComponent(clean.slice(idx + marker.length).split('?')[0]);
          if (objectPath) {
            await supabaseClient.storage.from(bucket).remove([objectPath]);
          }
          break;
        }
      }
    } catch {
      // Non-blocking cleanup
    }
  },

  auth: {
    session: null,
    getAccount() {
      return DataCache.adminProfile || {
        email: this.session?.email || 'admin@afaneen.eg',
        phone: '01142463513',
        display_name: 'مدير متجر أفانين'
      };
    },
    async restoreSession() {
      if (!supabaseClient) return { ok: false };
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (!session || !session.user) return { ok: false };

      const { data: profile, error } = await supabaseClient
        .from('admin_profiles')
        .select('user_id, email, phone, display_name, updated_at')
        .eq('user_id', session.user.id)
        .maybeSingle();

      if (error || !profile) {
        await supabaseClient.auth.signOut();
        return { ok: false };
      }

      // If a pending email change in Supabase Auth was confirmed, sync admin_profiles automatically
      const confirmedAuthEmail = String(session.user.email || '').trim().toLowerCase();
      if (confirmedAuthEmail && confirmedAuthEmail !== String(profile.email || '').trim().toLowerCase()) {
        const { data: syncedProf } = await supabaseClient
          .from('admin_profiles')
          .update({ email: confirmedAuthEmail })
          .eq('user_id', session.user.id)
          .select('user_id, email, phone, display_name, updated_at')
          .maybeSingle();
        if (syncedProf) {
          Object.assign(profile, syncedProf);
        } else {
          profile.email = confirmedAuthEmail;
        }
      }

      this.session = {
        user_id: session.user.id,
        email: profile.email || session.user.email,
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
        const { data: emailFromRpc, error: rpcErr } = await supabaseClient.rpc('resolve_admin_login_email', {
          p_identifier: cleanPhone
        });
        if (rpcErr || !emailFromRpc) {
          return { ok: false, error: 'بيانات الدخول غير صحيحة. تأكد من رقم الهاتف وكلمة المرور.' };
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
        return { ok: false, error: 'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني أو رقم الهاتف وكلمة المرور.' };
      }

      const { data: profile, error: profErr } = await supabaseClient
        .from('admin_profiles')
        .select('user_id, email, phone, display_name, updated_at')
        .eq('user_id', authData.user.id)
        .maybeSingle();

      if (profErr || !profile) {
        await supabaseClient.auth.signOut();
        return { ok: false, error: 'هذا الحساب لا يملك صلاحية الدخول للوحة تحكم الإدارة.' };
      }

      this.session = {
        user_id: authData.user.id,
        email: profile.email || authData.user.email,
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

      // Re-verify current password against the confirmed auth email
      const currentEmail = String(DataCache.adminProfile.email || '').trim().toLowerCase();
      const { error: verifyErr } = await supabaseClient.auth.signInWithPassword({
        email: currentEmail,
        password: current_password
      });
      if (verifyErr) {
        return { ok: false, error: 'كلمة المرور الحالية غير صحيحة.' };
      }

      const emailChanged = cleanEmail !== currentEmail;
      const authPatch = {};
      if (emailChanged) authPatch.email = cleanEmail;
      if (new_password) authPatch.password = new_password;

      let confirmedEmailAfterAuthUpdate = currentEmail;
      let pendingEmailConfirmation = false;

      if (Object.keys(authPatch).length > 0) {
        const { data: updAuthData, error: updAuthErr } = await supabaseClient.auth.updateUser(authPatch);
        if (updAuthErr) {
          return { ok: false, error: updAuthErr.message || 'تعذر تحديث بيانات المصادقة.' };
        }
        const returnedEmail = String(updAuthData?.user?.email || '').trim().toLowerCase();
        if (emailChanged) {
          if (returnedEmail === cleanEmail) {
            confirmedEmailAfterAuthUpdate = cleanEmail;
          } else {
            // Keep admin_profiles.email aligned with confirmed auth.users.email so phone login never breaks
            pendingEmailConfirmation = true;
          }
        }
      }

      const { data: updatedProfile, error: profUpdErr } = await supabaseClient
        .from('admin_profiles')
        .update({ email: confirmedEmailAfterAuthUpdate, phone: cleanPhone })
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
      return { ok: true, account: updatedProfile, pendingEmailConfirmation };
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
    async createManual({ customer_name, customer_phone, governorate_id, governorate_name, address, items, shipping_fee, admin_notes }) {
      const cleanItems = (items || []).map(it => ({
        product_id: it.product_id || 'manual_item',
        title: String(it.title || '').trim(),
        size: String(it.size || '').trim(),
        quantity: Math.max(1, Number(it.quantity) || 1),
        unit_price: Math.max(0, Number(it.unit_price) || 0),
        unit_cost: Math.max(0, Number(it.unit_cost) || 0),
        image_url: it.image_url || ''
      }));
      const subtotal = cleanItems.reduce((s, it) => s + it.unit_price * it.quantity, 0);
      const total_cost = cleanItems.reduce((s, it) => s + it.unit_cost * it.quantity, 0);
      const shipFee = Math.max(0, Number(shipping_fee) || 0);

      const row = {
        customer_name: String(customer_name || '').trim(),
        customer_phone: normalizePhoneDigits(customer_phone),
        governorate_id,
        governorate_name: governorate_name || '',
        address: String(address || '').trim(),
        items: cleanItems,
        subtotal,
        shipping_fee: shipFee,
        total_amount: subtotal + shipFee,
        total_cost,
        payment_method: 'cod',
        status: 'new',
        admin_notes: String(admin_notes || '').trim()
      };

      const { data, error } = await supabaseClient
        .from('orders')
        .insert(row)
        .select('*')
        .single();
      if (error) {
        showToast('تعذر إنشاء الأوردر اليدوي: ' + error.message, 'error');
        return null;
      }
      DataCache.orders = null;
      return data;
    },
    async updateDetails(id, { customer_name, customer_phone, governorate_id, governorate_name, address, items, shipping_fee, status, admin_notes }) {
      const cleanItems = (items || []).map(it => ({
        product_id: it.product_id || 'manual_item',
        title: String(it.title || '').trim(),
        size: String(it.size || '').trim(),
        quantity: Math.max(1, Number(it.quantity) || 1),
        unit_price: Math.max(0, Number(it.unit_price) || 0),
        unit_cost: Math.max(0, Number(it.unit_cost) || 0),
        image_url: it.image_url || ''
      }));
      const subtotal = cleanItems.reduce((s, it) => s + it.unit_price * it.quantity, 0);
      const total_cost = cleanItems.reduce((s, it) => s + it.unit_cost * it.quantity, 0);
      const shipFee = Math.max(0, Number(shipping_fee) || 0);

      const patch = {
        customer_name: String(customer_name || '').trim(),
        customer_phone: normalizePhoneDigits(customer_phone),
        governorate_id,
        governorate_name: governorate_name || '',
        address: String(address || '').trim(),
        items: cleanItems,
        subtotal,
        shipping_fee: shipFee,
        total_amount: subtotal + shipFee,
        total_cost,
        status,
        admin_notes: String(admin_notes || '').trim()
      };

      const { data, error } = await supabaseClient
        .from('orders')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        showToast('تعذر تعديل بيانات الأوردر: ' + error.message, 'error');
        return null;
      }
      if (DataCache.orders) {
        const idx = DataCache.orders.findIndex(o => o.id === id);
        if (idx >= 0) DataCache.orders[idx] = data;
      }
      return data;
    },
    async updateStatus(id, status) {
      const { data, error } = await supabaseClient
        .from('orders')
        .update({ status })
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        showToast('تعذر تحديث حالة الأوردر: ' + error.message, 'error');
        return null;
      }
      if (DataCache.orders) {
        const idx = DataCache.orders.findIndex(o => o.id === id);
        if (idx >= 0) DataCache.orders[idx] = data;
      }
      return data;
    },
    async updateNotes(id, admin_notes) {
      const { data, error } = await supabaseClient
        .from('orders')
        .update({ admin_notes })
        .eq('id', id)
        .select('*')
        .single();
      if (error) {
        showToast('تعذر حفظ الملاحظات: ' + error.message, 'error');
        return null;
      }
      if (DataCache.orders) {
        const idx = DataCache.orders.findIndex(o => o.id === id);
        if (idx >= 0) DataCache.orders[idx] = data;
      }
      return data;
    },
    async delete(id) {
      const { error } = await supabaseClient.from('orders').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف الأوردر: ' + error.message, 'error');
        return false;
      }
      if (DataCache.orders) {
        DataCache.orders = DataCache.orders.filter(o => o.id !== id);
      }
      return true;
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
      const prev = await this.getById(id);
      const dbPatch = {};
      if (patch.quoted_price !== undefined) dbPatch.quoted_price = patch.quoted_price;
      if (patch.estimated_cost !== undefined) dbPatch.estimated_cost = patch.estimated_cost;
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.mockup_url !== undefined) dbPatch.mockup_url = patch.mockup_url;
      if (patch.admin_notes !== undefined) dbPatch.admin_notes = patch.admin_notes;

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
      if (prev && prev.mockup_url && patch.mockup_url !== undefined && prev.mockup_url !== patch.mockup_url) {
        await StoreService.deleteStorageFileByUrl(prev.mockup_url);
      }
      const mapped = mapCustomRow(data);
      if (DataCache.customRequests) {
        const idx = DataCache.customRequests.findIndex(r => r.id === id);
        if (idx >= 0) DataCache.customRequests[idx] = mapped;
      }
      return mapped;
    },
    async delete(id) {
      const existing = await this.getById(id);
      const { error } = await supabaseClient.from('custom_requests').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف طلب المقاس الخاص: ' + error.message, 'error');
        return false;
      }
      if (existing) {
        if (existing.wall_photo_url) await StoreService.deleteStorageFileByUrl(existing.wall_photo_url);
        if (existing.mockup_url) await StoreService.deleteStorageFileByUrl(existing.mockup_url);
      }
      if (DataCache.customRequests) {
        DataCache.customRequests = DataCache.customRequests.filter(r => r.id !== id);
      }
      return true;
    },
    async convertToOrder(id, { customer_name, governorate_id, address, agreed_price, cost_price }) {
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
          raw_image_url: String(p.image_url || '').trim(),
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
      const existing = payload.id ? await this.getById(payload.id) : null;
      const prodId = payload.id || `prod_${Date.now()}`;
      const isExclusive = Boolean(payload.is_exclusive_set);

      if (isExclusive) {
        // Ensure only one product is pinned as the exclusive set
        await supabaseClient
          .from('products')
          .update({ is_exclusive_set: false })
          .neq('id', prodId)
          .eq('is_exclusive_set', true);
      }

      const publicSizes = (payload.sizes || []).map(s => ({
        label: String(s.label || '').trim(),
        price: Number(s.price) || 0
      }));
      const sizeCostsObj = {};
      (payload.sizes || []).forEach(s => {
        const lbl = String(s.label || '').trim();
        if (lbl) sizeCostsObj[lbl] = Math.max(0, Number(s.cost_price) || 0);
      });

      const productRow = {
        id: prodId,
        title: payload.title,
        subtitle: payload.subtitle || '',
        category_id: payload.category_id || null,
        is_exclusive_set: isExclusive,
        badge_text: isExclusive ? (String(payload.badge_text || '').trim() || 'طقم 3 قطع حصري') : '',
        sort_order: Math.max(1, Number(payload.sort_order) || 1),
        image_url: payload.image_url || '',
        sizes: publicSizes,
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

      if (existing && existing.raw_image_url && existing.raw_image_url !== productRow.image_url) {
        await StoreService.deleteStorageFileByUrl(existing.raw_image_url);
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
      const existing = await this.getById(id);
      await supabaseClient.from('reels').update({ product_id: null }).eq('product_id', id);
      await supabaseClient.from('product_costs').delete().eq('product_id', id);
      const { error } = await supabaseClient.from('products').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف اللوحة: ' + error.message, 'error');
        return false;
      }
      if (existing && existing.raw_image_url) {
        await StoreService.deleteStorageFileByUrl(existing.raw_image_url);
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
        raw_cover_url: String(r.cover_url || '').trim(),
        cover_url: String(r.cover_url || '').trim() || DEFAULT_PRODUCT_IMAGES[r.product_id] || ''
      }));
      return DataCache.reels;
    },
    async save(payload) {
      const all = await this.getAll();
      const existing = payload.id ? all.find(r => r.id === payload.id) : null;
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
      if (existing) {
        if (existing.raw_cover_url && existing.raw_cover_url !== row.cover_url) {
          await StoreService.deleteStorageFileByUrl(existing.raw_cover_url);
        }
        if (existing.video_url && existing.video_url !== row.video_url) {
          await StoreService.deleteStorageFileByUrl(existing.video_url);
        }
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
      const all = await this.getAll();
      const existing = all.find(r => r.id === id);
      const { error } = await supabaseClient.from('reels').delete().eq('id', id);
      if (error) {
        showToast('تعذر حذف الفيديو: ' + error.message, 'error');
        return false;
      }
      if (existing) {
        if (existing.raw_cover_url) await StoreService.deleteStorageFileByUrl(existing.raw_cover_url);
        if (existing.video_url) await StoreService.deleteStorageFileByUrl(existing.video_url);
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
      const { data, error } = await supabaseClient
        .from('store_settings')
        .select('*')
        .eq('id', 'settings_main')
        .maybeSingle();
      if (error || !data) {
        return DataCache.settings || {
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
          tiktok_pixel_id: ''
        };
      }
      DataCache.settings = data;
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
        tiktok_pixel_id: patch.tiktok_pixel_id ?? current.tiktok_pixel_id ?? ''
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
      DataCache.settings = data;
      return data;
    }
  }
};
