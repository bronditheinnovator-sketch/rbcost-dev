-- RBCost Master Item: preserve Excel operational identity and Mekari reference identity.
-- Additive only: existing produk rows, UUIDs, kode values, prices, and relations are untouched.
-- Import RPC and UI are intentionally handled in a separate change after this schema is reviewed.

ALTER TABLE rbcost.produk
  ADD COLUMN IF NOT EXISTS excel_kode text,
  ADD COLUMN IF NOT EXISTS excel_row integer,
  ADD COLUMN IF NOT EXISTS mekari_item_id text,
  ADD COLUMN IF NOT EXISTS mekari_kode_produk text,
  ADD COLUMN IF NOT EXISTS mekari_nama_produk text,
  ADD COLUMN IF NOT EXISTS mekari_satuan text,
  ADD COLUMN IF NOT EXISTS mekari_lv1 text,
  ADD COLUMN IF NOT EXISTS mekari_lv2 text,
  ADD COLUMN IF NOT EXISTS mekari_lv3 text;

-- Existing records remain valid with NULL Mekari identity.
-- New mapped records may have one and only one produk row per Mekari item ID.
CREATE UNIQUE INDEX IF NOT EXISTS produk_mekari_item_id_key
  ON rbcost.produk (mekari_item_id)
  WHERE mekari_item_id IS NOT NULL;

ALTER TABLE rbcost.produk
  DROP CONSTRAINT IF EXISTS produk_mekari_item_id_not_blank;

ALTER TABLE rbcost.produk
  ADD CONSTRAINT produk_mekari_item_id_not_blank
  CHECK (mekari_item_id IS NULL OR length(btrim(mekari_item_id)) > 0);

ALTER TABLE rbcost.produk
  DROP CONSTRAINT IF EXISTS produk_excel_row_positive;

ALTER TABLE rbcost.produk
  ADD CONSTRAINT produk_excel_row_positive
  CHECK (excel_row IS NULL OR excel_row > 0);

COMMENT ON COLUMN rbcost.produk.excel_kode IS
  'Kode asli dari workbook operasional Excel; boleh NULL dan tidak unik.';
COMMENT ON COLUMN rbcost.produk.excel_row IS
  'Nomor baris sumber pada sheet Raw saat import; metadata asal-usul, bukan identitas.';
COMMENT ON COLUMN rbcost.produk.mekari_item_id IS
  'Identitas item kanonis dari Mekari Jurnal; unik jika tersedia.';
COMMENT ON COLUMN rbcost.produk.mekari_kode_produk IS
  'Kode produk dari Mekari Jurnal; atribut referensi eksternal, bukan kode internal RBCost.';
COMMENT ON COLUMN rbcost.produk.mekari_nama_produk IS
  'Nama produk resmi dari Mekari Jurnal; nama operasional tetap disimpan pada kolom nama.';
COMMENT ON COLUMN rbcost.produk.mekari_satuan IS
  'Satuan referensi dari Mekari Jurnal; satuan operasional tetap disimpan pada kolom satuan.';
COMMENT ON COLUMN rbcost.produk.mekari_lv1 IS
  'Kategori LV1 dari referensi Mekari Jurnal.';
COMMENT ON COLUMN rbcost.produk.mekari_lv2 IS
  'Kategori LV2 dari referensi Mekari Jurnal.';
COMMENT ON COLUMN rbcost.produk.mekari_lv3 IS
  'Kategori LV3 dari referensi Mekari Jurnal.';
