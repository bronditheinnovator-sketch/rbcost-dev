import { esc, showNotice } from './shared.js';
import { createSupabaseBridge } from './api/supabase-client.js';
import { RBC_RPC } from './api/rbcost-rpc.js';
import { renderPengajuan, bindPengajuan } from './modules/pengajuan.js';
import { renderPemesanan, bindPemesanan } from './modules/pemesanan.js';
import { renderQc, bindQc } from './modules/qc.js';
import { renderBudgeting, bindBudgeting } from './modules/budgeting.js';
import { renderKalkulator } from './modules/kalkulator.js';
import { renderAdminMaster, bindAdminMaster } from './modules/admin-master.js';

const state = {
  activeModule: 'pengajuan',
  role: 'pemohon',
  activeProjectId: '',
  activeRole: '',
  bridge: null,
  session: null,
  profile: null,
  profileError: '',
  profileLoading: false,
  authReady: false,
  configError: '',
  authError: '',
  profileRequest: 0,
  authSubscription: null,
  refreshProfile: null,
  refreshActiveModule: null
};

const MODULES = {
  pengajuan: renderPengajuan,
  pemesanan: renderPemesanan,
  qc: renderQc,
  budgeting: renderBudgeting,
  kalkulator: renderKalkulator,
  admin: renderAdminMaster
};

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function getActiveProject() {
  const projects = Array.isArray(state.profile?.proyek) ? state.profile.proyek : [];
  return projects.find((project) => project.id === state.activeProjectId) || projects[0] || null;
}

function syncActiveContext() {
  const projects = Array.isArray(state.profile?.proyek) ? state.profile.proyek : [];
  if (!projects.some((project) => project.id === state.activeProjectId)) {
    state.activeProjectId = projects[0]?.id || '';
  }

  const project = getActiveProject();
  const roles = Array.isArray(project?.peran) ? project.peran : [];
  if (state.profile?.is_admin) {
    state.activeRole = 'admin';
    state.role = 'admin';
  } else {
    if (!roles.includes(state.activeRole)) state.activeRole = roles[0] || 'pemohon';
    state.role = state.activeRole;
  }
}

function renderSessionSummary() {
  const profile = state.profile;
  if (!profile) return;
  syncActiveContext();

  const identity = document.getElementById('userIdentity');
  if (identity) identity.textContent = profile.nama || profile.email || 'Pengguna RBCost';

  const activeProject = getActiveProject();
  const role = profile.is_admin
    ? 'Admin'
    : activeProject
      ? `${activeProject.kode} · ${state.activeRole}`
      : 'Belum ada peran proyek';
  setText('userRole', role);

  const projects = Array.isArray(profile.proyek) ? profile.proyek : [];
  const projectSelect = document.getElementById('activeProjectSelect');
  const roleSelect = document.getElementById('activeRoleSelect');
  if (projectSelect) {
    projectSelect.innerHTML = projects.map((project) =>
      `<option value="${esc(project.id)}">${esc(project.kode)} — ${esc(project.nama)}</option>`
    ).join('') || '<option value="">Tidak ada proyek</option>';
    projectSelect.value = state.activeProjectId;
    projectSelect.disabled = projects.length <= 1;
  }
  if (roleSelect) {
    const activeProject = getActiveProject();
    const roles = profile.is_admin ? ['admin'] : (activeProject?.peran || []);
    roleSelect.innerHTML = roles.map((item) =>
      `<option value="${esc(item)}">${esc(item)}</option>`
    ).join('') || '<option value="">Tidak ada peran</option>';
    roleSelect.value = state.activeRole;
    roleSelect.disabled = profile.is_admin || roles.length <= 1;
  }

  const projectList = document.getElementById('projectList');
  if (projectList) {
    const projects = Array.isArray(profile.proyek) ? profile.proyek : [];
    projectList.innerHTML = projects.length
      ? projects.map((project) => {
          const roles = Array.isArray(project.peran) ? project.peran.join(', ') : '';
          return `<li><strong>${esc(project.kode)}</strong> — ${esc(project.nama)} <span class="project-role">${esc(roles)}</span></li>`;
        }).join('')
      : '<li>Belum ada proyek yang ditugaskan ke akun ini.</li>';
  }

  setText('diagnosticUser', profile.email || profile.user_id || '-');
  setText('diagnosticProjectCount', String((profile.proyek || []).length));
}

function renderShell() {
  const hasProfile = Boolean(state.profile);
  const startupPanel = document.getElementById('startupPanel');
  const authPanel = document.getElementById('authPanel');
  const appPanel = document.getElementById('appPanel');
  const showStartup = !state.authReady
    || (Boolean(state.session) && !hasProfile && !state.profileError);
  const signInButton = document.getElementById('signInButton');
  const signOutButton = document.getElementById('signOutButton');

  if (startupPanel) startupPanel.hidden = !showStartup;
  if (authPanel) authPanel.hidden = hasProfile || showStartup;
  if (appPanel) appPanel.hidden = !hasProfile;
  if (signInButton) {
    signInButton.hidden = !state.authReady || Boolean(state.session);
    signInButton.disabled = Boolean(state.configError) || !state.bridge?.isConfigured();
  }
  if (signOutButton) signOutButton.hidden = !state.session;

  if (!state.authReady && !state.configError) {
    setText('authMessage', 'Memeriksa sesi login...');
    setText('authDetail', 'Menghubungkan ke Supabase dan memulihkan sesi yang tersimpan.');
  } else if (state.configError) {
    setText('authMessage', 'Aplikasi belum menerima konfigurasi Supabase dari Cloudflare.');
    setText('authDetail', state.configError);
  } else if (state.profileError) {
    setText('authMessage', 'Login berhasil, tetapi profil RBCost belum dapat dimuat.');
    setText('authDetail', state.profileError);
  } else if (state.authError) {
    setText('authMessage', 'Google Sign-In tidak dapat dimulai.');
    setText('authDetail', state.authError);
  } else if (state.session && !hasProfile) {
    setText('authMessage', state.profileLoading ? 'Memulihkan sesi dan memuat profil...' : 'Sesi login ditemukan. Sedang memuat profil dan daftar proyek...');
    setText('authDetail', '');
  } else {
    setText('authMessage', 'Masuk menggunakan akun Google yang sudah didaftarkan oleh Admin RBCost.');
    setText('authDetail', 'Akun Google yang berhasil login belum otomatis memperoleh akses aplikasi. Admin harus mengaktifkan akun dan memberikan akses proyek.');
  }

  if (hasProfile) renderSessionSummary();
}

function renderApp() {
  const root = document.getElementById('moduleRoot');
  if (!root || !state.profile) return;

  const nav = document.querySelector('#appPanel > .nav');
  const projectCount = Array.isArray(state.profile.proyek) ? state.profile.proyek.length : 0;
  const adminNav = document.querySelector('.nav button[data-module="admin"]');
  if (adminNav) adminNav.hidden = !state.profile.is_admin;
  if (nav) nav.hidden = !state.profile.is_admin && projectCount === 0;

  if (!state.profile.is_admin && projectCount === 0) {
    root.innerHTML = `
      <section class="box">
        <h2>Belum ada akses proyek</h2>
        <p class="sub">Akun Anda sudah berhasil login, tetapi belum ditugaskan ke proyek aktif. Hubungi Admin RBCost untuk mendapatkan akses.</p>
      </section>
    `;
    return;
  }

  const renderer = MODULES[state.activeModule] || renderPengajuan;
  state.refreshActiveModule = null;
  root.innerHTML = renderer(state);
  if (state.activeModule === 'admin') bindAdminMaster(state);
  if (state.activeModule === 'pemesanan') bindPemesanan(state);
  if (state.activeModule === 'qc') bindQc(state);
  if (state.activeModule === 'pengajuan') bindPengajuan(state);
  if (state.activeModule === 'budgeting') bindBudgeting(state);

  document.querySelectorAll('.nav button[data-module]').forEach((button) => {
    button.classList.toggle('active', button.dataset.module === state.activeModule);
  });
}

async function loadSessionProfile() {
  if (!state.session || !state.bridge) return;
  const requestId = ++state.profileRequest;
  // Keep an already-rendered profile visible during an explicit profile refresh.
  // On first load, show a loading state instead of briefly presenting the sign-in form.
  state.profileLoading = true;
  state.profileError = '';
  renderShell();

  try {
    const profile = await state.bridge.callRpc(RBC_RPC.SESI);
    if (requestId !== state.profileRequest) return;
    state.profile = profile;
    state.profileLoading = false;
    syncActiveContext();
    renderShell();
    renderApp();
  } catch (error) {
    if (requestId !== state.profileRequest) return;
    state.profileLoading = false;
    state.profileError = error?.message || 'Tidak dapat mengambil profil RBCost.';
    renderShell();
  }
}

state.refreshProfile = loadSessionProfile;

async function loadPublicConfig() {
  const response = await fetch('/api/config', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Endpoint konfigurasi Cloudflare mengembalikan HTTP ${response.status}.`);
  }
  return response.json();
}

async function handleSignIn() {
  const button = document.getElementById('signInButton');
  if (button) button.disabled = true;
  try {
    if (!state.bridge) throw new Error('Bridge Supabase belum siap.');
    await state.bridge.signInWithGoogle(window.location.origin);
  } catch (error) {
    state.authError = error?.message || 'Google Sign-In gagal dimulai.';
    renderShell();
  } finally {
    if (button && !state.session) button.disabled = !state.bridge?.isConfigured();
  }
}

async function handleSignOut() {
  try {
    await state.bridge.signOut();
  } catch (error) {
    showNotice(error?.message || 'Gagal keluar dari RBCost.');
  }
}

function bindInterface() {
  document.getElementById('activeProjectSelect')?.addEventListener('change', (event) => {
    state.activeProjectId = event.target.value;
    state.activeRole = '';
    syncActiveContext();
    renderSessionSummary();
    renderApp();
  });

  document.getElementById('activeRoleSelect')?.addEventListener('change', (event) => {
    state.activeRole = event.target.value;
    state.role = state.activeRole;
    renderSessionSummary();
    renderApp();
  });

  document.querySelectorAll('.nav button[data-module]').forEach((button) => {
    button.addEventListener('click', () => {
      state.activeModule = button.dataset.module;
      renderApp();
    });
  });

  document.getElementById('signInButton')?.addEventListener('click', handleSignIn);
  document.getElementById('signOutButton')?.addEventListener('click', handleSignOut);
}

async function initApp() {
  bindInterface();
  renderShell();

  try {
    const config = await loadPublicConfig();
    state.bridge = createSupabaseBridge(config);

    if (!state.bridge.isConfigured()) {
      throw new Error('SUPABASE_URL atau SUPABASE_PUBLISHABLE_KEY belum tersedia, atau SDK belum termuat.');
    }

    const { session } = await state.bridge.initialize();
    state.session = session;
    state.authReady = true;

    const subscriptionResult = state.bridge.onAuthStateChange((event, nextSession) => {
      state.session = nextSession;

      if (!nextSession) {
        state.profileRequest += 1;
        state.profile = null;
        state.profileLoading = false;
        state.profileError = '';
        state.authError = '';
        state.authReady = true;
        renderShell();
        return;
      }

      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        state.authError = '';
        window.setTimeout(() => loadSessionProfile(), 0);
      }
    });
    state.authSubscription = subscriptionResult?.data?.subscription || null;

    if (session) await loadSessionProfile();
    else renderShell();
  } catch (error) {
    state.authReady = true;
    state.configError = error?.message || 'Gagal menginisialisasi koneksi Supabase.';
    renderShell();
  }
}

// Refresh the active module periodically so other users' changes appear without reload.
let moduleSyncInProgress = false;
window.setInterval(async () => {
  if (moduleSyncInProgress || !state.session || !state.profile || document.hidden || typeof state.refreshActiveModule !== 'function') return;
  // Search and filter controls must not block syncing. Pause only while the user
  // is editing a form/dialog field or actively typing in editable content.
  const active = document.activeElement;
  const editingField = active && active.matches('input,textarea,select')
    && Boolean(active.closest('form,dialog'));
  if (editingField || (active && active.isContentEditable)) return;
  moduleSyncInProgress = true;
  try { await state.refreshActiveModule(); }
  finally { moduleSyncInProgress = false; }
}, 10000);

window.addEventListener('rbcost:navigate-order', (event) => {
  const { orderId, projectId, categoryId } = event.detail || {};
  if (!orderId) return;
  if (projectId && state.activeProjectId !== projectId) state.activeProjectId = projectId;
  state.pendingOrderId = orderId;
  state.budgetNavigationReturn = categoryId ? { projectId: projectId || state.activeProjectId, categoryId } : null;
  state.activeModule = 'pemesanan';
  syncActiveContext();
  renderSessionSummary();
  renderApp();
});

window.addEventListener('rbcost:back-to-budget', () => {
  const previous = state.budgetNavigationReturn;
  if (!previous?.categoryId) return;
  state.activeProjectId = previous.projectId || state.activeProjectId;
  state.pendingBudgetCategoryId = previous.categoryId;
  state.budgetNavigationReturn = null;
  state.activeModule = 'budgeting';
  syncActiveContext();
  renderSessionSummary();
  renderApp();
});

initApp();
