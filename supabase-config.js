'use strict';

window.AFANEEN_CONFIG = {
  SUPABASE_URL: 'https://jrntogrdvjpkaelzeuzt.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_DF3rvI-amJQ4ZmuoqZ4aFQ_MZtEP47B',
  DEFAULT_PRODUCT_IMAGES: {
    prod_camel_set: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796160621/IMG-20261201-WA0006_amvcci.jpg',
    'camel-caravan-triptych': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796160621/IMG-20261201-WA0006_amvcci.jpg',
    prod_mujahideen: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796162179/IMG-20261201-WA0004_sbxnfc.jpg',
    'al-mujahideen-canvas': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796162179/IMG-20261201-WA0004_sbxnfc.jpg',
    prod_gazelle: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796170134/IMG-20261201-WA0007_zsjpyq.jpg',
    'al-ghazal-canvas': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796170134/IMG-20261201-WA0007_zsjpyq.jpg',
    prod_horse: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796171006/IMG-20261201-WA0003_eeo6ki.jpg',
    'al-khayl-canvas': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796171006/IMG-20261201-WA0003_eeo6ki.jpg',
    prod_nafahat: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796171185/IMG-20261201-WA0001_b7umtr.jpg',
    'nafahat-al-dhikr-canvas': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796171185/IMG-20261201-WA0001_b7umtr.jpg',
    prod_alhamdulillah: 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796160623/IMG-20261201-WA0002_lmawd1.jpg',
    'alhamdulillah-canvas': 'https://res.cloudinary.com/dyhlzplzb/image/upload/v1796160623/IMG-20261201-WA0002_lmawd1.jpg'
  }
};

window.afaneenSupabase =
  window.supabase && typeof window.supabase.createClient === 'function'
    ? window.supabase.createClient(
        window.AFANEEN_CONFIG.SUPABASE_URL,
        window.AFANEEN_CONFIG.SUPABASE_PUBLISHABLE_KEY
      )
    : null;
