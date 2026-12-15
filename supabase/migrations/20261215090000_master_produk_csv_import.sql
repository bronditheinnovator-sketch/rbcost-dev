-- Master produk: source metadata, CSV import/upsert, and admin catalog listing.
ALTER TABLE rbcost.produk
  ADD COLUMN IF NOT EXISTS sumber text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS sumber_id text,
  ADD COLUMN IF NOT EXISTS diubah_pada timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS produk_pencarian_idx
  ON rbcost.produk (aktif, kelompok, subkelompok, nama);

CREATE INDEX IF NOT EXISTS produk_sumber_id_idx
  ON rbcost.produk (sumber, sumber_id)
  WHERE sumber_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_produk_admin(p_cari text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := lower(trim(coalesce(p_cari, '')));
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat melihat master produk.';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'kode', p.kode, 'nama', p.nama, 'satuan', p.satuan,
      'kelompok', p.kelompok, 'subkelompok', p.subkelompok,
      'jenis_item', p.jenis_item, 'harga_referensi', p.harga_referensi,
      'aktif', p.aktif, 'sumber', p.sumber, 'sumber_id', p.sumber_id,
      'diubah_pada', p.diubah_pada
    ) ORDER BY p.kelompok, p.subkelompok, p.nama)
    FROM (
      SELECT * FROM rbcost.produk
      WHERE v_q = ''
        OR lower(kode || ' ' || nama || ' ' || kelompok || ' ' || subkelompok) LIKE '%' || v_q || '%'
      ORDER BY kelompok, subkelompok, nama
      LIMIT 1000
    ) p
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_daftar_produk_admin(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_produk_admin(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_import_produk(
  p_produk jsonb,
  p_sumber text DEFAULT 'csv'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row record;
  v_total integer;
  v_existing integer;
  v_sumber text := lower(trim(coalesce(p_sumber, 'csv')));
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat mengimpor master produk.';
  END IF;
  IF p_produk IS NULL OR jsonb_typeof(p_produk) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Data import harus berupa daftar item.';
  END IF;
  v_total := jsonb_array_length(p_produk);
  IF v_total < 1 OR v_total > 500 THEN
    RAISE EXCEPTION 'Jumlah item per import harus 1–500 baris.';
  END IF;
  IF v_sumber NOT IN ('csv', 'notion', 'manual') THEN
    RAISE EXCEPTION 'Sumber data tidak valid.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_produk) AS x(kode text)
    GROUP BY lower(trim(coalesce(kode, '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Ada kode item duplikat di dalam file import.';
  END IF;

  FOR v_row IN
    SELECT * FROM jsonb_to_recordset(p_produk) AS x(
      kode text, nama text, satuan text, kelompok text, subkelompok text,
      jenis_item text, harga_referensi numeric, aktif boolean, sumber_id text
    )
  LOOP
    IF coalesce(trim(v_row.kode), '') = ''
      OR coalesce(trim(v_row.nama), '') = ''
      OR coalesce(trim(v_row.satuan), '') = ''
      OR coalesce(trim(v_row.kelompok), '') = '' THEN
      RAISE EXCEPTION 'Kode, nama, satuan, dan kelompok wajib diisi.';
    END IF;
    IF v_row.jenis_item NOT IN ('material', 'subkon_qc', 'upah', 'subkon_pm') THEN
      RAISE EXCEPTION 'Jenis item untuk kode % tidak valid.', v_row.kode;
    END IF;
    IF coalesce(v_row.harga_referensi, 0) < 0 THEN
      RAISE EXCEPTION 'Harga referensi untuk kode % tidak boleh negatif.', v_row.kode;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_existing
  FROM rbcost.produk p
  JOIN jsonb_to_recordset(p_produk) AS x(kode text)
    ON lower(p.kode) = lower(trim(x.kode));

  INSERT INTO rbcost.produk (
    kode, nama, satuan, kelompok, subkelompok, jenis_item,
    harga_referensi, aktif, sumber, sumber_id, diubah_pada
  )
  SELECT trim(x.kode), trim(x.nama), trim(x.satuan), trim(x.kelompok),
    trim(coalesce(x.subkelompok, '')), lower(trim(x.jenis_item)),
    coalesce(x.harga_referensi, 0), coalesce(x.aktif, true),
    v_sumber, nullif(trim(coalesce(x.sumber_id, '')), ''), now()
  FROM jsonb_to_recordset(p_produk) AS x(
    kode text, nama text, satuan text, kelompok text, subkelompok text,
    jenis_item text, harga_referensi numeric, aktif boolean, sumber_id text
  )
  ON CONFLICT (kode) DO UPDATE SET
    nama = EXCLUDED.nama,
    satuan = EXCLUDED.satuan,
    kelompok = EXCLUDED.kelompok,
    subkelompok = EXCLUDED.subkelompok,
    jenis_item = EXCLUDED.jenis_item,
    harga_referensi = EXCLUDED.harga_referensi,
    aktif = EXCLUDED.aktif,
    sumber = EXCLUDED.sumber,
    sumber_id = EXCLUDED.sumber_id,
    diubah_pada = now();

  PERFORM rbcost.catat_audit(
    NULL, 'master_produk', 'import_produk', 'produk', NULL, v_uid,
    jsonb_build_object('sumber', v_sumber, 'jumlah', v_total,
      'baru', v_total - v_existing, 'diperbarui', v_existing)
  );

  RETURN jsonb_build_object(
    'ok', true, 'jumlah', v_total,
    'baru', v_total - v_existing, 'diperbarui', v_existing
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_import_produk(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_import_produk(jsonb, text) TO authenticated;
