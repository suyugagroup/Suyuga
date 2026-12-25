// js/partners.js
import { supabase } from './supabase-client.js';
// v11.192 — suggestNextCode TIDAK lagi dipakai di sini: usulan kode partner
// dihitung server (RPC suggest_partner_code). js/code-seq.js tetap dipakai
// js/items.js untuk SKU item.

// v11.77 — type 'both' = customer SEKALIGUS vendor (ada di production).
// Halaman yang meminta 'customer' (Sales Order) atau 'vendor' (Hutang) WAJIB ikut
// menampilkan partner 'both'; kalau tidak, pelanggan bertipe both hilang dari
// dropdown. Pola sama dengan hutang-page.js: .in('type', ['vendor','both']).
// 'third_party' tetap murni (tidak ikut both).
const TYPE_WITH_BOTH = new Set(['customer', 'vendor']);

export async function listPartners(type = null) {
  let q = supabase.from('partners').select('*').eq('is_active', true).order('name');
  if (type) q = TYPE_WITH_BOTH.has(type) ? q.in('type', [type, 'both']) : q.eq('type', type);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// ============================================================
// v11.192 — KODE PARTNER OTOMATIS (ATURAN PEMILIK, 25-12-2026)
// ============================================================
// ATURAN PEMILIK PROYEK (jangan diubah tanpa persetujuan):
//   customer + adm_cabang   -> awalan CABANGNYA: BGR (Bogor), TGR (Tangerang),
//                              BDG (Bandung) — branches.partner_code_prefix
//   customer + Pusat / lain -> awalan 'IW' (Independent Workshop) atau
//                              'AW' (Authorized Workshop)
//   vendor / both           -> awalan 'V'  (V001, V002, ...)
//   third_party             -> awalan 'T'  (T001, T002, ...)
// Awalan 'C' untuk customer TIDAK dipakai lagi.
//
// Awalan + nomor urut dihitung SERVER lewat RPC suggest_partner_code
// (SQL/suyuga-32-prefix-kode-pelanggan.sql) supaya aturannya satu sumber dan
// tidak bisa diakali dari browser. Fungsi di bawah hanya pembungkus.
const PARTNER_CODE_PREFIX = {
  vendor:      'V',
  both:        'V',
  third_party: 'T'
};

// Awalan tetap untuk tipe NON-customer. Tipe customer -> null, karena
// awalnya ditentukan server (prefix cabang utk adm_cabang, IW/AW utk Pusat).
export function partnerCodePrefix(type) {
  return PARTNER_CODE_PREFIX[String(type ?? '').trim()] || null;
}

// Semua kode yang sudah dipakai, TERMASUK partner non-aktif. Penting: kalau
// partner lama dinonaktifkan, kodenya tetap tidak boleh dipakai ulang.
export async function listPartnerCodes() {
  const { data, error } = await supabase.from('partners').select('code');
  if (error) throw error;
  return (data || []).map(r => r.code);
}

// v11.192 — pemetaan pesan error RPC kode partner ke Bahasa Indonesia.
function mapPartnerCodeError(error, fallback = 'Gagal membuat kode partner') {
  const msg = String(error?.message || '');
  if (error?.code === 'PGRST202' || /could not find the function|does not exist/i.test(msg)) {
    return new Error('RPC suggest_partner_code belum ada di database. Jalankan '
      + 'SQL/suyuga-32-prefix-kode-pelanggan.sql dulu.');
  }
  if (error?.code === '42501' || error?.code === 'P0001') {
    return new Error(msg || 'Kode partner ditolak database.');
  }
  return error instanceof Error ? error : new Error(msg || fallback);
}

// Usulan kode berikutnya — DIHITUNG SERVER (RPC suggest_partner_code):
//   suggestPartnerCode('customer')                    -> 'TGR03366' (adm_cabang Tangerang)
//   suggestPartnerCode('customer', { prefix: 'AW' })  -> 'AW03299'  (pelanggan Pusat AW)
//   suggestPartnerCode('customer', { prefix: 'IW' })  -> 'IW03727'  (pelanggan Pusat IW)
//   suggestPartnerCode('vendor')                      -> 'V000009'
//   suggestPartnerCode('both')                        -> 'V000010' (ikut seri vendor)
//   suggestPartnerCode('third_party')                 -> 'T001'
// opts.prefix KOSONG untuk customer = server yang memilih (adm_cabang ->
// prefix cabangnya; role lain -> IW). Untuk vendor/both/third_party, prefix
// diabaikan (V / V / T).
export async function suggestPartnerCode(type = 'customer', opts = {}) {
  const p_type = String(type ?? '').trim() || 'customer';
  const p_prefix = String(opts?.prefix ?? '').trim().toUpperCase() || null;
  const { data, error } = await supabase.rpc('suggest_partner_code', { p_type, p_prefix });
  if (error) throw mapPartnerCodeError(error);
  const code = String(data ?? '').trim();
  if (!code) throw new Error('Server tidak mengembalikan usulan kode partner.');
  return code;
}

// Cek kode sudah dipakai partner LAIN (tidak peka huruf besar/kecil).
// excludeId dipakai saat mode edit: kode milik partner itu sendiri tidak dihitung.
export async function isPartnerCodeUsed(code, excludeId = null) {
  const kode = String(code ?? '').trim();
  if (!kode) return false;
  const { data, error } = await supabase.from('partners').select('id, code');
  if (error) throw error;
  const want = kode.toUpperCase();
  return (data || []).some(r =>
    Number(r.id) !== Number(excludeId ?? 0) &&
    String(r.code ?? '').trim().toUpperCase() === want
  );
}

// v11.80 — kalau `code` kosong, diisi OTOMATIS dengan nomor berurut yang belum
// dipakai SESUAI TIPE partner. v11.192: awalan + nomor dihitung server lewat
// RPC suggest_partner_code (customer -> prefix cabang / IW / AW). Kalau dua
// user menyimpan hampir bersamaan sehingga terjadi bentrok UNIQUE (23505),
// kode dibuat ulang sekali lalu disimpan lagi — partner tidak pernah tersimpan
// tanpa kode.
// opts.prefix : khusus customer Pusat, 'IW' atau 'AW' (dari pilihan di form).
export async function createPartner(p, opts = {}) {
  const payload = { ...p };
  let autoCode = false;

  if (!payload.code || !String(payload.code).trim()) {
    payload.code = await suggestPartnerCode(payload.type, opts);
    autoCode = true;
  } else {
    payload.code = String(payload.code).trim();
  }

  let { data, error } = await supabase.from('partners').insert(payload).select().single();

  if (error && autoCode && error.code === '23505') {
    payload.code = await suggestPartnerCode(payload.type, opts);   // daftar sudah memuat kode yang bentrok
    ({ data, error } = await supabase.from('partners').insert(payload).select().single());
  }

  if (error) throw error;
  return data;
}

export async function updatePartner(id, patch) {
  const { data, error } = await supabase
    .from('partners')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ============================================================
// v11.93 — LOKASI PENGIRIMAN PARTNER (public.partner_ship_addresses)
// ============================================================
// Satu partner boleh punya BANYAK lokasi pengiriman tetapi tetap SATU nomor
// customer (satu piutang, satu riwayat). Contoh nyata: PT. SURYA SUPERPLAST
// SAKTI -> "Lokasi 1 - Central Bitung" + "Lokasi 2 - Mekar Jaya".
//
// Alamat utama/penagihan TETAP di kolom partners.address / address2 / address3.
// Tabel ini hanya menambah pilihan alamat KIRIM yang dipakai Sales Order
// (sales_orders.ship_addr_id) dan cetakan Delivery Order / Invoice.
//
// Aturan RLS SQL-v11.93:
//   * melihat   : semua pengguna login (kebutuhan dropdown SO)
//   * menambah  : admin / superadmin / finance / supervisor
//   * mengubah  : admin / superadmin
//   * menghapus : superadmin
// Karena itu pengelolaan di halaman Master hanya dibuka untuk admin+.
const SHIP_ADDR_COLUMNS =
  'id, partner_id, label, addr1, addr2, addr3, contact_person, phone, note, '
  + 'is_default, is_active, updated_at';

// Daftar lokasi kirim milik satu partner.
// activeOnly = true dipakai dropdown SO: lokasi non-aktif tidak boleh dipilih,
// tetapi baris lama yang masih memakainya tetap sah.
export async function listShipAddresses(partnerId, { activeOnly = false } = {}) {
  const id = Number(partnerId);
  if (!id) return [];
  let q = supabase
    .from('partner_ship_addresses')
    .select(SHIP_ADDR_COLUMNS)
    .eq('partner_id', id);
  if (activeOnly) q = q.eq('is_active', true);
  const { data, error } = await q
    .order('is_default', { ascending: false })
    .order('label', { ascending: true });
  if (error) throw error;
  return data || [];
}

// Unique index parsial `ux_partner_ship_addr_default` hanya mengizinkan SATU
// lokasi default per partner. Jadi default lama dilepas dulu sebelum menyimpan
// default baru; kalau tidak, insert/update ditolak dengan kode 23505.
async function releaseOtherShipDefaults(partnerId, exceptId = null) {
  let q = supabase
    .from('partner_ship_addresses')
    .update({ is_default: false })
    .eq('partner_id', Number(partnerId))
    .eq('is_default', true);
  if (exceptId) q = q.neq('id', Number(exceptId));
  const { error } = await q;
  if (error) throw error;
}

// Menyeragamkan payload: teks di-trim, kosong jadi NULL (kolom nullable),
// is_default / is_active jadi boolean.
function shipAddressPayload(p) {
  const payload = {
    label:          String(p.label ?? '').trim(),
    addr1:          String(p.addr1 ?? '').trim() || null,
    addr2:          String(p.addr2 ?? '').trim() || null,
    addr3:          String(p.addr3 ?? '').trim() || null,
    contact_person: String(p.contact_person ?? '').trim() || null,
    phone:          String(p.phone ?? '').trim() || null,
    note:           String(p.note ?? '').trim() || null,
    is_default:     !!p.is_default,
    is_active:      p.is_active === undefined ? true : !!p.is_active
  };
  // Lokasi non-aktif tidak boleh berstatus default: SO baru tidak mungkin
  // memilihnya, jadi status default-nya ikut dilepas (pola sama dengan
  // setShipAddressActive).
  if (!payload.is_active) payload.is_default = false;
  if (!payload.label) throw new Error('Label lokasi wajib diisi');
  return payload;
}

// Tambah lokasi kirim baru untuk satu partner.
export async function createShipAddress(p) {
  const payload = shipAddressPayload(p);
  const partnerId = Number(p.partner_id);
  if (!partnerId) throw new Error('Partner lokasi pengiriman tidak dikenal');
  if (payload.is_default) await releaseOtherShipDefaults(partnerId);
  const { data, error } = await supabase
    .from('partner_ship_addresses')
    .insert({ ...payload, partner_id: partnerId })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Ubah satu lokasi kirim. Kalau `is_default` dijadikan true, default lama
// dilepas lebih dulu supaya tidak bentrok dengan unique index parsial.
export async function updateShipAddress(id, patch) {
  const payload = shipAddressPayload(patch);
  if (payload.is_default) {
    const { data: row, error: e0 } = await supabase
      .from('partner_ship_addresses')
      .select('partner_id')
      .eq('id', Number(id))
      .single();
    if (e0) throw e0;
    await releaseOtherShipDefaults(row.partner_id, id);
  }
  const { data, error } = await supabase
    .from('partner_ship_addresses')
    .update(payload)
    .eq('id', Number(id))
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Aktifkan / nonaktifkan lokasi. Lokasi non-aktif tetap tersimpan (SO lama
// yang memakainya tidak berubah) tetapi hilang dari pilihan SO baru.
// Menonaktifkan lokasi default sekaligus melepas status default-nya.
export async function setShipAddressActive(id, active) {
  const patch = active
    ? { is_active: true }
    : { is_active: false, is_default: false };
  const { data, error } = await supabase
    .from('partner_ship_addresses')
    .update(patch)
    .eq('id', Number(id))
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Hapus permanen — RLS hanya mengizinkan superadmin. SO yang memakai lokasi ini
// otomatis kembali ke alamat utama partner (FK on delete set null).
export async function deleteShipAddress(id) {
  const { error } = await supabase
    .from('partner_ship_addresses')
    .delete()
    .eq('id', Number(id));
  if (error) throw error;
}

// ============================================================
// v11.177 — HAPUS PARTNER DUPLIKAT (khusus superadmin)
// ============================================================
// Pola sama dengan hapus item (js/items.js v11.57):
//   1. partner_usage(id)  -> tabel yang MASIH merujuk partner + jumlah baris.
//   2. delete_partner(id) -> hapus HANYA bila belum dirujuk apa pun; DB
//      menyimpan arsip (partner_delete_log) + audit 'partner.delete'.
//
// Kenapa lewat RPC, bukan .delete() langsung:
//   * Policy `partners_delete_superadmin` (suyuga-00-skema.sql) hanya menjaga
//     ROLE. `.delete()` akan gagal dengan error FK mentah bila partner dipakai
//     (historical_invoices ON DELETE RESTRICT), atau DIAM-DIAM menghapus
//     baris anak CASCADE (partner_ship_addresses / sales_partners) tanpa jejak.
//   * delete_partner memeriksa SELURUH foreign key ke partners(id) lewat
//     pg_constraint, menolak dengan daftar "tabel (n baris)", lalu mengarsip.
//
// v11.193 — MENGGABUNGKAN dua partner yang sudah terpakai transaksi kini ADA
// di UI: RPC merge_partners (SQL/suyuga-33-partner-cabang-kelola.sql) memindah
// semua partner_id drop -> keep dalam SATU transaksi lalu mengarsipkan drop.
// Superadmin saja (Master -> Partner -> tab "Gabung Partner").
function mapPartnerError(error, fallback = 'Gagal menghapus partner') {
  const msg = String(error?.message || '');
  if (error?.code === 'PGRST202' || /could not find the function|does not exist/i.test(msg)) {
    return new Error('RPC hapus partner belum ada di database. Jalankan SQL/suyuga-16-partner-hapus-superadmin.sql dulu.');
  }
  if (error?.code === '42501' || error?.code === 'PGRST301' || /permission denied|Ditolak:/i.test(msg)) {
    return new Error('Ditolak database: hapus partner hanya untuk role superadmin.');
  }
  if (error?.code === 'P0001' || /tidak bisa dihapus|tidak ditemukan|wajib diisi/i.test(msg)) {
    return new Error(msg);
  }
  return error instanceof Error ? error : new Error(msg || fallback);
}

// Daftar tabel yang masih merujuk partner (read-only). Dipakai UI untuk
// memberi pesan jelas sebelum menghapus.
export async function getPartnerUsage(id) {
  const { data, error } = await supabase.rpc('partner_usage', {
    p_partner_id: Number(id)
  });
  if (error) throw mapPartnerError(error, 'Gagal memeriksa pemakaian partner');
  return data || [];
}

// Hapus partner yang BELUM DIPAKAI (superadmin). `alasan` opsional, ikut
// tersimpan di arsip partner_delete_log + audit_logs.
export async function deletePartner(id, alasan = null) {
  const { data, error } = await supabase.rpc('delete_partner', {
    p_partner_id: Number(id),
    p_alasan: alasan && String(alasan).trim() ? String(alasan).trim() : null
  });
  if (error) throw mapPartnerError(error);
  return data;
}

// ============================================================
// v11.193 — PINDAH SERI KODE & GABUNG PARTNER DOBEL
// (SQL/suyuga-33-partner-cabang-kelola.sql)
// ============================================================
// Aturan dan penomoran DIJAGA SERVER (tidak bisa diakali dari browser):
//   admin_pindah_seri_partner : ganti seri kode partner (mis. pelanggan Pusat
//                               IW/AW diberikan ke cabang -> BGR/TGR/BDG).
//                               Nomor baru dihitung server, tidak pernah bentrok.
//   partner_duplikat_list     : kelompok nama kembar (alat bantu gabung).
//   merge_partners            : gabung drop -> keep dalam SATU transaksi.
function mapPartnerKelolaError(error, fallback = 'Gagal memproses data partner') {
  const msg = String(error?.message || '');
  if (error?.code === 'PGRST202' || /could not find the function/i.test(msg)) {
    return new Error('Fitur kelola partner (SQL/suyuga-33) belum ada di database. '
      + 'Jalankan SQL/suyuga-33-partner-cabang-kelola.sql dulu.');
  }
  if (error?.code === '42501' || error?.code === 'P0001' || /permission denied/i.test(msg)) {
    return new Error(msg || fallback);
  }
  return error instanceof Error ? error : new Error(msg || fallback);
}

// Pindah seri kode partner (admin/superadmin). prefix: awalan cabang
// (BGR/TGR/BDG) atau IW/AW untuk customer, V untuk vendor/both, T untuk
// pihak ketiga. Semua rujukan (SO, invoice, jurnal) TIDAK berubah.
export async function pindahSeriPartner(partnerId, prefix) {
  const { data, error } = await supabase.rpc('admin_pindah_seri_partner', {
    p_partner_id: Number(partnerId),
    p_prefix: String(prefix ?? '').trim().toUpperCase()
  });
  if (error) throw mapPartnerKelolaError(error, 'Gagal memindah seri kode partner');
  return data;   // { partner_id, nama, prefix, kode_lama, kode_baru }
}

// Daftar kelompok partner bernama kembar (admin/superadmin).
// limit = jumlah KELOMPOK yang diambil (bukan jumlah baris).
// Hasil: [{ grup, partner_id, code, name, type, is_active, rujukan }]
export async function partnerDuplikatList(limit = 50) {
  const { data, error } = await supabase.rpc('partner_duplikat_list', {
    p_limit: Number(limit) || 50
  });
  if (error) throw mapPartnerKelolaError(error, 'Gagal memuat daftar partner dobel');
  return data || [];
}

// Gabung partner dobel (superadmin): semua rujukan `drop` dipindah ke `keep`,
// kolom kosong `keep` diisi dari `drop`, lalu `drop` diarsipkan + dihapus.
// Hasil: { ok, keep, drop, dipindah:[{kolom,tabel,jumlah}], kolom_diisi, arsip }
export async function mergePartners(keepId, dropId, alasan = null) {
  const { data, error } = await supabase.rpc('merge_partners', {
    p_keep_id: Number(keepId),
    p_drop_id: Number(dropId),
    p_alasan: alasan && String(alasan).trim() ? String(alasan).trim() : null
  });
  if (error) throw mapPartnerKelolaError(error, 'Gagal menggabungkan partner');
  return data;
}
