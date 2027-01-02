import { esc, formatRupiah, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

/** Alasan proyek belum bisa dinonaktifkan. Kosong jika sudah bisa. */
export function projectBlockers(project) {
  return [
    [project.pengajuan_menunggu, 'Pengajuan menunggu'],
    [project.pemesanan_belum_closed, 'Pemesanan belum Closed'],
    [project.revisi_menunggu, 'revisi budget menunggu']
  ].filter(([count]) => Number(count) > 0).map(([count, label]) => `${count} ${label}`).join(', ');
}

function projectRows(projects) {
  return projects.map((project) => {
    const known = typeof project.aktif === 'boolean';
    const active = project.aktif !== false;
    const blockers = active ? projectBlockers(project) : '';
    return `<tr>
      <td><strong>${esc(project.kode)}</strong></td>
      <td>${esc(project.nama)}${blockers ? `<span class="pr-muted">${esc(blockers)}</span>` : ''}</td>
      <td><span class="tag ${active ? '' : 'wait'}">${active ? 'Aktif' : 'Nonaktif'}</span></td>
      <td><button type="button" class="button secondary project-edit-button" data-project-id="${esc(project.id)}">Edit</button>${known ? ` <button type="button" class="button secondary project-status-button" data-project-id="${esc(project.id)}" ${blockers ? `disabled title="Selesaikan dulu: ${esc(blockers)}"` : ''}>${active ? 'Nonaktifkan' : 'Aktifkan'}</button>` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="4" class="project-empty">Belum ada proyek. Gunakan formulir di atas untuk membuat proyek pertama.</td></tr>';
}

/**
 * Modul Admin:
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
          <p class="project-form-help">Proyek nonaktif tidak tampil di pilihan proyek dan tidak menerima Pengajuan baru. Datanya tetap tersimpan.</p>
        </div>
        <span class="tag" id="projectCount">${projects.length} proyek</span>
      </div>
      <div class="project-table-wrap">
        <table class="project-table">
          <thead><tr><th>Kode</th><th>Nama Proyek</th><th>Status</th><th>Aksi</th></tr></thead>
          <tbody id="projectTableBody">${projectRows(projects)}</tbody>
        </table>
      </div>
      <p id="projectListState" class="project-form-help" role="status" hidden></p>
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
  const projectTableBody = document.getElementById('projectTableBody');
  let allProjects = projects;

  // Sesi hanya berisi proyek aktif, jadi daftar lengkapnya diambil terpisah.
  async function loadProjects() {
    const listState = document.getElementById('projectListState');
    try {
      const rows = await state.bridge.callRpc(RBC_RPC.DAFTAR_PROYEK_ADMIN);
      if (!Array.isArray(rows)) return;
      allProjects = rows;
      projectTableBody.innerHTML = projectRows(rows);
      const inactive = rows.filter((row) => !row.aktif).length;
      document.getElementById('projectCount').textContent = `${rows.length} proyek${inactive ? ` · ${inactive} nonaktif` : ''}`;
      listState.hidden = true;
    } catch (error) {
      listState.textContent = `Status proyek belum bisa dimuat: ${error?.message || 'coba lagi nanti.'}`;
      listState.hidden = false;
    }
  }

  async function toggleProject(button) {
    const project = allProjects.find((item) => item.id === button.dataset.projectId);
    if (!project) return;
    const activate = !project.aktif;
    const held = Number(project.komitmen) > 0 ? ` Masih ada Komitmen ${formatRupiah(Number(project.komitmen))}, misalnya barang yang belum selesai di QC.` : '';
    if (!activate && !window.confirm(`Nonaktifkan proyek ${project.kode}?${held} Proyek ini tidak tampil lagi untuk semua pengguna. Datanya tetap ada dan bisa diaktifkan lagi.`)) return;
    button.disabled = true;
    try {
      await state.bridge.callRpc(RBC_RPC.UBAH_STATUS_PROYEK, { p_proyek_id: project.id, p_aktif: activate });
      showNotice(`Proyek ${project.kode} ${activate ? 'diaktifkan' : 'dinonaktifkan'}.`);
      if (typeof state.refreshProfile === 'function') await state.refreshProfile();
      else await loadProjects();
    } catch (error) {
      showNotice(error?.message || 'Status proyek gagal diubah.');
      button.disabled = false;
      await loadProjects();
    }
  }

  function resetProjectForm() {
    form.reset();
    idInput.value = '';
    title.textContent = 'Tambah Proyek';
    saveButton.textContent = 'Simpan Proyek';
    cancelButton.hidden = true;
  }

  projectTableBody.addEventListener('click', (event) => {
    const status = event.target.closest('.project-status-button');
    if (status) { toggleProject(status); return; }
    const button = event.target.closest('.project-edit-button');
    if (!button) return;
    const project = allProjects.find((item) => item.id === button.dataset.projectId);
    if (!project) return;
    idInput.value = project.id;
    codeInput.value = project.kode || '';
    nameInput.value = project.nama || '';
    title.textContent = 'Edit Proyek';
    saveButton.textContent = 'Simpan Perubahan';
    cancelButton.hidden = false;
    codeInput.focus();
    form.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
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

  loadProjects();
  if (projects.length) loadAccessRows();
}
