// js/branches.js
// Data layer MASTER CABANG (SQL/suyuga-18-adm-cabang.sql).
// Tidak menyentuh DOM — dipakai halaman Pengaturan & Dashboard.
//
// Konsep: satu cabang = satu akun COA "Kas Depo <nama>" (grup 1-10xx).
// Saldo akun itu yang tampil di dashboard kelompok KAS CABANG, dan
// adm cabang (role 'adm_cabang') hanya boleh melihat/menjurnal ke akun
// kas cabangnya sendiri (ditegakkan di RLS + RPC, bukan di sini).
import { supabase } from './supabase-client.js';

const BRANCH_COLS = 'id, code, name, kas_account_id, is_active, sort_order';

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
