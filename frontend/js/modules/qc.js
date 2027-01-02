import { esc, formatRupiah, showNotice, pageHead } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';
import { proofPanelHtml, bindProofPanel } from './bukti-preview.js';
import { openDeleteTransaction } from './hapus-transaksi.js';

const moneyQc = value => formatRupiah(Number(value) || 0);
const dateLabelQc = value => value ? new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)) : '-';
const QC_STATUS = { menunggu_review:['Menunggu review','wait'], disetujui:['Disetujui','closed'], dikembalikan:['Dikembalikan','rejected'], persetujuan_dibatalkan:['Persetujuan dibatalkan','cancelled'] };
const ISSUE_TYPE = { jumlah_kurang:'Jumlah kurang', spesifikasi:'Spesifikasi tidak sesuai', rusak:'Barang rusak', salah_barang:'Barang salah', lainnya:'Lainnya' };
const ISSUE_ACTION = { kirim_susulan:'Minta pengiriman susulan', penggantian:'Minta penggantian', retur:'Retur barang', potong_tagihan:'Potong tagihan', lainnya:'Lainnya' };
const ISSUE_QC_STATUS = { menunggu_vendor:['Menunggu vendor','wait'], dalam_proses:['Dalam proses','review'], selesai:['Selesai','closed'] };

/** Retur dan potong tagihan mengembalikan nilai ke sisa budget, jadi hanya Approver/Admin yang menyelesaikannya. */
export function releasesBudget(action) {
  return action === 'retur' || action === 'potong_tagihan';
}

export function renderQc(state) {
  return `
    ${pageHead({
      eyebrow: 'Penerimaan barang · Tahap 3', title: 'QC / Penerimaan Barang',
      sub: 'Catat barang yang datang dari Pemesanan yang sudah Closed. Nilai Aktual bertambah setelah Approver menyetujuinya.',
      actions: '<button type="button" class="button secondary" id="qcRefresh">Muat ulang</button>'
    })}
    <div class="stat-grid" id="qcSummary"></div>
    <section class="box">
      <div class="panel-head"><div><h2>Daftar Penerimaan</h2><p class="project-form-help">Hanya item Material yang masuk QC.</p></div></div>
      <div id="qcListState" class="project-empty" aria-live="polite">Memuat daftar QC...</div>
      <div id="qcList"></div>
    </section>`;
}

export function bindQc(state) {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.activeProjectId) return;
  const $ = id => document.getElementById(id);
  const list = $('qcList'), listState = $('qcListState'), summary = $('qcSummary');
  document.getElementById('qcDetailDialog')?.remove();
  const detailDialog = document.createElement('dialog');
  detailDialog.className = 'detail-dialog';
  detailDialog.id = 'qcDetailDialog';
  document.body.appendChild(detailDialog);
  const role = state.profile?.is_admin ? 'admin' : (state.activeRole || state.role);
  const canRecord = role === 'pemohon' || role === 'qc' || role === 'admin';
  const canReview = role === 'approver' || role === 'admin';
  let items = [];
  let activeItemId = null;

  const proofPanel = bindProofPanel(detailDialog, path => state.bridge.createSignedStorageUrl(path,300));
  const photoButton = f => '<button type="button" class="qc-photo" data-path="'+esc(f.storage_path)+'" data-mime="'+esc(f.mime_type||'image/*')+'" data-name="'+esc(f.nama_file)+'">'+esc(f.nama_file)+'</button>';

  function detailHtml(item) {
    const receipts=item.penerimaan||[], available=Number(item.qty_tersedia)||0;
    const receiptHtml=receipts.map(r=>{
        const [label,cls]=QC_STATUS[r.status]||['Tidak diketahui',''];
        const photos=(r.foto||[]).map(f=>photoButton(f)).join('');
        const actions=canReview&&r.status==='menunggu_review'?'<div class="qc-actions"><button type="button" class="button primary" data-qc-action="setujui" data-id="'+esc(r.id)+'">Setujui</button><button type="button" class="button secondary" data-qc-action="kembalikan" data-id="'+esc(r.id)+'">Kembalikan</button></div>':canReview&&r.status==='disetujui'?'<div class="qc-actions"><button type="button" class="button secondary" data-qc-action="batalkan_persetujuan" data-id="'+esc(r.id)+'">Batalkan Persetujuan</button></div>':'';
        return '<div class="qc-receipt"><div class="qc-receipt-top"><div><strong>'+Number(r.qty_diterima).toLocaleString('id-ID',{maximumFractionDigits:4})+' '+esc(item.satuan)+'</strong><small>'+esc(r.dicatat_oleh||'-')+' · '+dateLabelQc(r.dibuat_pada)+'</small></div><span class="tag '+cls+'">'+label+'</span></div>'+(r.catatan?'<p>'+esc(r.catatan)+'</p>':'')+(r.alasan_kembali?'<p class="qc-return-note">'+(r.status==='persetujuan_dibatalkan'?'Alasan pembatalan persetujuan: ':'Alasan dikembalikan: ')+esc(r.alasan_kembali)+'</p>':'')+'<div class="qc-photo-list">'+(photos||'<span class="pr-muted">Belum ada foto</span>')+'</div>'+actions+'</div>';
      }).join('');
    const form=canRecord&&available>0?'<form class="qc-record-form" data-item-id="'+esc(item.pemesanan_item_id)+'"><label class="project-field"><span>Jumlah diterima ('+esc(item.satuan)+')</span><input name="qty" type="number" placeholder="maks. '+available.toLocaleString('id-ID',{maximumFractionDigits:4})+'" min="0.0001" max="'+available+'" step="0.0001" required></label><label class="project-field"><span>Catatan (opsional)</span><textarea name="catatan" rows="1" maxlength="1000" placeholder="Kondisi barang..."></textarea></label><label class="project-field"><span>Foto penerimaan (minimal 1)</span><input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required></label><button type="submit" class="button primary">Simpan penerimaan</button><small class="pr-muted">JPG, PNG, WebP · maks. 10 MB per foto</small></form>':'';
    const history=receipts.length?'<div class="qc-history"><strong>Riwayat penerimaan ('+receipts.length+')</strong><div class="qc-receipts">'+receiptHtml+'</div></div>':'<p class="pr-muted qc-no-history">Belum ada riwayat penerimaan.</p>';
    const issues=item.ketidaksesuaian||[];
    const issueForm=canRecord&&available>0?'<form class="qc-issue-form" data-item-id="'+esc(item.pemesanan_item_id)+'"><strong>Catat ketidaksesuaian barang</strong><div class="qc-issue-fields"><label class="project-field"><span>Jumlah bermasalah ('+esc(item.satuan)+')</span><input name="qty" type="number" min="0.0001" max="'+available+'" step="0.0001" required></label><label class="project-field"><span>Jenis masalah</span><select name="jenis" required>'+Object.entries(ISSUE_TYPE).map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('')+'</select></label><label class="project-field"><span>Tindak lanjut</span><select name="tindak_lanjut" required><option value="">Pilih tindak lanjut</option>'+Object.entries(ISSUE_ACTION).map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('')+'</select></label></div><label class="project-field"><span>Catatan / detail ketidaksesuaian</span><textarea name="catatan" rows="2" minlength="3" maxlength="1000" placeholder="Contoh: 5 sak semen basah dan kemasan rusak..." required></textarea></label><label class="project-field"><span>Foto bukti (minimal 1)</span><input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required></label><button type="submit" class="button secondary">Simpan ketidaksesuaian</button><small class="pr-muted">Pengiriman susulan dan penggantian menahan jumlah ini sampai selesai. Retur dan potong tagihan mengeluarkannya dari pesanan, lalu nilainya kembali ke sisa budget setelah diselesaikan Approver.</small></form>':'';
    const issueHtml=issues.length?'<div class="qc-history"><strong>Ketidaksesuaian & tindak lanjut ('+issues.length+')</strong><div class="qc-receipts">'+issues.map(k=>{const [sl,sc]=ISSUE_QC_STATUS[k.status]||['Status tidak dikenal',''];const canUpdate=(canRecord||canReview)&&k.status!=='selesai';const canFinish=canUpdate&&(canReview||!releasesBudget(k.tindak_lanjut));return '<div class="qc-receipt"><div class="qc-receipt-top"><div><strong>'+Number(k.qty_bermasalah).toLocaleString('id-ID',{maximumFractionDigits:4})+' '+esc(item.satuan)+' · '+esc(ISSUE_TYPE[k.jenis]||k.jenis)+'</strong><small>'+esc(k.dicatat_oleh||'-')+' · '+dateLabelQc(k.dibuat_pada)+'</small></div><span class="tag '+sc+'">'+sl+'</span></div><p><b>Tindak lanjut:</b> '+esc(ISSUE_ACTION[k.tindak_lanjut]||k.tindak_lanjut)+'</p><p>'+esc(k.catatan)+'</p>'+(k.catatan_penyelesaian?'<p class="qc-return-note">Penyelesaian: '+esc(k.catatan_penyelesaian)+'</p>':'')+'<div class="qc-photo-list">'+(k.foto||[]).map(f=>photoButton(f)).join('')+'</div>'+(canUpdate?'<div class="qc-actions">'+(k.status==='menunggu_vendor'?'<button type="button" class="button secondary" data-issue-action="dalam_proses" data-id="'+esc(k.id)+'">Tandai dalam proses</button>':'')+(canFinish?'<button type="button" class="button primary" data-issue-action="selesai" data-release="'+(releasesBudget(k.tindak_lanjut)?'1':'')+'" data-id="'+esc(k.id)+'">Tandai selesai</button>':'<span class="pr-muted">Menunggu diselesaikan Approver.</span>')+'</div>':'')+'</div>';}).join('')+'</div></div>':'<p class="pr-muted qc-no-history">Belum ada catatan ketidaksesuaian.</p>';
    return '<div class="qc-detail-meta"><span>Harga aktual: '+moneyQc(item.harga_aktual)+' / '+esc(item.satuan)+'</span><span>Menjadi Aktual: '+moneyQc(item.nilai_aktual_diterapkan)+'</span>'+(Number(item.nilai_dilepas)>0?'<span>Kembali ke sisa budget: '+moneyQc(item.nilai_dilepas)+'</span>':'')+'</div>'+form+issueForm+history+issueHtml;
  }

  const qtyCell = value => value ? value.toLocaleString('id-ID',{maximumFractionDigits:4}) : '<span class="amount-zero">–</span>';

  function render() {
    const pending = items.reduce((n,i)=>n+(i.penerimaan||[]).filter(r=>r.status==='menunggu_review').length,0);
    const remaining = items.reduce((n,i)=>n+Number(i.qty_tersedia||0),0);
    summary.innerHTML = `<div><span>Item perlu QC</span><strong>${items.length}</strong></div><div><span>Menunggu review</span><strong>${pending}</strong></div><div><span>Jumlah belum dicatat</span><strong>${remaining.toLocaleString('id-ID',{maximumFractionDigits:4})}</strong></div>`;
    if (!items.length) { list.innerHTML=''; listState.hidden=false; listState.textContent='Belum ada item QC. Item muncul setelah Pemesanan berstatus Closed.'; return; }
    listState.hidden=true;
    list.innerHTML = '<div class="table-wrap"><table class="data-table qc-table"><thead><tr><th>Item</th><th class="num">Pesanan</th><th class="num">Disetujui</th><th class="num">Menunggu</th><th class="num">Sisa</th><th>Status</th><th class="cell-action">Aksi</th></tr></thead><tbody>' + items.map((item,index) => {
      const receipts=item.penerimaan||[], ordered=Number(item.qty_pesanan)||0, approved=Number(item.qty_disetujui)||0, pendingQty=Number(item.qty_menunggu)||0, available=Number(item.qty_tersedia)||0;
      const pct=ordered?Math.min(100,approved/ordered*100):0;
      const openIssue=(item.ketidaksesuaian||[]).some(k=>k.status!=='selesai');
      const [statusLabel,statusClass]=pendingQty<=0&&openIssue&&available<=0?['Menunggu tindak lanjut','wait']:available<=0&&pendingQty<=0?['Selesai','closed']:pendingQty>0?['Menunggu review','wait']:['Perlu penerimaan','review'];
      
      return '<tr><td class="qc-material-cell"><strong>'+esc(item.nama_item)+'</strong><small>'+esc(item.nomor_pengajuan||'Pemesanan')+' · '+esc(item.kategori_nama)+'</small><div class="qc-mini-progress"><span style="width:'+pct+'%"></span></div></td><td class="num">'+ordered.toLocaleString('id-ID',{maximumFractionDigits:4})+' <span class="unit">'+esc(item.satuan)+'</span></td><td class="num">'+qtyCell(approved)+'</td><td class="num">'+qtyCell(pendingQty)+'</td><td class="num"><strong>'+qtyCell(available)+'</strong></td><td><span class="tag '+statusClass+'">'+statusLabel+'</span></td><td class="cell-action"><button type="button" class="button secondary qc-detail-open" data-qc-detail="'+index+'">Detail</button>'+(role==='admin'?' <button type="button" class="button secondary danger-text" data-qc-delete="'+index+'">Hapus transaksi</button>':'')+'</td></tr>';
    }).join('')+'</tbody></table></div>';
  }

  async function refresh(silent = false) {
    if (!silent) { listState.hidden=false; listState.textContent='Memuat daftar QC...'; }
    try { items=await state.bridge.callRpc(RBC_RPC.DAFTAR_QC,{p_proyek_id:state.activeProjectId})||[]; render(); if(detailDialog.open&&activeItemId){const current=items.find(x=>x.pemesanan_item_id===activeItemId);const content=detailDialog.querySelector('.detail-body');if(current&&content){content.innerHTML=detailHtml(current);proofPanel.sync();}} }
    catch(error){ list.innerHTML=''; listState.hidden=false; listState.textContent=error?.message||'Daftar QC gagal dimuat.'; }
  }

  state.refreshActiveModule = () => refresh(true);

  async function uploadPhotos(receiptId, files) {
    const failures=[];
    for(const file of files){
      let path='';
      try {
        const safe=file.name.replace(/[^A-Za-z0-9._-]/g,'_').slice(-100)||'foto';
        path=state.activeProjectId+'/qc/'+receiptId+'/'+crypto.randomUUID()+'-'+safe;
        await state.bridge.uploadStorage(path,file);
        await state.bridge.callRpc(RBC_RPC.CATAT_FOTO_PENERIMAAN_QC,{p_penerimaan_qc_id:receiptId,p_nama_file:file.name.slice(0,255),p_mime_type:file.type,p_ukuran_byte:file.size,p_storage_path:path});
      } catch(error) { if(path){try{await state.bridge.removeStorage(path)}catch{}} failures.push(file.name+': '+(error?.message||'gagal')); }
    }
    return failures;
  }

  detailDialog.addEventListener('click',event=>{ if(event.target===detailDialog || event.target.closest('[data-qc-close]')) detailDialog.close(); });
  list.addEventListener('click',event=>{
    const remover=event.target.closest('[data-qc-delete]');
    if(remover){const target=items[Number(remover.dataset.qcDelete)];if(target)openDeleteTransaction(state,target.pemesanan_id,()=>refresh());return;}
    const opener=event.target.closest('[data-qc-detail]');
    if(!opener)return;
    const item=items[Number(opener.dataset.qcDetail)];
    if(!item)return;
    activeItemId=item.pemesanan_item_id;
    detailDialog.innerHTML='<div class="detail-shell"><header class="detail-head"><div><div class="eyebrow">Detail penerimaan</div><h2>'+esc(item.nama_item)+'</h2><p>'+esc(item.nomor_pengajuan||'Pemesanan')+' · '+esc(item.kategori_nama)+'</p></div><button type="button" class="button secondary" data-qc-close>Tutup</button></header><div class="order-detail-workspace"><div class="detail-body order-detail-content-pane">'+detailHtml(item)+'</div>'+proofPanelHtml()+'</div></div>';
    detailDialog.showModal();
  });
  detailDialog.addEventListener('submit',async event=>{
    const issueForm=event.target.closest('.qc-issue-form');
    if(issueForm){event.preventDefault();const submit=issueForm.querySelector('button[type="submit"]'),files=Array.from(issueForm.elements.photos.files||[]);if(!files.length||files.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>10485760)){showNotice('Minimal satu foto JPG, PNG, atau WebP maksimal 10 MB wajib dilampirkan.');return;}submit.disabled=true;try{const result=await state.bridge.callRpc(RBC_RPC.CATAT_KETIDAKSESUAIAN_QC,{p_pemesanan_item_id:issueForm.dataset.itemId,p_qty_bermasalah:Number(issueForm.elements.qty.value),p_jenis:issueForm.elements.jenis.value,p_tindak_lanjut:issueForm.elements.tindak_lanjut.value,p_catatan:issueForm.elements.catatan.value.trim()});const failures=[];for(const file of files){let path='';try{const safe=file.name.replace(/[^A-Za-z0-9._-]/g,'_').slice(-100)||'foto';path=state.activeProjectId+'/qc-discrepancy/'+result.id+'/'+crypto.randomUUID()+'-'+safe;await state.bridge.uploadStorage(path,file);await state.bridge.callRpc(RBC_RPC.CATAT_FOTO_KETIDAKSESUAIAN_QC,{p_ketidaksesuaian_id:result.id,p_nama_file:file.name.slice(0,255),p_mime_type:file.type,p_ukuran_byte:file.size,p_storage_path:path});}catch(error){if(path){try{await state.bridge.removeStorage(path)}catch{}}failures.push(file.name);}}showNotice(failures.length?'Ketidaksesuaian tersimpan, tetapi ada foto gagal diunggah: '+failures.slice(0,2).join(', '):'Ketidaksesuaian dan foto bukti berhasil disimpan.');await refresh();}catch(error){showNotice(error?.message||'Ketidaksesuaian gagal disimpan.');submit.disabled=false;}return;}
    const form=event.target.closest('.qc-record-form'); if(!form)return; event.preventDefault();
    const submit=form.querySelector('button[type="submit"]'), qty=Number(form.elements.qty.value), files=Array.from(form.elements.photos.files||[]);
    if(!Number.isFinite(qty)||qty<=0||!files.length){showNotice('Jumlah dan minimal satu foto wajib diisi.');return;}
    if(files.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>10485760)){showNotice('Foto harus JPG, PNG, WebP dan maksimal 10 MB per file.');return;}
    submit.disabled=true; submit.textContent='Menyimpan...';
    try {
      const result=await state.bridge.callRpc(RBC_RPC.CATAT_PENERIMAAN_QC,{p_pemesanan_item_id:form.dataset.itemId,p_qty_diterima:qty,p_catatan:form.elements.catatan.value.trim()});
      const failures=await uploadPhotos(result.id,files);
      showNotice(failures.length?'Penerimaan tercatat, tetapi sebagian foto gagal: '+failures.slice(0,2).join(' | '):'Penerimaan dan foto berhasil dicatat. Menunggu review Approver.');
      await refresh();
    } catch(error){showNotice(error?.message||'Penerimaan gagal disimpan.');}
    finally{submit.disabled=false;submit.textContent='Simpan penerimaan';}
  });

  detailDialog.addEventListener('click',async event=>{
    const issueAction=event.target.closest('[data-issue-action]');
    if(issueAction){const status=issueAction.dataset.issueAction;const note=status==='selesai'?window.prompt('Catatan penyelesaian (minimal 3 karakter):'):'';if(status==='selesai'&&(note===null||note.trim().length<3))return;if(status==='selesai'&&issueAction.dataset.release&&!window.confirm('Nilai barang ini akan kembali ke sisa budget dan jumlahnya tidak bisa diterima lagi. Pastikan vendor sudah memotong tagihan atau mengembalikan uangnya. Lanjutkan?'))return;issueAction.disabled=true;try{const result=await state.bridge.callRpc(RBC_RPC.PERBARUI_KETIDAKSESUAIAN_QC,{p_ketidaksesuaian_id:issueAction.dataset.id,p_status:status,p_catatan_penyelesaian:note||''});showNotice(Number(result?.nilai_dilepas)>0?'Selesai. '+moneyQc(result.nilai_dilepas)+' kembali ke sisa budget.':status==='selesai'?'Tindak lanjut ditandai selesai.':'Status tindak lanjut diperbarui.');await refresh();}catch(error){showNotice(error?.message||'Status tindak lanjut gagal diperbarui.');issueAction.disabled=false;}return;}
    const action=event.target.closest('[data-qc-action]');
    if(action&&canReview){
      const actionType=action.dataset.qcAction;
      const returned=actionType==='kembalikan', cancelling=actionType==='batalkan_persetujuan';
      const note=(returned||cancelling)?window.prompt(cancelling?'Alasan pembatalan persetujuan (minimal 3 karakter):':'Alasan pengembalian (minimal 3 karakter):'):'';
      if((returned||cancelling)&&(note===null||note.trim().length<3))return;
      if(actionType==='setujui'&&!window.confirm('Setujui penerimaan ini? Nilainya akan dipindahkan dari Komitmen ke Aktual.'))return;
      if(cancelling&&!window.confirm('Batalkan persetujuan ini? Nilai akan dikembalikan dari Aktual ke Komitmen.'))return;
      action.disabled=true;
      try{
        await state.bridge.callRpc(RBC_RPC.PUTUSKAN_PENERIMAAN_QC,{p_penerimaan_qc_id:action.dataset.id,p_aksi:actionType,p_catatan:note||''});
        showNotice(returned?'Penerimaan dikembalikan ke QC.':cancelling?'Persetujuan dibatalkan. Nilai dikembalikan ke Komitmen.':'Penerimaan disetujui. Nilai Aktual diperbarui.'); await refresh();
      }catch(error){showNotice(error?.message||'Keputusan QC gagal disimpan.');action.disabled=false;}
      return;
    }
    const photo=event.target.closest('.qc-photo');
    if(photo)proofPanel.open(photo);
  });
  $('qcRefresh')?.addEventListener('click',refresh);
  refresh();
}
