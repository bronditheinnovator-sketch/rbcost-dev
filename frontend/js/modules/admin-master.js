import { esc, showNotice } from '../shared.js';
import { RBC_RPC } from '../api/rbcost-rpc.js';

/**
 * Modul Admin & Master Data.
 * Tahap pertama: manajemen proyek melalui RPC resmi public.rbcost_simpan_proyek.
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
  return `
    <div class="eyebrow">Pengaturan &amp; Master Data · Admin</div>
    <h1>Manajemen Proyek <span class="tag">Khusus Admin</span></h1>
    <p class="sub">Buat dan ubah data dasar proyek. Perubahan disimpan melalui RPC Supabase dan dicatat pada audit log.</p>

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

  function resetForm() {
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

  cancelButton.addEventListener('click', resetForm);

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
        p_kode: kode,
        p_nama: nama,
        p_id: id || null
      });
      showNotice(id ? 'Perubahan proyek berhasil disimpan.' : 'Proyek baru berhasil dibuat.');
      if (typeof state.refreshProfile === 'function') {
        await state.refreshProfile();
      } else {
        window.location.reload();
      }
    } catch (error) {
      showNotice(error?.message || 'Gagal menyimpan proyek.');
      saveButton.disabled = false;
      saveButton.textContent = id ? 'Simpan Perubahan' : 'Simpan Proyek';
    }
  });
}
