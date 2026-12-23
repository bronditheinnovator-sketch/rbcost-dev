-- RBCost V7.9 Master Item import.
-- One produk row per canonical Mekari ID; Excel duplicate source rows are retained.
-- This migration is additive and does not rewrite legacy produk rows.

ALTER TABLE rbcost.produk
  ADD COLUMN IF NOT EXISTS excel_rows integer[] NOT NULL DEFAULT '{}'::integer[];

COMMENT ON COLUMN rbcost.produk.excel_rows IS
  'All source Raw-sheet row numbers represented by this canonical Mekari item.';

CREATE OR REPLACE FUNCTION public.rbcost_import_master_item_v79(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_total integer;
  v_existing integer;
  v_inserted integer;
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat mengimpor Master Item V7.9.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Payload Master Item harus berupa array.';
  END IF;

  v_total := jsonb_array_length(p_items);
  IF v_total < 1 OR v_total > 1500 THEN
    RAISE EXCEPTION 'Import harus berisi 1–1.500 Mekari ID unik.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS x(
      mekari_item_id text, excel_rows integer[]
    )
    WHERE coalesce(btrim(x.mekari_item_id), '') = ''
       OR coalesce(array_length(x.excel_rows, 1), 0) < 1
       OR EXISTS (SELECT 1 FROM unnest(x.excel_rows) AS u(row_num) WHERE u.row_num <= 0)
  ) THEN
    RAISE EXCEPTION 'Setiap item wajib memiliki Mekari ID dan nomor baris Excel positif.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS x(mekari_item_id text)
    GROUP BY btrim(mekari_item_id)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Payload berisi Mekari ID duplikat. Gabungkan baris Excel per ID sebelum import.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS x(
      mekari_item_id text, excel_rows integer[], excel_kode text,
      nama text, satuan text, kelompok text, subkelompok text,
      jenis_item text, actual_price numeric, mekari_kode_produk text, mekari_nama_produk text,
      mekari_satuan text, mekari_lv1 text, mekari_lv2 text, mekari_lv3 text
    )
    WHERE coalesce(btrim(x.nama), '') = ''
       OR coalesce(btrim(x.satuan), '') = ''
       OR coalesce(btrim(x.kelompok), '') = ''
       OR x.jenis_item NOT IN ('material', 'subkon_qc', 'upah', 'subkon_pm')
       OR coalesce(btrim(x.mekari_nama_produk), '') = ''
       OR coalesce(btrim(x.mekari_lv1), '') = ''
       OR x.actual_price < 0
  ) THEN
    RAISE EXCEPTION 'Ada item dengan nama, satuan, kelompok, jenis, atau identitas Mekari yang tidak valid.';
  END IF;

  -- Protect existing legacy products: generated internal codes may not collide
  -- with an unrelated produk row.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS x(mekari_item_id text)
    JOIN rbcost.produk p
      ON p.kode = 'MKR-' || btrim(x.mekari_item_id)
    WHERE p.mekari_item_id IS DISTINCT FROM btrim(x.mekari_item_id)
  ) THEN
    RAISE EXCEPTION 'Kode internal MKR-<ID> sudah dipakai produk lain. Tidak ada data yang diubah.';
  END IF;

  SELECT count(*) INTO v_existing
  FROM rbcost.produk p
  JOIN jsonb_to_recordset(p_items) AS x(mekari_item_id text)
    ON p.mekari_item_id = btrim(x.mekari_item_id);

  INSERT INTO rbcost.produk (
    kode, nama, satuan, kelompok, subkelompok, jenis_item,
    harga_referensi, aktif, sumber, sumber_id, diubah_pada,
    excel_kode, excel_row, excel_rows, mekari_item_id,
    mekari_kode_produk, mekari_nama_produk, mekari_satuan,
    mekari_lv1, mekari_lv2, mekari_lv3
  )
  SELECT
    'MKR-' || btrim(x.mekari_item_id),
    btrim(x.nama),
    btrim(x.satuan),
    btrim(x.kelompok),
    coalesce(btrim(x.subkelompok), ''),
    lower(btrim(x.jenis_item)),
    coalesce(x.actual_price, existing.harga_referensi, 0),
    true,
    'mekari_v79',
    btrim(x.mekari_item_id),
    now(),
    nullif(btrim(x.excel_kode), ''),
    (SELECT min(u.row_num) FROM unnest(x.excel_rows) AS u(row_num)),
    ARRAY(SELECT DISTINCT u.row_num FROM unnest(x.excel_rows) AS u(row_num) ORDER BY u.row_num),
    btrim(x.mekari_item_id),
    nullif(btrim(x.mekari_kode_produk), ''),
    btrim(x.mekari_nama_produk),
    nullif(btrim(x.mekari_satuan), ''),
    btrim(x.mekari_lv1),
    nullif(btrim(x.mekari_lv2), ''),
    nullif(btrim(x.mekari_lv3), '')
  FROM jsonb_to_recordset(p_items) AS x(
    mekari_item_id text, excel_rows integer[], excel_kode text,
    nama text, satuan text, kelompok text, subkelompok text,
    jenis_item text, mekari_kode_produk text, mekari_nama_produk text,
    mekari_satuan text, mekari_lv1 text, mekari_lv2 text, mekari_lv3 text,
    actual_price numeric
  ) x
  LEFT JOIN rbcost.produk existing
    ON existing.mekari_item_id = btrim(x.mekari_item_id)
  ON CONFLICT (mekari_item_id) WHERE mekari_item_id IS NOT NULL
  DO UPDATE SET
    nama = EXCLUDED.nama,
    satuan = EXCLUDED.satuan,
    kelompok = EXCLUDED.kelompok,
    subkelompok = EXCLUDED.subkelompok,
    jenis_item = EXCLUDED.jenis_item,
    harga_referensi = EXCLUDED.harga_referensi,
    sumber = EXCLUDED.sumber,
    sumber_id = EXCLUDED.sumber_id,
    diubah_pada = now(),
    excel_kode = EXCLUDED.excel_kode,
    excel_row = EXCLUDED.excel_row,
    excel_rows = EXCLUDED.excel_rows,
    mekari_kode_produk = EXCLUDED.mekari_kode_produk,
    mekari_nama_produk = EXCLUDED.mekari_nama_produk,
    mekari_satuan = EXCLUDED.mekari_satuan,
    mekari_lv1 = EXCLUDED.mekari_lv1,
    mekari_lv2 = EXCLUDED.mekari_lv2,
    mekari_lv3 = EXCLUDED.mekari_lv3;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  PERFORM rbcost.catat_audit(
    NULL, 'master_produk', 'import_master_item_v79', 'produk', NULL, v_uid,
    jsonb_build_object(
      'jumlah', v_total,
      'sudah_ada', v_existing,
      'baru', v_total - v_existing,
      'identitas', 'mekari_item_id',
      'versi_mapping', 'V7.9'
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'jumlah', v_total,
    'baru', v_total - v_existing,
    'diperbarui', v_existing,
    'baris_terproses', v_inserted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_import_master_item_v79(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_import_master_item_v79(jsonb) TO authenticated;
