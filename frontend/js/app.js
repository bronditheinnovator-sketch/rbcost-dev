import { showNotice } from './shared.js';
import { createSupabaseBridge } from './api/supabase-client.js';
import { renderPengajuan } from './modules/pengajuan.js';
import { renderPemesanan } from './modules/pemesanan.js';
import { renderQc } from './modules/qc.js';
import { renderBudgeting } from './modules/budgeting.js';
import { renderKalkulator } from './modules/kalkulator.js';
import { renderAdminMaster } from './modules/admin-master.js';

const state = {
  activeModule: 'pengajuan',
  role: 'pemohon',
  bridge: createSupabaseBridge()
};

const MODULES = {
  pengajuan: renderPengajuan,
  pemesanan: renderPemesanan,
  qc: renderQc,
  budgeting: renderBudgeting,
  kalkulator: renderKalkulator,
  admin: renderAdminMaster
};

function renderApp() {
  const root = document.getElementById('moduleRoot');
  const renderer = MODULES[state.activeModule] || renderPengajuan;
  root.innerHTML = renderer(state);

  document.querySelectorAll('.nav button[data-module]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.module === state.activeModule);
  });
}

function initApp() {
  document.querySelectorAll('.nav button[data-module]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeModule = btn.dataset.module;
      renderApp();
    });
  });

  const roleSelect = document.getElementById('roleSelect');
  if (roleSelect) {
    roleSelect.addEventListener('change', (e) => {
      state.role = e.target.value;
      renderApp();
      showNotice(`Simulasi peran diganti ke: ${state.role}`);
    });
  }

  renderApp();
}

initApp();
