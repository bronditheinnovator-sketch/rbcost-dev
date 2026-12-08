-- =============================================================================
-- RBCost v2 · Langkah 2A: Skema & Tabel Inti (`rbcost`)
-- Jalankan di Supabase SQL Editor pada project baru Anda.
-- Aman dijalankan ulang karena memakai `IF NOT EXISTS`.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS rbcost;

-- -----------------------------------------------------------------------------
-- 1. PROYEK & PENGGUNA
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.proyek (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode        text UNIQUE NOT NULL,
  nama        text NOT NULL,
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.pengguna (
  user_id     uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email       text UNIQUE NOT NULL,
  nama        text NOT NULL,
  is_admin    boolean NOT NULL DEFAULT false,
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.akses_proyek (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id   uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES rbcost.pengguna(user_id) ON DELETE CASCADE,
  peran       text NOT NULL CHECK (peran IN ('pemohon', 'approver', 'qc')),
  aktif       boolean NOT NULL DEFAULT true,
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proyek_id, user_id, peran)
);

-- -----------------------------------------------------------------------------
-- 2. KATALOG PRODUK & STRUKTUR BUDGET
-- Catatan:
--   `jenis_item` membedakan secara tegas:
--   - 'material'   : barang/material (wajib QC)
--   - 'subkon_qc'  : pekerjaan subkon biasa (wajib QC)
--   - 'upah'       : upah langsung (tidak masuk QC)
--   - 'subkon_pm'  : Subkon PM (tidak masuk QC)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.produk (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kode            text UNIQUE NOT NULL,
  nama            text NOT NULL,
  satuan          text NOT NULL,
  kelompok        text NOT NULL,
  subkelompok     text NOT NULL DEFAULT '',
  jenis_item      text NOT NULL CHECK (jenis_item IN ('material', 'subkon_qc', 'upah', 'subkon_pm')),
  butuh_qc        boolean GENERATED ALWAYS AS (jenis_item IN ('material', 'subkon_qc')) STORED,
  harga_referensi numeric(18,2) NOT NULL DEFAULT 0 CHECK (harga_referensi >= 0),
  aktif           boolean NOT NULL DEFAULT true,
  dibuat_pada     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.kategori_budget (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id       uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  kelompok        text NOT NULL,
  subkelompok     text NOT NULL DEFAULT '',
  nama            text NOT NULL,
  kode_akun       text DEFAULT '',
  jenis_item      text NOT NULL CHECK (jenis_item IN ('material', 'subkon_qc', 'upah', 'subkon_pm')),
  nilai_budget    numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_budget >= 0),
  nilai_komitmen  numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_komitmen >= 0),
  nilai_aktual    numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_aktual >= 0),
  versi           integer NOT NULL DEFAULT 1,
  dibuat_pada     timestamptz NOT NULL DEFAULT now(),
  diubah_pada     timestamptz NOT NULL DEFAULT now()
);

-- Rincian item hasil impor RAP (hanya simpan qty & nilai total; harga rata-rata aman bagi-0).
CREATE TABLE IF NOT EXISTS rbcost.budget_item (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kategori_id  uuid NOT NULL REFERENCES rbcost.kategori_budget(id) ON DELETE CASCADE,
  produk_id    uuid REFERENCES rbcost.produk(id) ON DELETE SET NULL,
  nama_item    text NOT NULL,
  qty          numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty >= 0),
  satuan       text NOT NULL DEFAULT '',
  nilai_total  numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_total >= 0),
  dibuat_pada  timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 3. TRANSFER, REVISI, & RESET BUDGET
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.transfer_budget (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id        uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  dari_kategori_id uuid NOT NULL REFERENCES rbcost.kategori_budget(id),
  ke_kategori_id   uuid NOT NULL REFERENCES rbcost.kategori_budget(id),
  jumlah           numeric(18,2) NOT NULL CHECK (jumlah > 0),
  alasan           text NOT NULL CHECK (char_length(trim(alasan)) >= 3),
  dibuat_oleh      uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  operation_id     text UNIQUE,
  dibuat_pada      timestamptz NOT NULL DEFAULT now(),
  CHECK (dari_kategori_id <> ke_kategori_id)
);

CREATE TABLE IF NOT EXISTS rbcost.revisi_budget (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id            uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  kategori_id          uuid NOT NULL REFERENCES rbcost.kategori_budget(id) ON DELETE CASCADE,
  nilai_lama           numeric(18,2) NOT NULL CHECK (nilai_lama >= 0),
  nilai_baru           numeric(18,2) NOT NULL CHECK (nilai_baru >= 0),
  basis_versi_kategori integer NOT NULL,
  basis_total_proyek   numeric(18,2) NOT NULL,
  alasan               text NOT NULL CHECK (char_length(trim(alasan)) >= 3),
  status               text NOT NULL DEFAULT 'menunggu'
                       CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
  catatan_keputusan    text DEFAULT '',
  diajukan_oleh        uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  diputuskan_oleh      uuid REFERENCES rbcost.pengguna(user_id),
  operation_id         text UNIQUE,
  dibuat_pada          timestamptz NOT NULL DEFAULT now(),
  diputuskan_pada      timestamptz
);

CREATE TABLE IF NOT EXISTS rbcost.izin_reset_budget (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id         uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  alasan            text NOT NULL CHECK (char_length(trim(alasan)) >= 3),
  ada_transaksi     boolean NOT NULL,
  status            text NOT NULL DEFAULT 'menunggu'
                    CHECK (status IN ('menunggu', 'disetujui', 'ditolak', 'dibatalkan')),
  catatan_keputusan text DEFAULT '',
  diajukan_oleh     uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  diputuskan_oleh   uuid REFERENCES rbcost.pengguna(user_id),
  dibuat_pada       timestamptz NOT NULL DEFAULT now(),
  diputuskan_pada   timestamptz
);

-- -----------------------------------------------------------------------------
-- 4. TAHAP 1: PENGAJUAN (PURCHASE REQUEST)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.pengajuan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nomor          text UNIQUE,
  proyek_id      uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  pemohon_id     uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  status         text NOT NULL DEFAULT 'menunggu'
                 CHECK (status IN ('menunggu', 'disetujui', 'dibatalkan')),
  versi          integer NOT NULL DEFAULT 1,
  catatan        text DEFAULT '',
  disetujui_oleh uuid REFERENCES rbcost.pengguna(user_id),
  disetujui_pada timestamptz,
  operation_id   text UNIQUE,
  dibuat_pada    timestamptz NOT NULL DEFAULT now(),
  diubah_pada    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.pengajuan_item (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pengajuan_id         uuid NOT NULL REFERENCES rbcost.pengajuan(id) ON DELETE CASCADE,
  kategori_id          uuid NOT NULL REFERENCES rbcost.kategori_budget(id),
  produk_id            uuid REFERENCES rbcost.produk(id) ON DELETE SET NULL,
  nama_item            text NOT NULL,
  jenis_item           text NOT NULL CHECK (jenis_item IN ('material', 'subkon_qc', 'upah', 'subkon_pm')),
  keterangan_pekerjaan text NOT NULL DEFAULT '',
  qty                  numeric(18,4) NOT NULL CHECK (qty > 0),
  satuan               text NOT NULL,
  harga_satuan         numeric(18,2) NOT NULL CHECK (harga_satuan > 0),
  subtotal             numeric(18,2) GENERATED ALWAYS AS (round(qty * harga_satuan, 2)) STORED,
  CHECK (
    jenis_item NOT IN ('upah', 'subkon_pm')
    OR char_length(trim(keterangan_pekerjaan)) BETWEEN 3 AND 300
  )
);

-- -----------------------------------------------------------------------------
-- 5. TAHAP 2: PEMESANAN, HARGA TRANSAKSI, PEMBAYARAN, & 3 BUKTI WAJIB
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.pemesanan (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pengajuan_id   uuid UNIQUE NOT NULL REFERENCES rbcost.pengajuan(id) ON DELETE CASCADE,
  proyek_id      uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  status         text NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open', 'need_review', 'closed')),
  versi          integer NOT NULL DEFAULT 1,
  alasan_kembali text DEFAULT '',
  ditutup_oleh   uuid REFERENCES rbcost.pengguna(user_id),
  ditutup_pada   timestamptz,
  dibuat_pada    timestamptz NOT NULL DEFAULT now(),
  diubah_pada    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.pemesanan_item (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_id            uuid NOT NULL REFERENCES rbcost.pemesanan(id) ON DELETE CASCADE,
  pengajuan_item_id       uuid NOT NULL REFERENCES rbcost.pengajuan_item(id),
  kategori_id             uuid NOT NULL REFERENCES rbcost.kategori_budget(id),
  nama_item               text NOT NULL,
  jenis_item              text NOT NULL CHECK (jenis_item IN ('material', 'subkon_qc', 'upah', 'subkon_pm')),
  butuh_qc                boolean GENERATED ALWAYS AS (jenis_item IN ('material', 'subkon_qc')) STORED,
  qty                     numeric(18,4) NOT NULL CHECK (qty > 0),
  satuan                  text NOT NULL,
  harga_pengajuan         numeric(18,2) NOT NULL CHECK (harga_pengajuan > 0),
  harga_aktual            numeric(18,2) NOT NULL CHECK (harga_aktual > 0),
  nilai_aktual_diterapkan numeric(18,2) NOT NULL DEFAULT 0 CHECK (nilai_aktual_diterapkan >= 0)
);

CREATE TABLE IF NOT EXISTS rbcost.riwayat_harga_item (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_item_id uuid NOT NULL REFERENCES rbcost.pemesanan_item(id) ON DELETE CASCADE,
  harga_lama        numeric(18,2) NOT NULL CHECK (harga_lama > 0),
  harga_baru        numeric(18,2) NOT NULL CHECK (harga_baru > 0),
  alasan            text NOT NULL CHECK (char_length(trim(alasan)) >= 3),
  diubah_oleh       uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dibuat_pada       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.pembayaran_vendor (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_id    uuid NOT NULL REFERENCES rbcost.pemesanan(id) ON DELETE CASCADE,
  jumlah          numeric(18,2) NOT NULL CHECK (jumlah > 0),
  catatan         text NOT NULL DEFAULT '',
  dibatalkan      boolean NOT NULL DEFAULT false,
  alasan_batal    text DEFAULT '',
  dibuat_oleh     uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dibatalkan_oleh uuid REFERENCES rbcost.pengguna(user_id),
  operation_id    text UNIQUE,
  dibuat_pada     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbcost.bukti_pemesanan (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_id  uuid NOT NULL REFERENCES rbcost.pemesanan(id) ON DELETE CASCADE,
  jenis_bukti   text NOT NULL CHECK (jenis_bukti IN ('dana_masuk', 'transfer_vendor', 'kuitansi')),
  nama_file     text NOT NULL,
  mime_type     text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  ukuran_byte   bigint NOT NULL CHECK (ukuran_byte > 0 AND ukuran_byte <= 10485760),
  storage_path  text NOT NULL,
  diunggah_oleh uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dihapus       boolean NOT NULL DEFAULT false,
  dibuat_pada   timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 6. TAHAP 3: QC / PENERIMAAN BARANG
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.penerimaan_qc (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pemesanan_item_id uuid NOT NULL REFERENCES rbcost.pemesanan_item(id) ON DELETE CASCADE,
  qty_diterima      numeric(18,4) NOT NULL CHECK (qty_diterima > 0),
  catatan           text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'menunggu_review'
                    CHECK (status IN ('menunggu_review', 'disetujui', 'dikembalikan')),
  alasan_kembali    text DEFAULT '',
  dicatat_oleh      uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  direview_oleh     uuid REFERENCES rbcost.pengguna(user_id),
  operation_id      text UNIQUE,
  dibuat_pada       timestamptz NOT NULL DEFAULT now(),
  direview_pada     timestamptz
);

CREATE TABLE IF NOT EXISTS rbcost.foto_penerimaan_qc (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  penerimaan_qc_id uuid NOT NULL REFERENCES rbcost.penerimaan_qc(id) ON DELETE CASCADE,
  nama_file        text NOT NULL,
  mime_type        text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  ukuran_byte      bigint NOT NULL CHECK (ukuran_byte > 0 AND ukuran_byte <= 10485760),
  storage_path     text NOT NULL,
  diunggah_oleh    uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dibuat_pada      timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 7. AUDIT TRAIL (IMMUTABLE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rbcost.audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  proyek_id   uuid REFERENCES rbcost.proyek(id) ON DELETE SET NULL,
  modul       text NOT NULL,
  aksi        text NOT NULL,
  entitas     text NOT NULL,
  entitas_id  uuid,
  aktor_id    uuid REFERENCES rbcost.pengguna(user_id) ON DELETE SET NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  dibuat_pada timestamptz NOT NULL DEFAULT now()
);
