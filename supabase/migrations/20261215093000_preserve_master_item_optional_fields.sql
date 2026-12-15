-- Preserve existing reference values when an import file omits optional columns.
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
    IF v_row.harga_referensi IS NOT NULL AND v_row.harga_referensi < 0 THEN
      RAISE EXCEPTION 'Harga referensi untuk kode % tidak boleh negatif.', v_row.kode;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_existing
  FROM rbcost.produk p
  JOIN jsonb_to_recordset(p_produk) AS x(kode text)
    ON p.kode = trim(x.kode);

  INSERT INTO rbcost.produk (
    kode, nama, satuan, kelompok, subkelompok, jenis_item,
    harga_referensi, aktif, sumber, sumber_id, diubah_pada
  )
  SELECT trim(x.kode), trim(x.nama), trim(x.satuan), trim(x.kelompok),
    coalesce(x.subkelompok, (SELECT p.subkelompok FROM rbcost.produk p WHERE p.kode = trim(x.kode)), ''),
    lower(trim(x.jenis_item)),
    coalesce(x.harga_referensi, (SELECT p.harga_referensi FROM rbcost.produk p WHERE p.kode = trim(x.kode)), 0),
    coalesce(x.aktif, (SELECT p.aktif FROM rbcost.produk p WHERE p.kode = trim(x.kode)), true),
    v_sumber,
    coalesce(nullif(trim(x.sumber_id), ''), (SELECT p.sumber_id FROM rbcost.produk p WHERE p.kode = trim(x.kode))),
    now()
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