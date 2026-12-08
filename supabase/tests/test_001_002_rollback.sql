-- =============================================================================
-- Uji Aman Skema & Aturan Inti RBCost v2 (ROLLBACK TEST)
-- Jalankan di Supabase SQL Editor untuk memastikan tabel & aturan berjalan benar
-- tanpa meninggalkan data dummy di database.
-- =============================================================================

BEGIN;

-- 1. Buat proyek & kategori contoh
WITH p AS (
  INSERT INTO rbcost.proyek (kode, nama)
  VALUES ('UJI-001', 'Proyek Uji Rollback')
  RETURNING id
),
kat AS (
  INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget, nilai_komitmen, nilai_aktual)
  SELECT id, 'Material', 'Besi', 'Besi beton', 'material', 10000000, 1500000, 1000000 FROM p
  UNION ALL
  SELECT id, 'Subkon', 'Baja', 'Subkon rangka baja', 'subkon_qc', 8000000, 0, 0 FROM p
  UNION ALL
  SELECT id, 'Subkon PM', '', 'Subkon PM', 'subkon_pm', 5000000, 0, 0 FROM p
  RETURNING id, nama, jenis_item
),
prod AS (
  INSERT INTO rbcost.produk (kode, nama, satuan, kelompok, subkelompok, jenis_item)
  VALUES
    ('MAT-BESI-10', 'Besi beton 10mm', 'batang', 'Material', 'Besi', 'material'),
    ('SUB-BAJA-01', 'Subkon rangka baja', 'paket', 'Subkon', 'Baja', 'subkon_qc'),
    ('GRP-SUBKON-PM', 'Subkon PM', 'paket', 'Subkon PM', '', 'subkon_pm'),
    ('GRP-UPAH', 'Upah', 'paket', 'Upah', '', 'upah')
  RETURNING kode, jenis_item, butuh_qc
)
SELECT
  (SELECT count(*) FROM kat) AS jumlah_kategori_uji,
  (SELECT rbcost.sisa_kategori(id) FROM kat WHERE nama = 'Besi beton') AS sisa_besi_beton,
  (SELECT butuh_qc FROM prod WHERE kode = 'SUB-BAJA-01') AS subkon_biasa_butuh_qc,
  (SELECT butuh_qc FROM prod WHERE kode = 'GRP-SUBKON-PM') AS subkon_pm_butuh_qc,
  (SELECT butuh_qc FROM prod WHERE kode = 'GRP-UPAH') AS upah_butuh_qc;

ROLLBACK;
