import { esc, formatRupiah } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

const money = (value) => formatRupiah(Number(value) || 0);
const dateLabel = (value) => value
  ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : '-';

const STATUS = {
  open: { label: 'Open', className: 'wait' },
  need_review: { label: 'Need Review', className: 'review' },
  closed: { label: 'Closed', className: 'closed' }
};

export function renderPemesanan() {
  return `
    <div class="eyebrow">Pengadaan proyek · Tahap 2</div>
    <h1>Pemesanan <span class="tag">Order Management</span></h1>
    <p class="sub">Daftar transaksi dari Pengajuan yang telah disetujui. Pemesanan dibuat otomatis dan dimulai dengan status Open.</p>
    <div class="order-toolbar">
      <label class="project-field order-search"><span>Cari Pemesanan</span><input id="orderSearch" type="search" placeholder="Nomor pengajuan, item, pemohon..."></label>
      <label class="project-field"><span>Status</span><select id="orderStatus"><option value="">Semua status</option><option value="open">Open</option><option value="need_review">Need Review</option><option value="closed">Closed</option></select></label>
      <button class="button secondary" id="orderRefresh" type="button">Muat Ulang</button>
    </div>
    <div id="orderSummary" class="order-summary"></div>
    <div id="orderListState" class="box pr-list-state" aria-live="polite">Memuat Pemesanan...</div>
    <div id="orderList" class="order-list"></div>
  `;
}

export function bindPemesanan(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;
  const $ = (id) => document.getElementById(id);
  const list = $('orderList');
  const listState = $('orderListState');
  const summary = $('orderSummary');
  let orders = [];

  function renderList() {
    const query = ($('orderSearch')?.value || '').trim().toLowerCase();
    const status = $('orderStatus')?.value || '';
    const filtered = orders.filter((order) => {
      const haystack = [
        order.nomor_pengajuan, order.nama_pemohon, order.email_pemohon,
        ...(order.items || []).map((item) => item.nama_item)
      ].join(' ').toLowerCase();
      return (!query || haystack.includes(query)) && (!status || order.status === status);
    });

    const openCount = orders.filter((order) => order.status === 'open').length;
    const reviewCount = orders.filter((order) => order.status === 'need_review').length;
    const closedCount = orders.filter((order) => order.status === 'closed').length;
    summary.innerHTML = `
      <div class="order-stat"><span>Total Pemesanan</span><strong>${orders.length}</strong></div>
      <div class="order-stat"><span>Open</span><strong>${openCount}</strong></div>
      <div class="order-stat"><span>Need Review</span><strong>${reviewCount}</strong></div>
      <div class="order-stat"><span>Closed</span><strong>${closedCount}</strong></div>
    `;

    listState.hidden = true;
    if (!filtered.length) {
      list.innerHTML = '<div class="box project-empty">Belum ada Pemesanan yang cocok dengan pencarian atau filter ini.</div>';
      return;
    }

    list.innerHTML = filtered.map((order) => {
      const statusInfo = STATUS[order.status] || { label: order.status, className: '' };
      const items = order.items || [];
      const total = items.reduce((sum, item) => sum + Number(item.subtotal || 0), 0);
      const paid = Number(order.total_dibayar || 0);
      const proofCount = Number(order.jumlah_bukti || 0);
      return `
        <article class="box order-card">
          <div class="order-card-head">
            <div>
              <div class="eyebrow">${esc(dateLabel(order.dibuat_pada))} · ${esc(order.nama_pemohon || order.email_pemohon || '')}</div>
              <h2>${esc(order.nomor_pengajuan || 'Pemesanan')}</h2>
              <span class="pr-muted">${esc(order.kode_proyek || '')} — ${esc(order.nama_proyek || '')}</span>
            </div>
            <span class="tag ${esc(statusInfo.className)}">${esc(statusInfo.label)}</span>
          </div>
          <div class="order-items">
            ${items.map((item) => `
              <div class="order-item">
                <div>
                  <strong>${esc(item.nama_item)}</strong>
                  <span class="pr-muted">${esc(item.kategori_nama || '')} · ${esc(item.jenis_item || '')} · ${esc(item.qty)} ${esc(item.satuan)}</span>
                </div>
                <div class="order-item-price">
                  <strong>${money(item.subtotal)}</strong>
                  <span class="pr-muted">${money(item.harga_aktual)} / satuan</span>
                </div>
              </div>
            `).join('')}
          </div>
          <div class="order-card-foot">
            <div class="order-metrics">
              <div><span>Total transaksi</span><strong>${money(total)}</strong></div>
              <div><span>Sudah dibayar</span><strong>${money(paid)}</strong></div>
              <div><span>Bukti terunggah</span><strong>${proofCount} / 3</strong></div>
            </div>
            ${order.alasan_kembali ? `<p class="order-return-note"><strong>Catatan pengembalian:</strong> ${esc(order.alasan_kembali)}</p>` : ''}
          </div>
        </article>
      `;
    }).join('');
  }

  async function refresh() {
    $('orderRefresh').disabled = true;
    $('orderRefresh').textContent = 'Memuat...';
    listState.hidden = false;
    listState.textContent = 'Mengambil data Pemesanan dari database...';
    list.innerHTML = '';
    try {
      orders = await state.bridge.callRpc(RBC_RPC.DAFTAR_PEMESANAN, {
        p_proyek_id: state.activeProjectId
      }) || [];
      renderList();
    } catch (error) {
      listState.hidden = false;
      listState.textContent = error?.message || 'Data Pemesanan gagal dimuat.';
    } finally {
      $('orderRefresh').disabled = false;
      $('orderRefresh').textContent = 'Muat Ulang';
    }
  }

  $('orderRefresh')?.addEventListener('click', refresh);
  $('orderSearch')?.addEventListener('input', renderList);
  $('orderStatus')?.addEventListener('change', renderList);
  refresh();
}
