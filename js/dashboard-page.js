// js/dashboard-page.js
import './input-clear.js';
import { requireAuth, logout } from './auth.js';
import { renderNav, requirePageAccess } from './access.js';
import { preloadPermissions, hasPermission } from './permissions.js';
import { dashboardBalances, bankBalanceSummary, plafonRkHutang, kasBalanceSummary, kasGroupedSummary } from './reports.js?v=11.189';
// v11.182 — dashboard khusus role adm_cabang (SQL/suyuga-18-adm-cabang.sql)
// v11.189 — + pusatDashboard (role adm_pusat, SQL/suyuga-28-adm-pusat.sql)
import { cabangDashboard, pusatDashboard } from './branches.js?v=11.189';
// v11.182 — format tanggal tampilan (js/date-format.js)
import { fmtTgl } from './date-format.js?v=11.175';
import { supabase } from './supabase-client.js';

// ============================================================
// UTIL
// ============================================================
const fmt = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const fmtShort = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 0 });
const fmtUsd = n => 'USD ' + Number(n || 0).toLocaleString('id-ID', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
});
// Nominal valuta apa pun (dipakai saldo rekening valas: stok USD ditampilkan apa adanya)
const fmtValuta = (cur, n) => String(cur || 'IDR') + ' ' + Number(n || 0).toLocaleString('id-ID', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
});
// Kurs rata-rata tersirat: rupiah buku besar / stok valuta
const kurRata = (rupiah, nominal) => {
  const n = Number(nominal || 0);
  if (!n) return '—';
  return Number(Number(rupiah || 0) / n).toLocaleString('id-ID', { maximumFractionDigits: 2 });
};
// Nominal plafon RK: rupiah tanpa desimal, valas 2 desimal.
const fmtPlafon = (cur, n) => String(cur || 'IDR').toUpperCase() === 'IDR'
  ? fmtShort(n)
  : fmtValuta(cur, n);
// Status pemakaian plafon RK (level dari plafonUsage() di bank-accounts.js).
// ok < 80% · warn >= 80% · crit >= 95% · over >= 100%
const PLAFON_STYLE = {
  ok:   { color: '#059669', label: 'aman' },
  warn: { color: '#b45309', label: 'mendekati plafon' },
  crit: { color: '#b91c1c', label: 'plafon hampir penuh' },
  over: { color: '#7f1d1d', label: 'MELEBIHI PLAFON' }
};
const plafonSt = info => PLAFON_STYLE[info?.level] || PLAFON_STYLE.ok;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2600);
}

// ============================================================
// INIT
// ============================================================
(async () => {
  try {
    const user = await requireAuth();
    if (!user) return;

    const [role] = await Promise.all([
      requirePageAccess('dashboard'),
      preloadPermissions()
    ]);
    if (!role) return;

    document.getElementById('logoutBtn').addEventListener('click', logout);

    await renderNav(document.getElementById('mainNav'), 'dashboard');

    const cards = document.getElementById('cards');
    cards.innerHTML = '<div style="color:#9ca3af;font-size:13px;">Memuat...</div>';

    if (role === 'gudang')            await renderGudangDashboard(cards);
    // v11.190 — supervisor per divisi memakai dashboard divisinya
    // (SQL/suyuga-30-supervisor-divisi.sql). spv_finance -> dashboard finance
    // (cabang default di bawah), spv_gudang -> dashboard gudang, spv_sales ->
    // dashboard sales TETAPI semua SO (bukan hanya SO miliknya).
    else if (role === 'spv_gudang')   await renderGudangDashboard(cards);
    else if (role === 'sales')        await renderSalesDashboard(cards);
    else if (role === 'spv_sales')    await renderSalesDashboard(cards, true);
    else if (role === 'kasir')        await renderKasirDashboard(cards);
    else if (role === 'adm_cabang')   await renderCabangDashboard(cards);
    else if (role === 'adm_pusat')    await renderPusatDashboard(cards);   // v11.189
    else                              await renderFinanceDashboard(cards);
  } catch (err) {
    console.error('[dashboard init] error:', err);
    document.getElementById('cards').innerHTML = `
      <div class="card" style="grid-column:1/-1;">
        <div style="color:#b91c1c;font-size:13px;">
          Gagal memuat: <b>${esc(err.message || err)}</b>
        </div>
      </div>`;
  }
})();

// ============================================================
// GUDANG
// ============================================================
async function renderGudangDashboard(container) {
  const { data: items, error } = await supabase
    .from('items')
    .select('id, sku, name, unit, stock_qty, min_stock, is_active')
    .eq('is_active', true)
    .order('sku');
  if (error) throw error;

  const totalItems = items.length;
  const totalStok = items.reduce((s, i) => s + Number(i.stock_qty), 0);
  const lowStock = items.filter(i => Number(i.stock_qty) <= Number(i.min_stock));
  const outOfStock = items.filter(i => Number(i.stock_qty) === 0);

  container.innerHTML = `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Total Item Aktif</div>
      <div style="font-size:22px;font-weight:600;">${totalItems}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Total Qty Stok</div>
      <div style="font-size:22px;font-weight:600;">${totalStok.toLocaleString('id-ID')}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Item di Bawah Min Stok</div>
      <div style="font-size:22px;font-weight:600;color:#b45309;">${lowStock.length}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Item Stok Kosong</div>
      <div style="font-size:22px;font-weight:600;color:#b91c1c;">${outOfStock.length}</div>
    </div>`;

  if (await hasPermission('delivery.view')) {
    const { data: doPending } = await supabase
      .from('delivery_orders')
      .select('id')
      .eq('status', 'issued');
    container.innerHTML += `
      <div class="card">
        <div style="font-size:12px;color:#666;margin-bottom:6px;">DO Menunggu Dikirim</div>
        <div style="font-size:22px;font-weight:600;color:#b45309;">${(doPending || []).length}</div>
      </div>`;
  }

  if (lowStock.length) {
    container.innerHTML += `
      <div class="card" style="grid-column:1/-1;">
        <div style="font-size:14px;font-weight:600;margin-bottom:8px;">Item Perlu Restock</div>
        <div class="table-wrap scroll-head">
          <table>
            <thead><tr><th>SKU</th><th>Nama</th><th>Stok</th><th>Min</th><th>Satuan</th></tr></thead>
            <tbody>
              ${lowStock.map(i => `
                <tr>
                  <td data-label="SKU">${esc(i.sku)}</td>
                  <td data-label="Nama">${esc(i.name)}</td>
                  <td data-label="Stok" style="color:${Number(i.stock_qty) === 0 ? '#b91c1c' : '#b45309'};font-weight:600;">${Number(i.stock_qty).toLocaleString('id-ID')}</td>
                  <td data-label="Min">${Number(i.min_stock).toLocaleString('id-ID')}</td>
                  <td data-label="Satuan">${esc(i.unit)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }
}

// ============================================================
// SALES
// ============================================================
async function renderSalesDashboard(container, allSo = false) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Session hilang');

  // v11.190 — spv_sales (allSo) melihat SEMUA SO satu divisi; role sales
  // tetap hanya SO miliknya sendiri.
  let soQ = supabase
    .from('sales_orders')
    .select('id, status, grand_total, currency, exchange_rate, grand_total_idr, reject_reason');
  if (!allSo) soQ = soQ.eq('sales_id', session.user.id);
  const { data: sos, error } = await soQ;
  if (error) throw error;

  const count = s => sos.filter(so => so.status === s).length;
  // v11.133 — reject_so() mengembalikan SO yang ditolak ke status 'draft'
  // (bukan 'rejected' mati) supaya bisa diperbaiki & diajukan ulang. Karena
  // itu kartu "SO Rejected" tidak boleh hanya menghitung status 'rejected'
  // (akan selalu 0); yang dihitung adalah SO yang perlu revisi:
  //   draft yang punya reject_reason  +  baris lama berstatus 'rejected'.
  const perluRevisi = sos.filter(so =>
    (so.status === 'draft' && !!so.reject_reason) || so.status === 'rejected'
  ).length;
  // v11.124 — SO valas (USD): angka dashboard HARUS rupiah setara, jadi pakai
  // grand_total_idr (dihitung RPC). grand_total mentah hanya untuk IDR;
  // data lama yang *_idr masih 0 dihitung grand_total × exchange_rate.
  const soIdr = so => {
    const v = Number(so.grand_total_idr || 0);
    if (v) return v;
    return Number(so.grand_total || 0) * Number(so.exchange_rate || 1);
  };
  const sum = s => sos.filter(so => so.status === s)
    .reduce((a, so) => a + soIdr(so), 0);
  // v11.124 — penanda kecil bila SO sales ini ada yang valas (USD).
  const hasUsd = sos.some(so => String(so.currency || 'IDR').toUpperCase() !== 'IDR');

  container.innerHTML = `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">SO Draft</div>
      <div style="font-size:22px;font-weight:600;">${count('draft')}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">SO Pending Approval</div>
      <div style="font-size:22px;font-weight:600;color:#b45309;">${count('pending_approval')}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">SO Approved</div>
      <div style="font-size:22px;font-weight:600;color:#059669;">${count('approved')}</div>
      <div style="font-size:12px;color:#666;margin-top:4px;">${fmt(sum('approved'))}</div>
      ${hasUsd ? '<div style="font-size:11px;color:#5a1010;margin-top:2px;">termasuk SO valas (nilai rupiah setara)</div>' : ''}
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">SO Perlu Revisi (ditolak)</div>
      <div style="font-size:22px;font-weight:600;color:#b91c1c;">${perluRevisi}</div>
      ${perluRevisi ? '<div style="font-size:11px;color:#b91c1c;margin-top:2px;">SO kembali ke draft — perbaiki lalu ajukan ulang</div>' : ''}
    </div>`;
}

// ============================================================
// KASIR
// ============================================================
async function renderKasirDashboard(container) {
  // Kas tunai di tangan (1-1000) + Kas Kecil (1-1003) — lihat reports.js
  // KAS_COA_CODES. Sejak v11.182 akun "Kas Depo <cabang>" (1-1004/1-1005/
  // 1-1006) TIDAK lagi dianggap kas gudang pusat; akun itu tampil di
  // dashboard finance sebagai kelompok KAS CABANG.
  // Kartu "Kas ATM" (1-1001) tidak ditampilkan sementara (menunggu
  // konfirmasi buku kas ATM).
  // Dibaca lewat helper data layer; kalau gagal, jatuh ke 1-1000 seperti lama.
  let kasItems = [];
  try {
    const ringkas = await kasBalanceSummary();
    kasItems = ringkas.items || [];
  } catch (err) {
    console.warn('[dashboard] kasBalanceSummary:', err.message || err);
    const { data: kas } = await supabase
      .from('v_account_balance')
      .select('code, name, balance')
      .eq('code', '1-1000')
      .maybeSingle();
    if (kas) kasItems = [{ code: kas.code, name: kas.name, balance: Number(kas.balance || 0) }];
  }

  const kasRow   = code => kasItems.find(i => i.code === code);
  const saldoKas = Number(kasRow('1-1000')?.balance || 0);
  // Akun kas lain di kelompok KAS (mis. 1-1003 Kas Kecil) -> kartu tambahan
  const kasLain  = kasItems.filter(i => i.code !== '1-1000');

  const today = new Date().toISOString().slice(0, 10);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Session hilang');

  const { data: cashToday, error } = await supabase
    .from('cash_sales')
    .select('id, grand_total')
    .eq('kasir_id', session.user.id)
    .eq('cash_date', today);

  const cashList = error ? [] : (cashToday || []);
  const totalCash = cashList.reduce((s, c) => s + Number(c.grand_total), 0);

  container.innerHTML = `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Saldo Kas Fisik</div>
      <div style="font-size:22px;font-weight:600;">${fmt(saldoKas)}</div>
    </div>
    ${kasLain.map(k => `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Saldo ${esc(k.name || 'Kas')}</div>
      <div style="font-size:22px;font-weight:600;">${fmt(k.balance)}</div>
    </div>`).join('')}
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Transaksi Tunai Hari Ini</div>
      <div style="font-size:22px;font-weight:600;">${cashList.length}</div>
    </div>
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Total Tunai Hari Ini</div>
      <div style="font-size:22px;font-weight:600;">${fmt(totalCash)}</div>
    </div>`;
}

// ============================================================
// PIUTANG CARD — satu angka dari piutang_summary (historical_invoices)
// ============================================================
async function renderPiutangCard() {
  const { data: sum, error } = await supabase
    .from('piutang_summary')
    .select('*')
    .single();
  if (error) { console.warn('[piutang_summary] error:', error.message); return ''; }

  const saldo     = Number(sum?.total_sisa_idr || 0);
  const overdue   = Number(sum?.total_overdue_idr || 0);
  const countOpen = Number(sum?.count_open || 0);
  const countPaid = Number(sum?.count_paid || 0);
  const overdueColor = overdue > 0 ? '#b91c1c' : '#059669';

  return `
    <div class="card" style="border-left:4px solid #8b1a1a;">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Piutang Dagang</div>
      <div style="font-size:22px;font-weight:700;color:#8b1a1a;">${fmtShort(saldo)}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        ${countOpen} invoice terbuka · ${countPaid} lunas<br>
        Overdue: <strong style="color:${overdueColor};">${fmtShort(overdue)}</strong>
      </div>
    </div>`;
}

// ============================================================
// HUTANG CARD — konsolidasi (2-1100 IDR + 2-1101 USD + hutang_summary)
// ============================================================
async function renderHutangCard() {
  // 2-1100 = hutang dagang IDR, 2-1101 = hutang dagang USD (valas).
  // Saldo di v_account_balance sudah dalam IDR (debit_base/credit_base),
  // jadi penjumlahan sah untuk kartu total; rincian per mata uang tetap
  // ditampilkan supaya nilai USD tidak "hilang" seperti sebelumnya.
  const { data: acc, error: e1 } = await supabase
    .from('v_account_balance')
    .select('id, code, name, balance')
    .in('code', ['2-1100', '2-1101']);
  if (e1) { console.warn('[v_account_balance] hutang error:', e1.message); return ''; }

  // Coba ambil dari view hutang_summary (kalau sudah dibuat)
  const { data: sum } = await supabase
    .from('hutang_summary')
    .select('*')
    .maybeSingle();

  const row = code => (acc || []).find(a => a.code === code);
  const saldoIdr = Number(row('2-1100')?.balance || 0);
  const saldoUsd = Number(row('2-1101')?.balance || 0);   // setara IDR
  const saldo = saldoIdr + saldoUsd;

  // Nominal mata uang asli pada 2-1101 (baris jurnal berkurs USD)
  let usdNominal = null;
  const accUsd = row('2-1101');
  if (accUsd?.id && saldoUsd) {
    const { data: usdLines, error: e2 } = await supabase
      .from('journal_lines')
      .select('debit, credit, journals!inner(currency_code)')
      .eq('account_id', accUsd.id)
      .eq('journals.currency_code', 'USD');
    if (e2) console.warn('[journal_lines] nominal USD error:', e2.message);
    else usdNominal = (usdLines || [])
      .reduce((t, l) => t + Number(l.credit || 0) - Number(l.debit || 0), 0);
  }

  const overdue = Number(sum?.total_overdue_idr || 0);
  let countOpen = Number(sum?.count_open || 0);
  let countPaid = Number(sum?.count_paid || 0);

  // Kalau view hutang_summary belum ada di DB (sum null), jangan tampilkan
  // angka 0 palsu -> hitung langsung dari status invoice.
  if (!sum) {
    const { data: invStatus } = await supabase
      .from('purchase_invoices')
      .select('status');
    const rows = invStatus || [];
    countOpen = rows.filter(r => r.status === 'posted' || r.status === 'partial').length;
    countPaid = rows.filter(r => r.status === 'paid').length;
  }

  const overdueColor = overdue > 0 ? '#b91c1c' : '#059669';
  const rincian = saldoUsd
    ? ('IDR ' + fmtShort(saldoIdr) + ' · ' +
       (usdNominal === null
          ? 'USD setara ' + fmtShort(saldoUsd)
          : fmtUsd(usdNominal) + ' (setara ' + fmtShort(saldoUsd) + ')'))
    : '';
  const overdueHtml = sum
    ? `Overdue: <strong style="color:${overdueColor};">${fmtShort(overdue)}</strong>`
    : '';

  const info = [`${countOpen} invoice terbuka · ${countPaid} lunas`];
  if (rincian) info.push(rincian);
  if (overdueHtml) info.push(overdueHtml);

  return `
    <div class="card" style="border-left:4px solid #dc2626;">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Hutang Dagang</div>
      <div style="font-size:22px;font-weight:700;color:#dc2626;">${fmtShort(saldo)}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        ${info.join('<br>')}
      </div>
    </div>`;
}

// ============================================================
// KETERANGAN + PERINGATAN PLAFON RK
// ------------------------------------------------------------
// Nilai plafon per akun berasal dari DB (accounts.plafon_rk) dan bisa
// diubah di Pengaturan > Bank. Dipakai kartu Saldo Bank & Hutang Bank.
// ============================================================
function plafonKetHtml(i) {
  if (!i.plafon) return '';
  const info = i.plafon_info;
  if (!info) {
    return '<span style="color:#9ca3af;">Plafon RK · nilai belum diisi</span>';
  }
  const st = plafonSt(info);
  const tebal = info.level === 'ok' ? 500 : 700;
  const sisa = info.sisa < 0
    ? `kelebihan ${fmtPlafon(info.currency, Math.abs(info.sisa))}`
    : `sisa ${fmtPlafon(info.currency, info.sisa)}`;
  const tanda = info.level === 'ok' ? '' : ` · ⚠ ${st.label}`;
  return `<span style="color:${st.color};font-weight:${tebal};"
      title="Plafon RK ${esc(info.currency)} — terpakai ${info.pct_label}">
      Plafon ${fmtPlafon(info.currency, info.amount)} · terpakai ${info.pct_label}${tanda}
    </span>
    <div style="font-size:10px;color:${st.color};">${sisa}</div>`;
}

// Banner peringatan otomatis bila ada rekening plafon RK >= 80% (warn),
// >= 95% (crit) atau melebihi plafon (over).
function plafonAlertHtml(items) {
  const kena = (items || []).filter(i => i.plafon_info && i.plafon_info.level !== 'ok');
  if (!kena.length) return '';
  const berat = kena.some(i => ['crit', 'over'].includes(i.plafon_info.level));
  const bg = berat ? '#fee2e2' : '#fef3c7';
  const fg = berat ? '#991b1b' : '#92400e';
  const isi = kena.map(i => {
    const info = i.plafon_info;
    return `<span style="white-space:nowrap;">${esc(i.bank_name || i.name)} `
      + `${fmtPlafon(info.currency, info.pakai)} / ${fmtPlafon(info.currency, info.amount)} `
      + `(${info.pct_label}) — ${plafonSt(info).label}</span>`;
  }).join(' · ');
  return `<div style="margin-top:10px;padding:8px 10px;border-radius:8px;`
    + `background:${bg};color:${fg};font-size:12px;font-weight:600;line-height:1.6;">`
    + `⚠ Plafon RK: ${isi}</div>`;
}

// ============================================================
// SALDO BANK CARD — SATU kotak untuk SEMUA rekening bank (COA 1-11xx)
// ------------------------------------------------------------
// Sebelumnya dashboard hanya menampilkan 1 akun (dashboard_mapping 'bank'
// -> 1-1100 "Bank BCA"), sehingga CIMB IDR/USD dan OCBC tidak terlihat.
// Kartu ini menjumlahkan semua rekening dari bankBalanceSummary().
// ============================================================
async function renderBankCard() {
  const bukaKartu = isi => `
    <div class="card" style="border-left:4px solid #8b1a1a;grid-column:1/-1;">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Saldo Bank</div>
      ${isi}
    </div>`;

  let ringkas;
  try {
    ringkas = await bankBalanceSummary();
  } catch (err) {
    console.warn('[dashboard] bankBalanceSummary:', err.message || err);
    return bukaKartu(`
      <div style="font-size:13px;color:#b91c1c;">
        Gagal memuat saldo bank: ${esc(err.message || err)}
      </div>`);
  }

  const items = ringkas.items || [];
  if (!items.length) {
    return bukaKartu(`
      <div style="font-size:13px;color:#9ca3af;">
        Belum ada akun bank aktif (COA 1-11xx) di bagan akun.
      </div>`);
  }

  const adaValas = items.some(i => i.currency !== 'IDR');
  // Akun plafon rekening koran (1-1110/1-1120/1-1130): saldo minusnya = HUTANG BANK,
  // jadi dikeluarkan dari angka aset dan ditampilkan terpisah (lihat kartu Hutang Bank).
  const totalAset  = Number(ringkas.bankTotal ?? ringkas.total ?? 0);
  const hutangRk   = Number(ringkas.hutangPlafon || 0);
  const totalNet   = Number(ringkas.total || 0);          // = totalAset - hutangRk
  const kodePlafon = items.filter(i => i.plafon).map(i => i.code).join(' / ');

  const baris = items.map(i => {
    const judul = i.bank_name || i.name;
    const noRek = i.account_no ? ` <span style="color:#9ca3af;">· ${esc(i.account_no)}</span>` : '';
    // Nama rekening bisa diklik -> Buku Besar akun tsb (tab bb di reports.html)
    const ledgerUrl = `./reports.html?tab=bb&akun=${encodeURIComponent(i.code)}`;
    const nominalAsli = i.balance_native ?? i.amount_usd;   // stok valuta (USD)
    const valas = i.currency !== 'IDR'
      ? (nominalAsli === null
          ? `<span style="color:#b45309;">${esc(i.currency)} (nominal belum ada)</span>`
          : `<span style="color:#6b7280;">stok ${esc(i.currency)} · rata-rata ${kurRata(i.balance, nominalAsli)}</span>`)
      : '';
    const warnaSaldo = i.balance < 0 ? '#b91c1c' : '#111827';
    // Keterangan Plafon RK: nilai plafon + % terpakai + sisa (berwarna).
    const ket = plafonKetHtml(i);

    // Rekening valas: STOK VALUTA jadi angka utama, rupiah jadi angka pendamping
    // (rupiah buku besar memakai kurs historis per baris jurnal).
    const saldoSel = (i.currency !== 'IDR' && nominalAsli !== null)
      ? `<div style="font-weight:700;">${fmtValuta(i.currency, nominalAsli)}</div>
         <div style="font-size:11px;color:#6b7280;font-weight:500;">setara ${fmt(i.balance)}</div>`
      : fmt(i.balance);
    return `
      <tr>
        <td data-label="Rekening"><a href="${ledgerUrl}" title="Buka Buku Besar ${esc(i.code)}" style="color:inherit;text-decoration:none;border-bottom:1px dotted #9ca3af;">${esc(judul)}</a>${noRek}</td>
        <td data-label="Akun" style="color:#6b7280;font-size:12px;">${esc(i.code)}</td>
        ${adaValas ? `<td data-label="Valas" style="color:#6b7280;font-size:12px;">${valas}</td>` : ''}
        <td data-label="Ket" style="font-size:11px;">${ket}</td>
        <td data-label="Saldo" style="text-align:right;font-weight:600;color:${warnaSaldo};">${saldoSel}</td>
      </tr>`;
  }).join('');

  const totalUsd = adaValas
    ? items.filter(i => i.currency === 'USD' && (i.balance_native ?? i.amount_usd) !== null)
           .reduce((s, i) => s + (i.balance_native ?? i.amount_usd), 0)
    : 0;

  return bukaKartu(`
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
      <div>
        <div style="font-size:11px;color:#6b7280;">Saldo bank (aset)</div>
        <div style="font-size:26px;font-weight:700;color:${totalAset < 0 ? '#b91c1c' : '#8b1a1a'};">${fmtShort(totalAset)}</div>
      </div>
      <div style="font-size:11px;color:#6b7280;text-align:right;line-height:1.6;">
        ${items.length} rekening · saldo buku besar (Rp)<br>
        ${totalUsd ? 'stok valas USD ' + Number(totalUsd).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '&nbsp;'}
        ${hutangRk > 0 ? `<br><span style="color:#b91c1c;font-weight:600;">Hutang bank — plafon RK: ${fmtShort(hutangRk)}</span>` : ''}
      </div>
    </div>
    ${plafonAlertHtml(items)}
    <div class="table-wrap scroll-head" style="margin-top:10px;">
      <table>
        <thead>
          <tr>
            <th>Rekening</th>
            <th>Akun</th>
            ${adaValas ? '<th>Valas</th>' : ''}
            <th>Ket</th>
            <th style="text-align:right;">Saldo${adaValas ? '' : ' (Rp)'}</th>
          </tr>
        </thead>
        <tbody>${baris}</tbody>
        <tfoot>
          <tr>
            <td colspan="${adaValas ? 4 : 3}" style="font-weight:600;">
              Saldo bersih${hutangRk > 0 ? ' (aset − hutang plafon RK)' : ''}
            </td>
            <td style="text-align:right;font-weight:700;color:${totalNet < 0 ? '#b91c1c' : '#8b1a1a'};">${fmt(totalNet)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    ${items.some(i => i.plafon) ? `<div style="font-size:11px;color:#6b7280;margin-top:8px;line-height:1.5;">
      Saldo minus akun plafon rekening koran (${esc(kodePlafon)}) disajikan sebagai
      <strong style="color:#b91c1c;">Hutang Bank</strong> di kartu Hutang Bank — bukan aset bank.
      Nilai plafon diatur di <strong>Pengaturan &gt; Bank</strong> (kartu "Plafon Rekening Koran").
    </div>` : ''}`);
}

// ============================================================
// SALDO KAS CARD — dikelompokkan KAS / KAS LOGISTIK / KAS CABANG (v11.182)
// ------------------------------------------------------------
// Sebelumnya kartu ini hanya 1 angka dari dashboard_mapping 'kas' -> 1-1000.
// v11.104 menampilkan 1-1000 + 1-1004 (Kas Gudang). Sejak v11.182 pemilik
// meminta kartu kas DIBAGI tiga kelompok (lihat reports.js kasGroupedSummary):
//   KAS          : Kas Besar (1-1000) + Kas Kecil (1-1003)
//   KAS LOGISTIK : Kas Logistik (1-1007)
//   KAS CABANG   : satu kartu per cabang aktif (akun "Kas Depo <cabang>")
// Tiap kelompok punya baris judul + subtotal. Nama akun bisa diklik -> Buku
// Besar akun tsb (reports.html?tab=bb). Akun 1-1001 Kas ATM tetap
// disembunyikan (catatan kecil di baris total).
// Saldo tetap rupiah buku besar (debit_base/credit_base), konsisten dengan
// laporan & Trial Balance. Akun yang belum ada di COA tidak ditampilkan.
// ============================================================
function kasCardHtml({ code, name, balance }, label, footer = '') {
  const ledgerUrl = `./reports.html?tab=bb&akun=${encodeURIComponent(code)}`;
  const warna = balance < 0 ? '#b91c1c' : '#059669';
  return `
    <div class="card" style="border-left:4px solid #059669;">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">${label}</div>
      <div style="font-size:22px;font-weight:700;color:${warna};">${fmtShort(balance)}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        <a href="${ledgerUrl}" title="Buka Buku Besar ${esc(code)}" style="color:#374151;text-decoration:none;border-bottom:1px dotted #9ca3af;">${esc(name || label)}</a>
        <span style="color:#9ca3af;">· akun ${esc(code)}</span>
        ${footer}
      </div>
    </div>`;
}

// Kartu satu cabang (kelompok KAS CABANG) — saldo Kas Depo + info cabang.
function kasCabangCardHtml(it) {
  const ledgerUrl = `./reports.html?tab=bb&akun=${encodeURIComponent(it.code)}`;
  const warna = it.balance < 0 ? '#b91c1c' : '#059669';
  const info = [];
  if (it.so_open) info.push(`SO terbuka: <strong>${Number(it.so_open).toLocaleString('id-ID')}</strong>`);
  if (it.piutang_idr) info.push(`Piutang: <strong>${fmtShort(it.piutang_idr)}</strong>`);
  return `
    <div class="card" style="border-left:4px solid #059669;">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Kas Cabang ${esc(it.branch || '')}</div>
      <div style="font-size:22px;font-weight:700;color:${warna};">${fmtShort(it.balance)}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        <a href="${ledgerUrl}" title="Buka Buku Besar ${esc(it.code)}" style="color:#374151;text-decoration:none;border-bottom:1px dotted #9ca3af;">${esc(it.name || 'Kas Depo')}</a>
        <span style="color:#9ca3af;">· akun ${esc(it.code)}</span>
        ${info.length ? `<br>${info.join(' · ')}` : ''}
      </div>
    </div>`;
}

// Baris judul kelompok kartu (memenuhi seluruh lebar grid).
function kasGroupTitleHtml(label, total) {
  return `
    <div style="grid-column:1/-1;display:flex;align-items:baseline;justify-content:space-between;
                font-size:11px;font-weight:700;letter-spacing:.6px;color:#374151;
                text-transform:uppercase;border-bottom:1px solid #e5e7eb;
                padding:2px 2px 4px;margin-top:6px;">
      <span>${esc(label)}</span>
      <span style="color:#6b7280;font-weight:600;letter-spacing:0;text-transform:none;">${fmtShort(total)}</span>
    </div>`;
}

// Judul kartu per kode akun pada kelompok KAS / KAS LOGISTIK.
const KAS_LABELS = {
  '1-1000': 'Kas Besar',
  '1-1003': 'Kas Kecil',
  '1-1007': 'Kas Logistik'
};

async function renderKasGroups(saldoMapping) {
  let ringkas = null;
  try {
    ringkas = await kasGroupedSummary();
  } catch (err) {
    console.warn('[dashboard] kasGroupedSummary:', err.message || err);
  }

  const groups = ringkas?.groups || [];
  const hidden = ringkas?.hidden || [];
  const adaIsi = groups.some(g => (g.items || []).length);

  // Fallback: kalau view/akun gagal dibaca, tampilkan angka mapping lama
  // (dashboard_mapping 'kas') supaya kartu tidak hilang sama sekali.
  if (!adaIsi) {
    return kasCardHtml(
      { code: '1-1000', name: 'Kas', balance: Number(saldoMapping || 0) },
      'Kas Besar',
      '<br>Akun kas belum bisa dibaca — angka dari pemetaan dashboard.'
    );
  }

  const parts = [];
  for (const g of groups) {
    const items = g.items || [];
    if (!items.length) continue;
    parts.push(kasGroupTitleHtml(g.label, g.total));
    if (g.key === 'cabang') {
      parts.push(...items.map(kasCabangCardHtml));
    } else {
      parts.push(...items.map(it =>
        kasCardHtml(it, KAS_LABELS[it.code] || (it.name || 'Kas'), '')));
    }
  }

  // Catatan akun kas yang sedang tidak ditampilkan (mis. 1-1001 Kas ATM).
  const catatan = hidden.length
    ? ` · Tidak ditampilkan sementara: ${hidden
        .map(h => `${esc(h.name || 'Kas')} (${esc(h.code)})`).join(', ')}.`
    : '';
  parts.push(`
    <div style="grid-column:1/-1;text-align:right;font-size:12px;color:#111827;
                padding:2px 2px 0;line-height:1.6;">
      Total seluruh kas: <strong>${fmtShort(Number(ringkas.total || 0))}</strong>
      <span style="color:#6b7280;font-size:11px;">${catatan}</span>
    </div>`);

  return parts.join('');
}

// ============================================================
// DASHBOARD ADM CABANG (role 'adm_cabang') — v11.182
// ------------------------------------------------------------
// Semua angka berasal dari RPC cabang_dashboard() (SECURITY DEFINER,
// SQL/suyuga-18-adm-cabang.sql) yang HANYA mengembalikan data cabang milik
// user yang login. Karena itu halaman ini tidak perlu filter cabang di sisi
// klien — batas cabang sudah ditegakkan di DB (RLS + RPC).
// ============================================================
const SO_STATUS_BADGE = {
  draft:            '#e5e7eb|#374151',
  pending_approval: '#fef3c7|#92400e',
  approved:         '#f8e3e0|#5a1010',
  rejected:         '#fee2e2|#991b1b',
  cancelled:        '#f3f4f6|#6b7280',
  delivered:        '#d1fae5|#065f46',
  posted:           '#d1fae5|#065f46'
};

function soStatusBadge(s) {
  const [bg, fg] = (SO_STATUS_BADGE[s] || '#e5e7eb|#374151').split('|');
  return `<span style="background:${bg};color:${fg};padding:2px 8px;border-radius:4px;
    font-size:11px;font-weight:600;text-transform:uppercase;">${esc(s)}</span>`;
}

// Baris judul kelompok kartu (memenuhi seluruh lebar grid).
function judulKelompok(teks) {
  return `
    <div style="grid-column:1/-1;font-size:11px;font-weight:700;letter-spacing:.6px;
                color:#374151;text-transform:uppercase;border-bottom:1px solid #e5e7eb;
                padding:2px 2px 4px;margin-top:6px;">${esc(teks)}</div>`;
}

async function renderCabangDashboard(container) {
  const d = await cabangDashboard();

  if (d.ok === false) {
    container.innerHTML = `
      <div class="card" style="grid-column:1/-1;border-left:4px solid #b91c1c;">
        <div style="font-size:13px;color:#b91c1c;">${esc(d.message || 'Data cabang belum tersedia.')}</div>
      </div>`;
    return;
  }

  const cabang = d.branch || {};
  const kas    = d.kas || {};
  const so     = d.so || {};
  const piu    = d.piutang || {};
  const jur    = d.jurnal || {};
  const soRec  = d.so_recent || [];
  const jrRec  = d.journal_recent || [];

  const kartu = (label, nilai, warna = '#111827', sub = '') => `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">${label}</div>
      <div style="font-size:22px;font-weight:700;color:${warna};">${nilai}</div>
      ${sub ? `<div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">${sub}</div>` : ''}
    </div>`;

  const kartuCabang = `
    <div class="card" style="grid-column:1/-1;border-left:4px solid #dc2626;">
      <div style="font-size:12px;color:#666;margin-bottom:4px;">Cabang</div>
      <div style="font-size:20px;font-weight:700;color:#111827;">
        ${esc(cabang.name || '-')}
        <span style="font-size:12px;color:#9ca3af;font-weight:600;">${esc(cabang.code || '')}</span>
      </div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        Semua angka di halaman ini hanya data cabang Anda (disaring di server).
      </div>
    </div>`;

  // v11.183 — nama akun TIDAK ditautkan ke Buku Besar (reports.html) karena
  // role adm_cabang tidak punya akses halaman Laporan (laporan perusahaan
  // penuh akan menyesatkan: jurnal cabang lain memang tidak terlihat).
  const kartuKas = kartu(
    'Kas Cabang',
    fmtShort(kas.balance),
    Number(kas.balance || 0) < 0 ? '#b91c1c' : '#059669',
    kas.code
      ? `${esc(kas.name || 'Kas Depo')}
         <span style="color:#9ca3af;">· akun ${esc(kas.code)}</span>`
      : 'Akun kas cabang belum dipetakan.'
  );

  const kartuSo = kartu(
    'Sales Order Cabang',
    `${Number(so.total || 0).toLocaleString('id-ID')}`,
    '#111827',
    `Draft: <strong>${Number(so.draft || 0).toLocaleString('id-ID')}</strong> ·
     Menunggu approval: <strong>${Number(so.pending || 0).toLocaleString('id-ID')}</strong><br>
     Nilai disetujui: <strong>${fmtShort(so.nilai_approved)}</strong>`
  );

  const kartuPiutang = kartu(
    'Piutang Cabang',
    fmtShort(piu.total_idr),
    '#111827',
    `${Number(piu.count || 0).toLocaleString('id-ID')} invoice belum lunas<br>
     Jatuh tempo: <strong style="color:${Number(piu.overdue_idr || 0) > 0 ? '#b91c1c' : '#6b7280'};">
       ${fmtShort(piu.overdue_idr)}</strong>`
  );

  const kartuJurnal = kartu(
    'Jurnal Kas Cabang',
    `${Number(jur.count_month || 0).toLocaleString('id-ID')}`,
    '#111827',
    `Jurnal bulan ini · total <strong>${Number(jur.count_total || 0).toLocaleString('id-ID')}</strong> jurnal menyentuh kas cabang`
  );

  const daftarSo = soRec.length
    ? soRec.map(x => `
        <div class="journal-list-item">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <b>${esc(x.so_no || '-')}</b> ${soStatusBadge(x.status)}
              <br><span style="font-size:13px;">${esc(x.partner_name || '')}</span>
            </div>
            <div style="text-align:right;">
              <div style="font-weight:700;">${fmtShort(x.grand_total)}</div>
              <div style="font-size:11px;color:#6b7280;">${esc(fmtTgl(x.so_date))}</div>
            </div>
          </div>
        </div>`).join('')
    : '<div style="color:#9ca3af;font-size:13px;">Belum ada sales order cabang.</div>';

  const daftarJurnal = jrRec.length
    ? jrRec.map(j => `
        <div class="journal-list-item">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div>
              <b>${esc(j.journal_no || '-')}</b>
              <br><span style="font-size:13px;">${esc(j.description || '')}</span>
            </div>
            <div style="font-size:11px;color:#6b7280;text-align:right;">
              ${esc(fmtTgl(j.journal_date))}
            </div>
          </div>
        </div>`).join('')
    : '<div style="color:#9ca3af;font-size:13px;">Belum ada jurnal kas cabang.</div>';

  container.innerHTML = `
    ${kartuCabang}
    ${judulKelompok('Kas & Piutang Cabang')}
    ${kartuKas}
    ${kartuPiutang}
    ${judulKelompok('Sales Order & Jurnal Cabang')}
    ${kartuSo}
    ${kartuJurnal}
    ${judulKelompok('Sales Order Terbaru')}
    <div class="card" style="grid-column:1/-1;">${daftarSo}</div>
    ${judulKelompok('Jurnal Kas Terbaru')}
    <div class="card" style="grid-column:1/-1;">${daftarJurnal}</div>
    <div style="grid-column:1/-1;text-align:right;font-size:12px;">
      <a href="./sales-order.html" style="color:#5a1010;font-weight:600;text-decoration:none;">Buka Sales Order &rarr;</a>
      &nbsp;·&nbsp;
      <a href="./journal.html" style="color:#5a1010;font-weight:600;text-decoration:none;">Buka Jurnal &rarr;</a>
    </div>`;
}

// ============================================================
// DASHBOARD ADM PUSAT (role 'adm_pusat') — v11.189
// ------------------------------------------------------------
// Data dari RPC pusat_dashboard() (SQL/suyuga-28-adm-pusat.sql): ringkasan
// SO + piutang per cabang DAN Pusat (SO tanpa cabang / piutang impor),
// pelanggan dengan piutang terbesar (bahan follow-up), dan SO terbaru.
// Semua angka dihitung di server; tidak ada otoritas kas/bank di sini.
// ============================================================
async function renderPusatDashboard(container) {
  const d = await pusatDashboard();

  if (d.ok === false) {
    container.innerHTML = `
      <div class="card" style="grid-column:1/-1;border-left:4px solid #b91c1c;">
        <div style="font-size:13px;color:#b91c1c;">${esc(d.message || 'Data Adm Pusat belum tersedia.')}</div>
      </div>`;
    return;
  }

  const units = d.units || [];
  const total = d.total || {};
  const tSo   = total.so || {};
  const tPiu  = total.piutang || {};
  const top   = d.top_partners || [];
  const soRec = d.so_recent || [];

  const kartu = (label, nilai, warna = '#111827', sub = '') => `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">${label}</div>
      <div style="font-size:22px;font-weight:700;color:${warna};">${nilai}</div>
      ${sub ? `<div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">${sub}</div>` : ''}
    </div>`;

  const barisUnit = units.map(u => {
    const s = u.so || {};
    const p = u.piutang || {};
    const overdue = Number(p.overdue_idr || 0);
    return `
      <div class="journal-list-item">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <b>${esc(u.name || '-')}</b>
            <span style="font-size:11px;color:#9ca3af;font-weight:600;">${esc(u.code || '')}</span><br>
            <span style="font-size:12px;color:#374151;">
              SO: <b>${Number(s.total || 0).toLocaleString('id-ID')}</b>
              (draft ${Number(s.draft || 0).toLocaleString('id-ID')} ·
               pending ${Number(s.pending || 0).toLocaleString('id-ID')} ·
               disetujui ${Number(s.approved || 0).toLocaleString('id-ID')})
            </span>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:700;color:${Number(p.total_idr || 0) > 0 ? '#dc2626' : '#065f46'};">${fmtShort(p.total_idr)}</div>
            <div style="font-size:11px;color:${overdue > 0 ? '#b91c1c' : '#6b7280'};">
              ${Number(p.count || 0).toLocaleString('id-ID')} invoice · jatuh tempo ${fmtShort(overdue)}
            </div>
          </div>
        </div>
      </div>`;
  }).join('');

  const daftarTop = top.length ? top.map(x => `
      <div class="journal-list-item">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <span style="font-size:13px;">${esc(x.partner_name || '-')}</span>
            <br><span style="font-size:11px;color:#6b7280;">${Number(x.jumlah || 0).toLocaleString('id-ID')} invoice belum lunas</span>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:700;color:#dc2626;">${fmtShort(x.sisa)}</div>
            <div style="font-size:11px;color:${Number(x.overdue || 0) > 0 ? '#b91c1c' : '#6b7280'};">jatuh tempo ${fmtShort(x.overdue)}</div>
          </div>
        </div>
      </div>`).join('')
    : '<div style="color:#9ca3af;font-size:13px;">Tidak ada piutang terbuka.</div>';

  const daftarSo = soRec.length ? soRec.map(x => `
      <div class="journal-list-item">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div>
            <b>${esc(x.so_no || '-')}</b> ${soStatusBadge(x.status)}
            <br><span style="font-size:13px;">${esc(x.partner_name || '')}</span>
            <br><span style="font-size:11px;color:#6b7280;">Cabang: <b>${esc(x.branch_name || 'Pusat')}</b></span>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:700;">${fmtShort(x.grand_total)}</div>
            <div style="font-size:11px;color:#6b7280;">${esc(fmtTgl(x.so_date))}</div>
          </div>
        </div>
      </div>`).join('')
    : '<div style="color:#9ca3af;font-size:13px;">Belum ada sales order.</div>';

  container.innerHTML = `
    <div class="card" style="grid-column:1/-1;border-left:4px solid #dc2626;">
      <div style="font-size:12px;color:#666;margin-bottom:4px;">Unit</div>
      <div style="font-size:20px;font-weight:700;color:#111827;">Adm Pusat</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        Angka di bawah mencakup <b>Pusat</b> dan <b>seluruh cabang</b>. Piutang per
        cabang memuat invoice dari Sales Order; invoice impor lama belum punya
        keterangan cabang sehingga masuk kelompok Pusat.
      </div>
    </div>
    ${judulKelompok('Total Gabungan')}
    ${kartu('Piutang Berjalan', fmtShort(tPiu.total_idr), '#111827',
      `${Number(tPiu.count || 0).toLocaleString('id-ID')} invoice belum lunas<br>
       Jatuh tempo: <strong style="color:${Number(tPiu.overdue_idr || 0) > 0 ? '#b91c1c' : '#6b7280'};">${fmtShort(tPiu.overdue_idr)}</strong>`)}
    ${kartu('Sales Order', `${Number(tSo.total || 0).toLocaleString('id-ID')}`, '#111827',
      `Draft: <strong>${Number(tSo.draft || 0).toLocaleString('id-ID')}</strong> ·
       Menunggu approval: <strong>${Number(tSo.pending || 0).toLocaleString('id-ID')}</strong><br>
       Nilai disetujui: <strong>${fmtShort(tSo.nilai_approved)}</strong>`)}
    ${kartu('Jumlah Unit', `${units.length}`, '#111827', 'Pusat + cabang aktif')}
    ${judulKelompok('Piutang & Sales Order per Cabang')}
    <div class="card" style="grid-column:1/-1;">${barisUnit || '<div style="color:#9ca3af;font-size:13px;">Belum ada cabang.</div>'}</div>
    ${judulKelompok('Pelanggan dengan Piutang Terbesar (follow-up)')}
    <div class="card" style="grid-column:1/-1;">${daftarTop}</div>
    ${judulKelompok('Sales Order Terbaru')}
    <div class="card" style="grid-column:1/-1;">${daftarSo}</div>
    <div style="grid-column:1/-1;text-align:right;font-size:12px;">
      <a href="./sales-order.html" style="color:#5a1010;font-weight:600;text-decoration:none;">Buka Sales Order &rarr;</a>
      &nbsp;·&nbsp;
      <a href="./piutang.html" style="color:#5a1010;font-weight:600;text-decoration:none;">Buka Piutang &rarr;</a>
    </div>`;
}

// ============================================================
// HUTANG BANK CARD — akun 2-1000 + saldo minus akun plafon rekening koran
// ------------------------------------------------------------
// 1-1110 (CIMB IDR), 1-1120 (CIMB USD), 1-1130 (OCBC) adalah fasilitas
// plafon rekening koran. Saldo minus pada akun-akun itu = hutang ke bank,
// sehingga ditampilkan di sini (bukan sebagai aset di kartu Saldo Bank).
//
// Setiap akun plafon ditampilkan "hutang / plafon (x%)" berwarna:
// hijau < 80%, kuning >= 80%, merah >= 95%, merah tua >= 100%.
// Nilai plafon dari DB (accounts.plafon_rk) -> bisa diubah di
// Pengaturan > Bank tanpa deploy ulang.
// ============================================================
async function renderHutangBankCard(saldoHutangBank) {
  const akunHutang = Number(saldoHutangBank || 0);

  let rk = { total: 0, items: [] };
  try {
    rk = await plafonRkHutang();
  } catch (err) {
    console.warn('[dashboard] plafonRkHutang:', err.message || err);
  }

  const items    = rk.items || [];
  const hutangRk = Number(rk.total || 0);
  const total    = akunHutang + hutangRk;

  // Peringatan otomatis per akun (level dari plafonUsage()).
  const kena  = items.filter(i => i.plafon_info && i.plafon_info.level !== 'ok');
  const berat = kena.some(i => ['crit', 'over'].includes(i.plafon_info.level));
  const border = berat ? '#b91c1c' : (kena.length ? '#d97706' : '#dc2626');

  const rincian = items.map(i => {
    const info = i.plafon_info;
    if (!info) {
      const belum = i.hutang > 0 ? ` · hutang ${fmtShort(i.hutang)}` : '';
      return `<div style="color:#9ca3af;">${esc(i.name)} · plafon belum diisi${belum}</div>`;
    }
    const st     = plafonSt(info);
    const tebal  = info.level === 'ok' ? 500 : 700;
    const tanda  = info.level === 'ok' ? '' : ` · ⚠ ${st.label}`;
    const sisa   = info.sisa < 0
      ? ` · kelebihan ${fmtPlafon(info.currency, Math.abs(info.sisa))}`
      : ` · sisa ${fmtPlafon(info.currency, info.sisa)}`;
    return `<div style="color:${st.color};font-weight:${tebal};">
      ${esc(i.name)} · ${fmtPlafon(info.currency, info.pakai)} / ${fmtPlafon(info.currency, info.amount)}
      (${info.pct_label})${tanda}${sisa}
    </div>`;
  }).join('');

  return `
    <div class="card" style="border-left:4px solid ${border};">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">Hutang Bank</div>
      <div style="font-size:22px;font-weight:700;color:#dc2626;">${fmtShort(total)}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:6px;line-height:1.5;">
        Akun 2-1000: ${fmtShort(akunHutang)}
        ${hutangRk > 0 ? `<br>Plafon rekening koran: <strong style="color:#b91c1c;">${fmtShort(hutangRk)}</strong>
          <span style="color:#9ca3af;">(saldo minus akun plafon RK)</span>` : ''}
        ${rincian ? `<div style="margin-top:8px;padding-top:6px;border-top:1px dashed #e5e7eb;">
          <div style="font-size:10px;color:#6b7280;text-transform:uppercase;letter-spacing:.4px;margin-bottom:3px;">Pemakaian plafon RK</div>
          ${rincian}
        </div>` : ''}
        ${kena.length ? `<div style="margin-top:6px;color:${berat ? '#b91c1c' : '#b45309'};font-weight:700;">
          ⚠ ${kena.length} rekening ${berat ? 'hampir penuh / melebihi' : 'mendekati'} plafon
        </div>` : ''}
      </div>
    </div>`;
}

// ============================================================
// FINANCE / SUPERVISOR / ADMIN / VIEWER
// ============================================================
async function saldoAkun(code) {
  const { data, error } = await supabase
    .from('v_account_balance')
    .select('balance')
    .eq('code', code)
    .maybeSingle();
  if (error) { console.warn('[v_account_balance] ' + code + ':', error.message); return 0; }
  return Number(data?.balance || 0);
}

async function renderFinanceDashboard(container) {
  const data = await dashboardBalances();
  const map = Object.fromEntries(data.map(d => [d.key, d]));

  const card = (label, val) => `
    <div class="card">
      <div style="font-size:12px;color:#666;margin-bottom:6px;">${label}</div>
      <div style="font-size:18px;font-weight:600;">${fmt(val)}</div>
    </div>`;

  const cards = [];

  // v11.181 — SEMUA kartu dimuat PARALEL.
  // Dulu berurutan (kas -> bank -> piutang -> hutang bank -> hutang dagang):
  // setiap kartu menunggu jaringan sendiri, sehingga di HP waktu tunggunya
  // dijumlahkan (bisa belasan detik). Sekarang cukup satu kali tunggu
  // selama permintaan paling lambat.
  const [bolehKas, bolehBank, bolehPiutang, bolehHutang] = await Promise.all([
    hasPermission('finance.cash.view'),
    hasPermission('finance.bank.view'),
    hasPermission('finance.piutang.view'),
    hasPermission('finance.hutang.view')
  ]);

  // dashboard_mapping belum punya baris 'hutang_pihak3' di seed SQL-02, jadi
  // kalau kosong ambil langsung akun 2-1110 (Hutang Pihak Ketiga).
  const perluPihak3 = bolehHutang && map.hutang_pihak3?.balance == null;

  const [kasHtml, bankHtml, piutangHtml, hutangBankHtml, hutangHtml, pihak3Saldo] =
    await Promise.all([
      // Kartu kas dikelompokkan (v11.182): KAS (1-1000 + 1-1003),
      // KAS LOGISTIK (1-1007), KAS CABANG (satu kartu per cabang).
      // Kas ATM (1-1001) disembunyikan sementara (lihat reports.js).
      bolehKas ? renderKasGroups(map.kas?.balance) : null,
      // Satu kartu untuk SEMUA rekening bank (BCA, CIMB IDR, CIMB USD, OCBC, ...)
      bolehBank ? renderBankCard() : null,
      bolehPiutang ? renderPiutangCard() : null,
      // Hutang Bank = akun 2-1000 + saldo minus akun plafon rekening koran
      // (1-1110 / 1-1120 / 1-1130). Saldo minus itu tidak dihitung sebagai aset
      // di kartu Saldo Bank, jadi tidak ada angka dobel.
      bolehHutang ? renderHutangBankCard(map.hutang_bank?.balance) : null,
      // Hutang Dagang — konsolidasi (2-1100 IDR + 2-1101 USD + hutang_summary)
      bolehHutang ? renderHutangCard() : null,
      perluPihak3 ? saldoAkun('2-1110') : null
    ]);

  if (bolehKas) cards.push(kasHtml);
  if (bolehBank && bankHtml) cards.push(bankHtml);
  if (bolehPiutang) {
    if (piutangHtml) cards.push(piutangHtml);
    cards.push(card('Piutang Pihak Ketiga', map.piutang_pihak3?.balance));
  }
  if (bolehHutang) {
    cards.push(hutangBankHtml);
    if (hutangHtml) cards.push(hutangHtml);
    cards.push(card('Hutang Pihak Ketiga', map.hutang_pihak3?.balance ?? pihak3Saldo));
  }

  container.innerHTML = cards.length
    ? cards.join('')
    : '<div class="card" style="grid-column:1/-1;"><div style="color:#9ca3af;font-size:13px;">Tidak ada kartu yang ditampilkan sesuai hak akses.</div></div>';
}