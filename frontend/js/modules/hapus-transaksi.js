import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

/** Isi konfirmasi: seluruh rantai yang ikut dibatalkan dan nilai yang kembali ke budget. */
export function deleteImpactHtml(impact) {
  const money = value => formatRupiah(Number(value) || 0);
  const items = impact.items || [];
  return `
    <p><strong>${esc(impact.nomor || 'Transaksi')}</strong> · ${items.length} item akan dihapus:</p>
    <ul class="delete-impact-items">${items.map(item => `<li>${esc(item.nama_item)} <small>${Number(item.qty || 0).toLocaleString('id-ID')} ${esc(item.satuan || '')} · ${esc(item.kategori || '-')}</small> <strong>${money(item.nilai)}</strong></li>`).join('')}</ul>
    <dl class="delete-impact-totals">
      <div><dt>Catatan QC dibatalkan</dt><dd>${Number(impact.jumlah_qc || 0)}</dd></div>
      <div><dt>Pembayaran dibatalkan</dt><dd>${Number(impact.jumlah_pembayaran || 0)} · ${money(impact.total_pembayaran)}</dd></div>
      <div><dt>Dikurangi dari Aktual</dt><dd>${money(impact.dari_aktual)}</dd></div>
      <div><dt>Dikurangi dari Komitmen</dt><dd>${money(impact.dari_komitmen)}</dd></div>
      ${Number(impact.sudah_dilepas) > 0 ? `<div><dt>Sudah kembali sebelumnya (retur/potong tagihan)</dt><dd>${money(impact.sudah_dilepas)}</dd></div>` : ''}
      <div class="delete-impact-total"><dt>Kembali ke sisa budget</dt><dd>${money(impact.total_kembali)}</dd></div>
    </dl>
    <p class="project-form-help">Pengajuannya juga dibatalkan. Riwayat tetap tersimpan di database, tetapi transaksi tidak dapat dipulihkan dari RBCost.</p>`;
}

function deleteTransactionError(error) {
  const message = error?.message || 'Transaksi gagal dihapus.';
  return /could not find the function|PGRST202/i.test(message)
    ? 'Fungsi hapus transaksi belum terpasang di database. Jalankan migration 20261231150000_fix_order_money_rules.sql.' : message;
}

/** Khusus Admin; hak akses tetap diperiksa di database. onDone dipanggil setelah berhasil. */
export async function openDeleteTransaction(state, pemesananId, onDone) {
  let impact;
  try {
    impact = await state.bridge.callRpc(RBC_RPC.DAMPAK_HAPUS_TRANSAKSI, { p_pemesanan_id: pemesananId });
    if (!impact?.pemesanan_id) throw new Error('Dampak penghapusan tidak dapat dibaca.');
  } catch (error) { showNotice(deleteTransactionError(error)); return; }

  document.getElementById('deleteTransactionDialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'deleteTransactionDialog';
  dialog.className = 'order-proof-delete-dialog';
  dialog.innerHTML = `<form class="order-proof-delete-content" novalidate>
    <div class="order-proof-delete-heading"><span class="order-proof-delete-symbol">!</span><div><h2>Hapus seluruh transaksi?</h2></div></div>
    <div class="delete-impact">${deleteImpactHtml(impact)}</div>
    <label class="project-field"><span>Alasan (wajib 3–500 karakter)</span><textarea name="reason" rows="2" maxlength="500" required></textarea></label>
    <p class="pr-reject-error" role="alert" hidden></p>
    <div class="order-proof-delete-actions"><button type="button" class="button secondary" data-cancel>Batal</button><button type="submit" class="button pr-button-danger">Hapus transaksi</button></div>
  </form>`;
  document.body.appendChild(dialog);

  const form = dialog.querySelector('form'), errorBox = dialog.querySelector('[role="alert"]'), submit = dialog.querySelector('[type="submit"]');
  const fail = message => { errorBox.textContent = message; errorBox.hidden = false; };
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const reason = form.elements.reason.value.trim();
    if (reason.length < 3) { fail('Alasan minimal 3 karakter.'); return; }
    submit.disabled = true; submit.textContent = 'Menghapus...'; errorBox.hidden = true;
    try {
      const result = await state.bridge.callRpc(RBC_RPC.HAPUS_TRANSAKSI, {
        p_pemesanan_id: pemesananId, p_alasan: reason, p_total_kembali: impact.total_kembali
      });
      if (result?.ok !== true) throw new Error('Penghapusan belum dapat dipastikan. Muat ulang untuk memeriksanya.');
      dialog.close();
      showNotice('Transaksi dihapus. ' + formatRupiah(Number(impact.total_kembali) || 0) + ' kembali ke sisa budget.');
      await onDone?.();
    } catch (error) {
      fail(deleteTransactionError(error));
      submit.disabled = false; submit.textContent = 'Hapus transaksi';
    }
  });
  dialog.showModal();
}
