import type { PromoMenu } from '../types';

export const DEFAULT_GA4_MEASUREMENT_ID = 'G-XAJIANID26';

/**
 * Rekomendasi menu publik — hanya merchant, nama menu, kategori, kota, dan
 * waktu makan. Sengaja TANPA harga, diskon, kode voucher, rating, jumlah
 * terjual, harga kompetitor, komisi, dan tautan keluar: semua itu karangan
 * sebelum perbaikan S&K dan tidak boleh ditampilkan sebagai fakta.
 * Harga, promo, dan ketersediaan hanya bisa dicek di aplikasi Shopee.
 * Dipakai sebagai fallback statis bila /api/state gagal, jadi isinya harus
 * tetap aman dan jujur.
 */
export const INITIAL_PUBLIC_PROMOS: PromoMenu[] = [
  {
    id: 'sf-geprek-01',
    merchant: 'Ayam Geprek Bensu Kemang',
    menuName: 'Paket Geprek Sambal Bawang + Es Teh Manis',
    category: 'Makanan Berat',
    city: 'Jakarta Selatan',
    mealSlot: 'Makan Siang',
    imageUrl: '/src/assets/images/menu_ayam_geprek_1796608567059.jpg',
    subIdDefault: 'jaksel_lunch_geprek',
    isTrending: true,
  },
  {
    id: 'sf-kopi-02',
    merchant: 'Kopi Kenangan Senopati',
    menuName: '2x Es Kopi Susu Mantan (Gula Aren)',
    category: 'Kopi & Minuman',
    city: 'Jakarta Selatan',
    mealSlot: 'Ngopi Sore',
    imageUrl: '/src/assets/images/menu_kopi_aren_1796608566869.jpg',
    subIdDefault: 'sore_kopi_aren',
    isTrending: true,
  },
  {
    id: 'sf-mie-03',
    merchant: 'Mie Gacoan Dago',
    menuName: 'Mie Hompimpa Level 3 + Udang Keju + Pangsit',
    category: 'Makanan Berat',
    city: 'Bandung',
    mealSlot: 'Makan Malam',
    imageUrl: '/src/assets/images/menu_mie_pedas_1796608566703.jpg',
    subIdDefault: 'bdg_viral_mie',
    isTrending: true,
  },
  {
    id: 'sf-martabak-04',
    merchant: 'Martabak Pecenongan 78',
    menuName: 'Martabak Manis Cokelat Keju Susu Loyang Sedang',
    category: 'Camilan Viral',
    city: 'Surabaya',
    mealSlot: 'Makan Malam',
    imageUrl: '/src/assets/images/menu_martabak_manis_1796608568501.jpg',
    subIdDefault: 'sby_night_martabak',
    isTrending: false,
  },
  {
    id: 'sf-sarapan-05',
    merchant: 'Bubur & Nasi Uduk Kebon Kacang',
    menuName: 'Paket Sarapan Nasi Uduk Komplit + Ayam Goreng',
    category: 'Hemat Tanggal Tua',
    city: 'Yogyakarta',
    mealSlot: 'Sarapan',
    imageUrl: '/src/assets/images/menu_nasi_uduk_1796610023500.jpg',
    subIdDefault: 'jogja_morning_hemat',
    isTrending: false,
  },
  {
    id: 'sf-kopi-06',
    merchant: 'Fore Coffee Ringroad',
    menuName: 'Butterscotch Sea Salt Latte + Croissant',
    category: 'Kopi & Minuman',
    city: 'Medan',
    mealSlot: 'Sarapan',
    imageUrl: '/src/assets/images/menu_latte_croissant_1796610024309.jpg',
    subIdDefault: 'mdn_coffee_bundle',
    isTrending: true,
  },
];
