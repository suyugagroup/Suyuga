// js/users.js
import { supabase } from './supabase-client.js';

// Domain email login. SENGAJA tidak diimpor dari js/auth.js: users.js dipakai
// profile-chip.js yang diimpor auth.js, jadi impor balik ke auth.js membentuk
// siklus (auth.js -> profile-chip.js -> users.js -> auth.js). Di halaman yang
// memuat auth.js dengan query versi (index.html ?v=11.161, ubah-password.html
// ?v=11.81.0), siklus itu membuat instance auth.js kedua (tanpa query) jalan
// di tengah evaluasi profile-chip.js -> error TDZ "Cannot access 'deps'".
// Nilai WAJIB sama dengan LOGIN_EMAIL_DOMAIN di js/auth.js.
const LOGIN_EMAIL_DOMAIN = 'suyuga.local';

// Kolom profil yang dipakai layar Settings (SQL-v11.81 menambah kolom password)
const USER_COLS_BASE = 'id, email, full_name, role, is_active, created_at';
const USER_COLS_V1181 =
  'id, email, username, full_name, role, is_active, created_at, ' +
  'must_change_password, last_login_at, password_changed_at, temp_password_issued_at';
// v11.182 — kolom branch_id (SQL/suyuga-18-adm-cabang.sql)
const USER_COLS_V1182 = USER_COLS_V1181 + ', branch_id';

// Daftar kolom dicoba berurutan: yang terbaru dulu, lalu turun bila kolom
// (atau tabel) belum ada karena SQL-nya belum dijalankan di DB.
const USER_COL_SETS = [USER_COLS_V1182, USER_COLS_V1181, USER_COLS_BASE];

// v11.184 — bentuk seragam untuk tiap baris user, apa pun sumbernya
// (RPC admin_list_users atau SELECT langsung).
function normalizeUserRows(rows) {
  return (rows || []).map(u => ({
    ...u,
    username: u.username || String(u.email || '').split('@')[0],
    must_change_password: !!u.must_change_password,
    branch_id: u.branch_id ?? null
  }));
}

export async function listUsers() {
  // v11.184 — JALUR UTAMA: RPC admin_list_users (SQL/suyuga-20).
  // Fungsi SECURITY DEFINER ini memeriksa profiles.role pemanggil lalu
  // mengembalikan SELURUH profil, jadi daftar user TIDAK bergantung pada
  // policy RLS profiles maupun klaim app_metadata di JWT sesi (access token
  // lama di browser tidak berubah saat database diperbaiki).
  const rpc = await supabase.rpc('admin_list_users');
  if (!rpc.error) return normalizeUserRows(rpc.data);
  const rpcBelumAda = rpc.error.code === 'PGRST202'
    || /could not find the function/i.test(rpc.error.message || '');
  // Error lain (mis. "Hanya admin/superadmin ...") diteruskan apa adanya
  // supaya pesannya tampil di tabel, bukan diam-diam jadi daftar 1 baris.
  if (!rpcBelumAda) throw rpc.error;

  // RPC belum ada (SQL/suyuga-20 belum dijalankan) -> SELECT seperti semula
  let data = null;
  let error = null;
  let dipakai = USER_COLS_BASE;

  for (const cols of USER_COL_SETS) {
    const res = await supabase
      .from('profiles')
      .select(cols)
      .order('created_at', { ascending: false });
    if (!res.error) { data = res.data; error = null; dipakai = cols; break; }
    const belumAdaKolom = res.error.code === '42703'
      || /column .* does not exist/i.test(res.error.message || '');
    if (!belumAdaKolom) { error = res.error; data = null; break; }
    error = res.error;
  }
  if (error) throw error;

  // Kolom dari daftar lama belum lengkap -> lengkapi bentuknya
  if (dipakai === USER_COLS_BASE) {
    data = (data || []).map(u => ({ ...u, must_change_password: false }));
  }
  return normalizeUserRows(data);
}

// Direktori ringan id -> label, dipakai untuk menampilkan "siapa yang input"
// (journals.created_by / audit_logs.user_id).
export async function getProfileDirectory() {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, full_name');
  if (error) throw error;
  const map = new Map();
  (data || []).forEach(p => {
    map.set(p.id, p.full_name ? `${p.full_name} (${p.email})` : (p.email || p.id));
  });
  return map;
}

/**
 * Buat user baru (RPC admin_create_user, SQL-v11.81).
 * p_password boleh kosong -> server membuat password sementara.
 * @returns {Promise<{user_id:string,username:string,email:string,
 *   temp_password:string|null,was_generated:boolean}>}
 */
export async function createUser({ username, password, full_name, role, must_change_password = true }) {
  const cleanUser = String(username || '').trim().toLowerCase();
  let res = await supabase.rpc('admin_create_user', {
    p_username: cleanUser,
    p_password: password || '',
    p_full_name: full_name,
    p_role: role,
    p_must_change: must_change_password !== false
  });

  // DB belum menjalankan SQL-v11.81 (fungsi masih 4 argumen) -> pakai versi lama
  if (res.error && (res.error.code === 'PGRST202'
      || /could not find the function/i.test(res.error.message || ''))) {
    res = await supabase.rpc('admin_create_user', {
      p_username: cleanUser,
      p_password: password,
      p_full_name: full_name,
      p_role: role
    });
  }
  if (res.error) throw res.error;

  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (row && typeof row === 'object') {
    return {
      user_id: row.user_id,
      username: row.username || cleanUser,
      email: row.email || `${cleanUser}@${LOGIN_EMAIL_DOMAIN}`,
      temp_password: row.temp_password || null,
      was_generated: !!row.was_generated
    };
  }
  // Versi lama mengembalikan uuid saja
  return {
    user_id: row,
    username: cleanUser,
    email: `${cleanUser}@${LOGIN_EMAIL_DOMAIN}`,
    temp_password: password || null,
    was_generated: false
  };
}

/**
 * Reset password user oleh admin (RPC admin_reset_password, SQL-v11.81).
 * @returns {Promise<string>} password sementara baru
 */
export async function resetUserPassword(userId) {
  const { data, error } = await supabase.rpc('admin_reset_password', { p_user_id: userId });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
      throw new Error('Reset password belum aktif di server (SQL v11.81 belum dijalankan).');
    }
    throw error;
  }
  return data;
}

export async function updateUser(userId, { full_name, role, is_active }) {
  const { error } = await supabase.rpc('admin_update_user', {
    p_user_id: userId,
    p_full_name: full_name,
    p_role: role,
    p_is_active: is_active
  });
  if (error) throw error;
}

/**
 * Admin mengisi / menghapus email terdaftar (profiles.email_kontak) user lain
 * maupun akun sendiri. RPC admin_set_user_email (SQL-v11.142): butuh role
 * admin/superadmin + permission admin.users.edit + Gerbang B (role target
 * harus ada di email_settings.enabled_roles). Email kosong = hapus.
 * @param {string} userId  uuid profil target
 * @param {string} email   email baru ('' = hapus)
 * @returns {Promise<string>} email tersimpan ('' bila dihapus)
 */
export async function setUserEmail(userId, email) {
  const { data, error } = await supabase.rpc('admin_set_user_email', {
    p_user_id: userId,
    p_email: email || ''
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
      throw new Error('Ubah email terdaftar belum aktif di server (SQL-v11.142 belum dijalankan).');
    }
    throw error;
  }
  return data || '';
}

export async function deleteUser(userId) {
  const { error } = await supabase.rpc('admin_delete_user', { p_user_id: userId });
  if (error) throw error;
}

/**
 * Admin menetapkan / melepas cabang seorang user (RPC admin_set_user_branch,
 * SQL/suyuga-18-adm-cabang.sql). adm_cabang WAJIB punya cabang; sales boleh
 * punya supaya sales order-nya otomatis masuk cabang tersebut.
 * @param {string} userId    uuid profil target
 * @param {number|null} branchId  id cabang, null = lepas cabang
 */
export async function setUserBranch(userId, branchId) {
  const { error } = await supabase.rpc('admin_set_user_branch', {
    p_user_id: userId,
    p_branch_id: branchId === '' || branchId == null ? null : Number(branchId)
  });
  if (error) {
    if (error.code === 'PGRST202' || /could not find the function/i.test(error.message || '')) {
      throw new Error('Fitur cabang belum aktif di server (SQL suyuga-18 belum dijalankan).');
    }
    throw error;
  }
}

// Daftar role yang bisa dipilih saat buat/edit user
export const AVAILABLE_ROLES = [
  { value: 'viewer',     label: 'Viewer (read-only)' },
  { value: 'sales',      label: 'Sales' },
  { value: 'kasir',      label: 'Kasir' },
  { value: 'gudang',     label: 'Gudang' },
  { value: 'finance',    label: 'Finance' },
  { value: 'supervisor', label: 'Supervisor' },
  // v11.182 — adm cabang: hanya melihat/menjurnal cabangnya sendiri
  { value: 'adm_cabang', label: 'Adm Cabang' },
  // v11.189 — adm pusat: penjualan & piutang Pusat + boleh membantu semua
  // cabang (SQL/suyuga-28-adm-pusat.sql). Tanpa otoritas kas/bank/jurnal.
  { value: 'adm_pusat',  label: 'Adm Pusat' },
  // v11.190 — supervisor per divisi (SQL/suyuga-30-supervisor-divisi.sql):
  // seluruh izin role dasarnya + izin APPROVE transaksi divisinya; tetap
  // maker-checker (tidak boleh menyetujui dokumen buatannya sendiri).
  { value: 'spv_gudang',  label: 'Supervisor Gudang' },
  { value: 'spv_finance', label: 'Supervisor Finance' },
  { value: 'spv_sales',   label: 'Supervisor Sales' },
  { value: 'admin',      label: 'Admin' },
  { value: 'superadmin', label: 'Superadmin' }
];