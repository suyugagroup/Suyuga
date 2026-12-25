// js/branches.js
// Data layer MASTER CABANG (SQL/suyuga-18-adm-cabang.sql).
// Tidak menyentuh DOM — dipakai halaman Pengaturan & Dashboard.
//
// Konsep: satu cabang = satu akun COA "Kas Depo <nama>" (grup 1-10xx).
// Saldo akun itu yang tampil di dashboard kelompok KAS CABANG, dan
// adm cabang (role 'adm_cabang') hanya boleh melihat/menjurnal ke akun
// kas cabangnya sendiri (ditegakkan di RLS + RPC, bukan di sini).
import { supabase } from './supabase-client.js';

// v11.193 — partner_code_prefix + partner_prefix_strict ikut dibaca supaya
// halaman Pengaturan -> Cabang bisa menampilkan & mengubahnya.
const BRANCH_COLS = 'id, code, name, kas_account_id, is_active, sort_order, '
  + 'partner_code_prefix, partner_prefix_strict';

// RPC belum ada di DB (SQL suyuga-18 belum dijalankan).
function rpcBelumAda(error) {
  return !!error && (error.code === 'PGRST202'
    || /could not find the function/i.test(error.message || ''));
}

// Tabel/view belum ada di DB.
function objekBelumAda(error) {
  return !!error && (error.code === '42P01' || error.code === 'PGRST205'
    || /relation .* does not exist|could not find the table/i.test(error.message || ''));
}

/** Daftar cabang (urut sort_order lalu nama). [] bila SQL suyuga-18 belum jalan. */
export async function listBranches({ activeOnly = false } = {}) {
  let q = supabase
    .from('branches')
    .select(BRANCH_COLS)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });
  if (activeOnly) q = q.eq('is_active', true);

  const { data, error } = await q;
  if (error) {
    if (objekBelumAda(error)) return [];
    throw error;
  }
  return data || [];
}

/**
 * v11.191 — Awalan kode pelanggan cabang si pemakai (RPC
 * my_branch_partner_prefix, SQL/suyuga-31-prefix-pelanggan-cabang.sql).
 * Dipakai membatasi dropdown pelanggan untuk role adm_cabang:
 *   BGR = pelanggan cabang Bogor, TGR = pelanggan cabang Tangerang.
 * null = belum dipetakan (mis. Bandung) / RPC belum ada -> TIDAK dibatasi.
 * Tidak melempar error: kegagalan jaringan/kode dianggap "belum dipetakan"
 * supaya halaman tetap jalan seperti sebelumnya.
 * @returns {Promise<string|null>} mis. 'BGR' atau null
 */
export async function myBranchPartnerPrefix() {
  try {
    const { data, error } = await supabase.rpc('my_branch_partner_prefix');
    if (error) {
      if (rpcBelumAda(error)) return null;
      throw error;
    }
    const p = String(data ?? '').trim().toUpperCase();
    return p || null;
  } catch (e) {
    console.warn('[branches] myBranchPartnerPrefix:', e?.message || e);
    return null;
  }
}

/**
 * v11.192 — Info filter pelanggan untuk adm_cabang (RPC my_partner_code_filter,
 * SQL/suyuga-32-prefix-kode-pelanggan.sql):
 *   { prefix: 'BGR', strict: true,  otherPrefixes: ['BDG','TGR'] }  -> mode KETAT
 *   { prefix: 'BDG', strict: false, otherPrefixes: ['BGR','TGR'] }  -> mode LONGGAR
 * Mode KETAT (Bogor, Tangerang): hanya pelanggan berawalan prefix cabang sendiri.
 * Mode LONGGAR (Bandung): pelanggan berawalan cabang LAIN disembunyikan, sisanya
 * (termasuk pelanggan lama yang belum berawalan BDG) tetap boleh.
 * null = tidak dibatasi (role selain adm_cabang / cabang belum dipetakan / RPC
 * belum ada). Tidak melempar error supaya halaman tetap jalan.
 * @returns {Promise<{prefix:string|null, strict:boolean, otherPrefixes:string[]}|null>}
 */
export async function myPartnerCodeFilter() {
  try {
    const { data, error } = await supabase.rpc('my_partner_code_filter');
    if (error) {
      if (rpcBelumAda(error)) return null;
      throw error;
    }
    const prefix = String(data?.prefix ?? '').trim().toUpperCase() || null;
    if (!prefix) return null;
    const others = Array.isArray(data?.other_prefixes)
      ? data.other_prefixes.map(x => String(x ?? '').trim().toUpperCase()).filter(Boolean)
      : [];
    return { prefix, strict: data?.strict !== false, otherPrefixes: others };
  } catch (e) {
    console.warn('[branches] myPartnerCodeFilter:', e?.message || e);
    return null;
  }
}

/** Akun COA yang bisa dipakai sebagai Kas Depo cabang (grup 1-10xx). */
export async function listKasCoaAccounts() {
  const { data, error } = await supabase
    .from('accounts')
    .select('id, code, name')
    .like('code', '1-10%')
    .order('code', { ascending: true });
  if (error) throw error;
  return data || [];
}

/** Simpan / ubah cabang (RPC admin_save_branch, admin/superadmin saja). */
export async function saveBranch({
  id = null, code, name, kas_account_id = null, is_active = true, sort_order = 0
}) {
  const { data, error } = await supabase.rpc('admin_save_branch', {
    p_id: id,
    p_code: code,
    p_name: name,
    p_kas_account_id: kas_account_id,
    p_is_active: is_active,
    p_sort_order: sort_order
  });
  if (error) throw error;
  return data;
}

/**
 * v11.193 — Atur awalan kode pelanggan + mode ketat/longgar satu cabang
 * (RPC admin_set_branch_partner_prefix, SQL/suyuga-33-partner-cabang-kelola.sql).
 * Admin/superadmin saja (dijaga RPC). Efek langsung berlaku: RLS, RPC
 * create/edit_sales_order, dan dropdown pelanggan adm_cabang (tanpa deploy).
 *
 *   prefix '' / null -> cabang TIDAK dibatasi awalan
 *   strict true      -> KETAT  : adm_cabang hanya melihat pelanggan berawalan ini
 *   strict false     -> LONGGAR: pelanggan berawalan cabang LAIN disembunyikan,
 *                                sisanya (termasuk pelanggan lama) tetap boleh
 *
 * @param {number} branchId
 * @param {string|null} prefix  mis. 'BGR' (2-4 huruf besar)
 * @param {boolean} strict
 * @returns {Promise<{branch_id:number, code:string, name:string,
 *   prefix:string|null, strict:boolean,
 *   pelanggan_cocok:number, pelanggan_tanpa_awalan:number}>}
 */
export async function adminSetBranchPartnerPrefix(branchId, prefix, strict = true) {
  const p = String(prefix ?? '').trim().toUpperCase();
  const { data, error } = await supabase.rpc('admin_set_branch_partner_prefix', {
    p_branch_id: Number(branchId),
    p_prefix: p || null,
    p_strict: strict !== false
  });
  if (error) {
    if (rpcBelumAda(error)) {
      throw new Error('RPC admin_set_branch_partner_prefix belum ada di database. '
        + 'Jalankan SQL/suyuga-33-partner-cabang-kelola.sql dulu.');
    }
    if (error.code === '42501' || error.code === 'P0001') {
      throw new Error(error.message || 'Awalan pelanggan cabang ditolak database.');
    }
    throw error;
  }
  return data;
}

/**
 * Ringkasan kas per cabang (RPC kas_cabang_summary).
 * adm_cabang hanya menerima baris cabangnya sendiri (difilter di RPC).
 * @returns {Promise<Array<{branch_id:number, code:string, name:string,
 *   kas_account_id:number, kas_coa:string, kas_name:string,
 *   balance:number, so_open:number, piutang_idr:number}>>}
 */
export async function kasCabangSummary() {
  const { data, error } = await supabase.rpc('kas_cabang_summary');
  if (error) {
    if (rpcBelumAda(error)) return [];
    throw error;
  }
  return data || [];
}

/** Data dashboard khusus role adm_cabang (RPC cabang_dashboard). */
export async function cabangDashboard() {
  const { data, error } = await supabase.rpc('cabang_dashboard');
  if (error) {
    if (rpcBelumAda(error)) {
      throw new Error('Fitur cabang belum aktif di server (SQL suyuga-18 belum dijalankan).');
    }
    throw error;
  }
  return data || {};
}

/**
 * v11.189 — Data dashboard khusus role adm_pusat (RPC pusat_dashboard,
 * SQL/suyuga-28-adm-pusat.sql). Ringkasan SO + piutang per cabang & Pusat,
 * top pelanggan berpiutang (bahan follow-up), dan SO terbaru.
 * @returns {Promise<{ok:boolean, units:Array, total:object,
 *   top_partners:Array, so_recent:Array}>}
 */
export async function pusatDashboard() {
  const { data, error } = await supabase.rpc('pusat_dashboard');
  if (error) {
    if (rpcBelumAda(error)) {
      throw new Error('Fitur Adm Pusat belum aktif di server (SQL/suyuga-28-adm-pusat.sql belum dijalankan).');
    }
    throw error;
  }
  return data || {};
}
