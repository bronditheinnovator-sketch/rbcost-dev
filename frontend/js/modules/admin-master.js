import { esc, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

const PRODUCT_TYPES = new Set(['material', 'subkon_qc', 'upah', 'subkon_pm']);

function parseCsvText(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const delimiter = [';', ',', '\t'].sort((a, b) =>
    firstLine.split(b).length - firstLine.split(a).length
  )[0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '"' && quoted && source[i + 1] === '"') { cell += '"'; i += 1; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { row.push(cell); cell = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some(value => String(value).trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(value => String(value).trim())) rows.push(row);
  return rows;
}

function normalizeHeader(value) {
  return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function parseImportPrice(value) {
  if (typeof value === 'number') return value;
  let raw = String(value ?? '').trim().replace(/[^0-9,.-]/g, '');
  if (!raw) return 0;
  if (raw.includes('.') && raw.includes(',')) raw = raw.replace(/\./g, '').replace(',', '.');
  else if (raw.includes(',')) {
    raw = /,\d{3}$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.');
  } else if ((raw.match(/\./g) || []).length > 1) raw = raw.replace(/\./g, '');
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function inferProductType(row) {
  const explicit = String(row.jenis_item || '').trim().toLowerCase().replace(/[ -]+/g, '_');
  if (PRODUCT_TYPES.has(explicit)) return explicit;
  const group = (row.kelompok + ' ' + row.subkelompok).toLowerCase();
  if (group.includes('upah')) return 'upah';
  if (group.includes('subkon') && (group.includes('pm') || group.includes('purlog'))) return 'subkon_pm';
  if (group.includes('subkon')) return 'subkon_qc';
  return 'material';
}

function normalizeProductCsv(rows) {
  if (rows.length < 2) throw new Error('File CSV belum berisi baris item.');
  const aliases = {
    kode: ['kode', 'kodeitem', 'kodeproduk', 'productcode', 'sku', 'itemcode'],
    nama: ['nama', 'namaitem', 'namaproduk', 'namabarang', 'productname', 'itemname'],
    satuan: ['satuan', 'unit', 'uom'],
    kelompok: ['kelompok', 'lv1', 'group', 'kategoriutama'],
    subkelompok: ['subkelompok', 'lv2', 'subgroup', 'subkategori'],
    jenis_item: ['jenisitem', 'tipeitem', 'itemtype', 'jenis'],
    harga_referensi: ['hargareferensi', 'hargasatuan', 'harga', 'price', 'unitprice'],
    aktif: ['aktif', 'status', 'active'],
    sumber_id: ['sumberid', 'notionid', 'pageid', 'idnotion']
  };
  const headers = rows[0].map(normalizeHeader);
  const indexes = Object.fromEntries(Object.entries(aliases).map(([key, values]) => [
    key, headers.findIndex(header => values.includes(header))
  ]));
  for (const key of ['kode', 'nama', 'satuan', 'kelompok']) {
    if (indexes[key] < 0) throw new Error('Kolom wajib tidak ditemukan: ' + key + '. Periksa header CSV atau gunakan template.');
  }
  return rows.slice(1).map((cells, index) => {
    const get = key => indexes[key] < 0 ? '' : String(cells[indexes[key]] ?? '').trim();
    const rawType = get('jenis_item');
    const price = parseImportPrice(get('harga_referensi'));
    const activeRaw = get('aktif').toLowerCase();
    const row = {
      kode: get('kode'), nama: get('nama'), satuan: get('satuan'),
      kelompok: get('kelompok'), subkelompok: indexes.subkelompok < 0 ? null : get('subkelompok'),
      jenis_item: rawType, harga_referensi: price,
      aktif: indexes.aktif < 0 ? null : !['false', '0', 'tidak', 'nonaktif', 'inactive'].includes(activeRaw),
      sumber_id: indexes.sumber_id < 0 ? null : get('sumber_id'), _line: index + 2
    };
    row.jenis_item = inferProductType(row);
    const errors = [];
    for (const key of ['kode', 'nama', 'satuan', 'kelompok']) if (!row[key]) errors.push(key + ' wajib diisi');
    if (price !== null && (!Number.isFinite(price) || price < 0)) errors.push('harga referensi tidak valid');
    if (rawType && !PRODUCT_TYPES.has(rawType.toLowerCase().replace(/[ -]+/g, '_'))) errors.push('jenis_item tidak valid');
    row._errors = errors;
    return row;
  });
}

/**
 * Modul Admin & Master Data:
 * - Manajemen proyek
 * - Penetapan dan aktivasi peran pengguna per proyek
 */
export function renderAdminMaster(state) {
  if (!state.profile?.is_admin) {
    return `
      <div class="eyebrow">Pengaturan &amp; Master Data</div>
      <h1>Akses Admin diperlukan</h1>
      <div class="box"><p>Akun ini tidak memiliki hak untuk mengelola proyek.</p></div>
    `;
  }

  const projects = Array.isArray(state.profile.proyek) ? state.profile.proyek : [];
  const projectOptions = projects.map((project) => `
    <option value="${esc(project.id)}">${esc(project.kode)} — ${esc(project.nama)}</option>
  `).join('');

  return `
    <div class="eyebrow">Pengaturan &amp; Master Data · Admin</div>
    <h1>Manajemen Proyek <span class="tag">Khusus Admin</span></h1>
    <p class="sub">Kelola data proyek dan atur pengguna yang dapat mengakses setiap proyek.</p>

    <section class="box project-form-box">
      <h2 id="projectFormTitle">Tambah Proyek</h2>
      <form id="projectForm" novalidate>
        <input type="hidden" id="projectId" value="">
        <div class="project-form-grid">
          <label class="project-field" for="projectCode">
            <span>Kode proyek</span>
            <input id="projectCode" name="kode" maxlength="40" required autocomplete="off" placeholder="Contoh: 113">
          </label>
          <label class="project-field" for="projectName">
            <span>Nama proyek</span>
            <input id="projectName" name="nama" maxlength="160" required autocomplete="off" placeholder="Contoh: Ciwaruga">
          </label>
        </div>
        <div class="project-form-actions">
          <button class="button primary" id="saveProjectButton" type="submit">Simpan Proyek</button>
          <button class="button secondary" id="cancelProjectEdit" type="button" hidden>Batal Edit</button>
        </div>
        <p class="project-form-help">Kode dan nama wajib diisi. Kode proyek harus unik.</p>
      </form>
    </section>

    <section class="box project-list-box">
      <div class="project-list-heading">
        <div>
          <h2>Daftar Proyek</h2>
          <p class="project-form-help">Menampilkan proyek aktif yang dikembalikan oleh RPC sesi Admin.</p>
        </div>
        <span class="tag">${projects.length} proyek</span>
      </div>
      ${projects.length ? `
        <div class="project-table-wrap">
          <table class="project-table">
            <thead><tr><th>Kode</th><th>Nama Proyek</th><th>Aksi</th></tr></thead>
            <tbody>
              ${projects.map((project) => `
                <tr>
                  <td><strong>${esc(project.kode)}</strong></td>
                  <td>${esc(project.nama)}</td>
                  <td><button type="button" class="button secondary project-edit-button" data-project-id="${esc(project.id)}">Edit</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : '<p class="project-empty">Belum ada proyek. Gunakan formulir di atas untuk membuat proyek pertama.</p>'}
    </section>


    <section class="box project-list-box master-product-box">
      <div class="project-list-heading">
        <div><h2>Master Item / Produk</h2><p class="project-form-help">Impor katalog item dari CSV. Data dicocokkan berdasarkan kode item; kode yang sudah ada akan diperbarui, bukan digandakan.</p></div>
        <span class="tag" id="masterProductCount">Memuat...</span>
      </div>
      <div class="master-import-toolbar">
        <label class="project-field" for="masterProductFile"><span>Pilih file CSV</span><input id="masterProductFile" type="file" accept=".csv,text/csv"></label>
        <div class="master-import-actions">
          <button type="button" class="button secondary" id="masterProductTemplate">Unduh template CSV</button>
          <button type="button" class="button secondary" id="masterProductRefresh">Muat ulang</button>
        </div>
      </div>
      <p class="project-form-help">Kolom minimal: kode, nama, satuan, kelompok. Kolom lain: subkelompok, jenis_item, harga_referensi, aktif, sumber_id. Maksimal 500 baris per impor.</p>
      <div id="masterImportStatus" class="master-import-status" aria-live="polite">Belum ada file dipilih.</div>
      <div id="masterImportPreview" class="master-import-preview" hidden></div>
      <div class="project-form-actions" id="masterImportActions" hidden>
        <button type="button" class="button primary" id="masterProductImport" disabled>Impor item valid</button>
        <button type="button" class="button secondary" id="masterProductCancel">Batal</button>
      </div>
      <div class="master-product-list-head">
        <h3>Daftar item tersimpan</h3>
        <input id="masterProductSearch" type="search" placeholder="Cari kode, nama, atau kelompok..." aria-label="Cari master item">
      </div>
      <div class="project-table-wrap">
        <table class="project-table master-product-table">
          <thead><tr><th>Kode</th><th>Nama item</th><th>Kelompok</th><th>Jenis</th><th>Satuan</th><th>Harga referensi</th><th>Status</th></tr></thead>
          <tbody id="masterProductRows"><tr><td colspan="7" class="access-empty">Memuat master item...</td></tr></tbody>
        </table>
      </div>
    </section>

    <section class="box project-list-box access-box">
      <h2>Akses Pengguna per Proyek</h2>
      <p class="project-form-help">Daftarkan email pengguna sebelum atau sesudah login Google. Jika belum pernah login, akses akan berstatus menunggu hingga pengguna masuk dengan email Google yang sama dan terverifikasi.</p>
      <label class="project-field access-project-field" for="accessProjectSelect">
        <span>Pilih proyek</span>
        <select id="accessProjectSelect" ${projects.length ? '' : 'disabled'}>
          ${projectOptions || '<option value="">Belum ada proyek</option>'}
        </select>
      </label>

      <form id="accessForm" class="access-form" novalidate>
        <div class="access-form-grid">
          <label class="project-field" for="accessEmail">
            <span>Email akun Google</span>
            <input id="accessEmail" type="email" maxlength="254" required autocomplete="off" placeholder="nama@perusahaan.com">
          </label>
          <label class="project-field" for="accessName">
            <span>Nama pengguna</span>
            <input id="accessName" maxlength="120" autocomplete="off" placeholder="Nama lengkap">
          </label>
          <label class="project-field" for="accessRole">
            <span>Peran proyek</span>
            <select id="accessRole" required>
              <option value="pemohon">Pemohon</option>
              <option value="approver">Approver</option>
              <option value="qc">QC</option>
            </select>
          </label>
        </div>
        <div class="project-form-actions">
          <button class="button primary" id="saveAccessButton" type="submit" ${projects.length ? '' : 'disabled'}>Simpan Akses</button>
        </div>
        <p class="project-form-help">Jika satu orang memiliki lebih dari satu tanggung jawab, tambahkan peran lainnya secara terpisah.</p>
      </form>

      <div class="access-list-heading">
        <h3>Daftar akses</h3>
        <span id="accessLoadState" class="project-form-help" aria-live="polite">${projects.length ? 'Memuat daftar akses...' : 'Pilih atau buat proyek terlebih dahulu.'}</span>
      </div>
      <div class="project-table-wrap">
        <table class="project-table access-table">
          <thead><tr><th>Pengguna</th><th>Peran</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody id="accessTableBody">
            <tr><td colspan="4" class="access-empty">Pilih proyek untuk melihat daftar akses.</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

export function bindAdminMaster(state) {
  const form = document.getElementById('projectForm');
  if (!form || !state.profile?.is_admin) return;

  const codeInput = document.getElementById('projectCode');
  const nameInput = document.getElementById('projectName');
  const idInput = document.getElementById('projectId');
  const saveButton = document.getElementById('saveProjectButton');
  const cancelButton = document.getElementById('cancelProjectEdit');
  const title = document.getElementById('projectFormTitle');
  const projects = Array.isArray(state.profile.proyek) ? state.profile.proyek : [];

  function resetProjectForm() {
    form.reset();
    idInput.value = '';
    title.textContent = 'Tambah Proyek';
    saveButton.textContent = 'Simpan Proyek';
    cancelButton.hidden = true;
  }

  document.querySelectorAll('.project-edit-button').forEach((button) => {
    button.addEventListener('click', () => {
      const project = projects.find((item) => item.id === button.dataset.projectId);
      if (!project) return;
      idInput.value = project.id;
      codeInput.value = project.kode || '';
      nameInput.value = project.nama || '';
      title.textContent = 'Edit Proyek';
      saveButton.textContent = 'Simpan Perubahan';
      cancelButton.hidden = false;
      codeInput.focus();
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });

  cancelButton.addEventListener('click', resetProjectForm);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const kode = codeInput.value.trim();
    const nama = nameInput.value.trim();
    const id = idInput.value.trim();

    if (!kode || !nama) {
      showNotice('Kode dan nama proyek wajib diisi.');
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent = 'Menyimpan...';
    try {
      await state.bridge.callRpc(RBC_RPC.SIMPAN_PROYEK, {
        p_kode: kode, p_nama: nama, p_id: id || null
      });
      showNotice(id ? 'Perubahan proyek berhasil disimpan.' : 'Proyek baru berhasil dibuat.');
      if (typeof state.refreshProfile === 'function') await state.refreshProfile();
      else window.location.reload();
    } catch (error) {
      showNotice(error?.message || 'Gagal menyimpan proyek.');
      saveButton.disabled = false;
      saveButton.textContent = id ? 'Simpan Perubahan' : 'Simpan Proyek';
    }
  });

  const accessProject = document.getElementById('accessProjectSelect');
  const accessForm = document.getElementById('accessForm');
  const accessEmail = document.getElementById('accessEmail');
  const accessName = document.getElementById('accessName');
  const accessRole = document.getElementById('accessRole');
  const saveAccessButton = document.getElementById('saveAccessButton');
  const accessTableBody = document.getElementById('accessTableBody');
  const accessLoadState = document.getElementById('accessLoadState');

  async function loadAccessRows() {
    const projectId = accessProject?.value;
    if (!projectId || !accessTableBody) return;

    accessLoadState.textContent = 'Memuat daftar akses...';
    accessTableBody.innerHTML = '<tr><td colspan="4" class="access-empty">Sedang mengambil data...</td></tr>';
    try {
      const rows = await state.bridge.callRpc(RBC_RPC.DAFTAR_AKSES_PROYEK, {
        p_proyek_id: projectId
      });
      accessTableBody.innerHTML = Array.isArray(rows) && rows.length
        ? rows.map((row) => `
            <tr>
              <td><strong>${esc(row.nama || row.email)}</strong><span class="access-email">${esc(row.email)}</span></td>
              <td>${esc(row.peran)}</td>
              <td><span class="tag ${row.aktif ? '' : 'wait'}">${row.aktif ? (row.status || 'Aktif') : 'Nonaktif'}</span></td>
              <td><button type="button" class="button secondary access-toggle-button" data-email="${esc(row.email)}" data-name="${esc(row.nama || '')}" data-role="${esc(row.peran)}" data-active="${row.aktif ? 'true' : 'false'}">${row.aktif ? 'Nonaktifkan' : 'Aktifkan'}</button></td>
            </tr>
          `).join('')
        : '<tr><td colspan="4" class="access-empty">Belum ada pengguna yang ditugaskan ke proyek ini.</td></tr>';
      accessLoadState.textContent = `${Array.isArray(rows) ? rows.length : 0} penetapan peran`;
    } catch (error) {
      accessTableBody.innerHTML = '<tr><td colspan="4" class="access-empty">Daftar akses gagal dimuat.</td></tr>';
      accessLoadState.textContent = error?.message || 'Gagal memuat daftar akses.';
    }
  }

  accessProject?.addEventListener('change', loadAccessRows);

  accessForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const projectId = accessProject?.value;
    const email = accessEmail.value.trim().toLowerCase();
    const nama = accessName.value.trim();
    const peran = accessRole.value;

    if (!projectId || !email) {
      showNotice('Pilih proyek dan isi email pengguna.');
      return;
    }

    saveAccessButton.disabled = true;
    saveAccessButton.textContent = 'Menyimpan...';
    try {
      await state.bridge.callRpc(RBC_RPC.SIMPAN_AKSES_PROYEK, {
        p_proyek_id: projectId,
        p_email: email,
        p_nama: nama,
        p_peran: peran,
        p_aktif: true
      });
      showNotice('Akses pengguna berhasil disimpan.');
      accessForm.reset();
      await loadAccessRows();
    } catch (error) {
      showNotice(error?.message || 'Gagal menyimpan akses pengguna.');
    } finally {
      saveAccessButton.disabled = false;
      saveAccessButton.textContent = 'Simpan Akses';
    }
  });

  accessTableBody?.addEventListener('click', async (event) => {
    const button = event.target.closest('.access-toggle-button');
    if (!button) return;

    const nextActive = button.dataset.active !== 'true';
    button.disabled = true;
    button.textContent = 'Menyimpan...';
    try {
      await state.bridge.callRpc(RBC_RPC.SIMPAN_AKSES_PROYEK, {
        p_proyek_id: accessProject.value,
        p_email: button.dataset.email,
        p_nama: button.dataset.name || '',
        p_peran: button.dataset.role,
        p_aktif: nextActive
      });
      showNotice(nextActive ? 'Akses pengguna diaktifkan.' : 'Akses pengguna dinonaktifkan.');
      await loadAccessRows();
    } catch (error) {
      showNotice(error?.message || 'Gagal mengubah status akses.');
      button.disabled = false;
      button.textContent = nextActive ? 'Aktifkan' : 'Nonaktifkan';
    }
  });

  if (projects.length) loadAccessRows();

  // Master item import and catalog
  const productFile = document.getElementById('masterProductFile');
  const importStatus = document.getElementById('masterImportStatus');
  const importPreview = document.getElementById('masterImportPreview');
  const importActions = document.getElementById('masterImportActions');
  const importButton = document.getElementById('masterProductImport');
  const productRows = document.getElementById('masterProductRows');
  const productCount = document.getElementById('masterProductCount');
  const productSearch = document.getElementById('masterProductSearch');
  let stagedProducts = [];

  function clearProductImport(message = 'Belum ada file dipilih.') {
    stagedProducts = [];
    if (productFile) productFile.value = '';
    importStatus.textContent = message;
    importPreview.hidden = true;
    importPreview.innerHTML = '';
    importActions.hidden = true;
    importButton.disabled = true;
  }

  function renderProductPreview() {
    const valid = stagedProducts.filter(item => item._errors.length === 0);
    const invalid = stagedProducts.length - valid.length;
    const duplicates = new Set();
    const seen = new Set();
    for (const item of stagedProducts) {
      const key = item.kode.toLowerCase();
      if (key && seen.has(key)) duplicates.add(key);
      if (key) seen.add(key);
    }
    for (const item of stagedProducts) if (duplicates.has(item.kode.toLowerCase())) item._errors.push('kode duplikat di file');
    const finalValid = stagedProducts.filter(item => item._errors.length === 0);
    importStatus.textContent = `${stagedProducts.length} baris terbaca · ${finalValid.length} valid · ${stagedProducts.length - finalValid.length} perlu diperbaiki`;
    importPreview.innerHTML = `
      <div class="master-preview-summary"><strong>${finalValid.length} item siap diimpor</strong><span>${stagedProducts.length - finalValid.length} baris dilewati karena validasi</span></div>
      <div class="project-table-wrap"><table class="project-table"><thead><tr><th>Baris</th><th>Kode / Nama</th><th>Kelompok</th><th>Jenis</th><th>Satuan</th><th>Harga</th><th>Validasi</th></tr></thead><tbody>
      ${stagedProducts.slice(0, 100).map(item => `<tr class="${item._errors.length ? 'master-row-invalid' : ''}"><td>${item._line}</td><td><strong>${esc(item.kode || '-')}</strong><small>${esc(item.nama || '-')}</small></td><td>${esc(item.kelompok || '-') }<small>${esc(item.subkelompok || '')}</small></td><td>${esc(item.jenis_item)}</td><td>${esc(item.satuan || '-')}</td><td>${item.harga_referensi !== null && Number.isFinite(item.harga_referensi) ? 'Rp ' + Math.round(item.harga_referensi).toLocaleString('id-ID') : '-'}</td><td>${item._errors.length ? '<span class="tag rejected">' + esc(item._errors.join(', ')) + '</span>' : '<span class="tag closed">Valid</span>'}</td></tr>`).join('')}
      </tbody></table></div>${stagedProducts.length > 100 ? '<p class="project-form-help">Preview menampilkan 100 baris pertama.</p>' : ''}
    `;
    importPreview.hidden = false;
    importActions.hidden = false;
    importButton.disabled = finalValid.length === 0 || stagedProducts.length > 500;
    importButton.textContent = `Impor ${finalValid.length} item valid`;
    if (stagedProducts.length > 500) {
      importButton.disabled = true;
      importStatus.textContent += ' · Batas maksimal 500 baris';
    }
  }

  async function loadProducts() {
    productRows.innerHTML = '<tr><td colspan="7" class="access-empty">Memuat master item...</td></tr>';
    try {
      const rows = await state.bridge.callRpc(RBC_RPC.DAFTAR_PRODUK_ADMIN, { p_cari: productSearch.value.trim() });
      const items = Array.isArray(rows) ? rows : [];
      productCount.textContent = items.length + ' item';
      productRows.innerHTML = items.length ? items.map(item => `
        <tr><td><strong>${esc(item.kode)}</strong><small>${esc(item.sumber || 'manual')}</small></td>
        <td>${esc(item.nama)}</td><td>${esc(item.kelompok)}<small>${esc(item.subkelompok || '')}</small></td>
        <td>${esc(item.jenis_item)}</td><td>${esc(item.satuan)}</td>
        <td>Rp ${Math.round(Number(item.harga_referensi) || 0).toLocaleString('id-ID')}</td>
        <td><span class="tag ${item.aktif ? 'closed' : 'wait'}">${item.aktif ? 'Aktif' : 'Nonaktif'}</span></td></tr>
      `).join('') : '<tr><td colspan="7" class="access-empty">Belum ada master item.</td></tr>';
    } catch (error) {
      productCount.textContent = 'Gagal memuat';
      productRows.innerHTML = '<tr><td colspan="7" class="access-empty">' + esc(error?.message || 'Gagal memuat master item.') + '</td></tr>';
    }
  }

  productFile?.addEventListener('change', async () => {
    const file = productFile.files?.[0];
    if (!file) return clearProductImport();
    try {
      const text = await file.text();
      stagedProducts = normalizeProductCsv(parseCsvText(text));
      renderProductPreview();
    } catch (error) {
      clearProductImport(error?.message || 'File CSV tidak dapat dibaca.');
      showNotice(error?.message || 'File CSV tidak dapat dibaca.');
    }
  });

  document.getElementById('masterProductTemplate')?.addEventListener('click', () => {
    const csv = '\uFEFFkode,nama,satuan,kelompok,subkelompok,jenis_item,harga_referensi,aktif,sumber_id\r\nMAT-001,Semen Portland 50 kg,sak,MATERIAL,Beton & Semen,material,75000,true,\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'template-master-item-rbcost.csv'; link.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('masterProductCancel')?.addEventListener('click', () => clearProductImport());
  document.getElementById('masterProductRefresh')?.addEventListener('click', loadProducts);
  productSearch?.addEventListener('input', () => {
    window.clearTimeout(productSearch._searchTimer);
    productSearch._searchTimer = window.setTimeout(loadProducts, 250);
  });

  importButton?.addEventListener('click', async () => {
    const items = stagedProducts.filter(item => item._errors.length === 0).map(({ _errors, _line, ...item }) => item);
    if (!items.length) return;
    importButton.disabled = true;
    importButton.textContent = 'Mengimpor...';
    try {
      const result = await state.bridge.callRpc(RBC_RPC.IMPORT_PRODUK, {
        p_produk: items, p_sumber: 'csv'
      });
      showNotice(`Import selesai: ${result?.baru ?? 0} item baru, ${result?.diperbarui ?? 0} item diperbarui.`);
      clearProductImport('Import berhasil. Pilih file berikutnya atau muat ulang daftar.');
      await loadProducts();
    } catch (error) {
      showNotice(error?.message || 'Import master item gagal.');
      importButton.disabled = false;
      renderProductPreview();
    }
  });

  loadProducts();

}
