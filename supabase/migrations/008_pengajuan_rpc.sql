-- RBCost Pengajuan: project-scoped read, atomic submit, latest-budget approval.
CREATE OR REPLACE FUNCTION public.rbcost_pengajuan_data(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;

  RETURN jsonb_build_object(
    'kategori', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', k.id, 'kelompok', k.kelompok, 'subkelompok', k.subkelompok,
        'nama', k.nama, 'jenis_item', k.jenis_item, 'nilai_budget', k.nilai_budget,
        'nilai_komitmen', k.nilai_komitmen, 'nilai_aktual', k.nilai_aktual,
        'sisa', k.nilai_budget - k.nilai_komitmen - k.nilai_aktual, 'versi', k.versi
      ) ORDER BY k.kelompok, k.subkelompok, k.nama)
      FROM rbcost.kategori_budget k WHERE k.proyek_id = p_proyek_id
    ), '[]'::jsonb),
    'produk', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pr.id, 'kode', pr.kode, 'nama', pr.nama, 'satuan', pr.satuan,
        'kelompok', pr.kelompok, 'subkelompok', pr.subkelompok,
        'jenis_item', pr.jenis_item, 'harga_referensi', pr.harga_referensi
      ) ORDER BY pr.kelompok, pr.nama)
      FROM rbcost.produk pr WHERE pr.aktif = true
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_pengajuan(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT rbcost.boleh_proyek(p_proyek_id, NULL, v_uid) THEN
    RAISE EXCEPTION 'Anda tidak punya akses ke proyek ini.';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(q) ORDER BY q.dibuat_pada DESC)
    FROM (
      SELECT
        pg.id, pg.nomor, pg.proyek_id, pg.pemohon_id, pg.status, pg.versi,
        pg.catatan, pg.disetujui_oleh, pg.disetujui_pada, pg.dibuat_pada,
        u.nama AS nama_pemohon, u.email AS email_pemohon,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', i.id, 'kategori_id', i.kategori_id, 'produk_id', i.produk_id,
            'nama_item', i.nama_item, 'jenis_item', i.jenis_item,
            'keterangan_pekerjaan', i.keterangan_pekerjaan, 'qty', i.qty,
            'satuan', i.satuan, 'harga_satuan', i.harga_satuan, 'subtotal', i.subtotal,
            'kategori_nama', k.nama, 'kelompok', k.kelompok
          ) ORDER BY i.id)
          FROM rbcost.pengajuan_item i
          JOIN rbcost.kategori_budget k ON k.id = i.kategori_id
          WHERE i.pengajuan_id = pg.id
        ), '[]'::jsonb) AS items,
        COALESCE((
          SELECT sum(i.subtotal) FROM rbcost.pengajuan_item i WHERE i.pengajuan_id = pg.id
        ), 0) AS total
      FROM rbcost.pengajuan pg
      JOIN rbcost.pengguna u ON u.user_id = pg.pemohon_id
      WHERE pg.proyek_id = p_proyek_id
        AND (rbcost.is_admin(v_uid) OR pg.pemohon_id = v_uid OR rbcost.boleh_proyek(p_proyek_id, 'approver', v_uid))
    ) q
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_simpan_pengajuan(
  p_proyek_id uuid,
  p_items jsonb,
  p_catatan text DEFAULT '',
  p_operation_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_nomor text;
  v_existing rbcost.pengajuan%ROWTYPE;
  v_item record;
  v_total numeric(18,2);
  v_sisa numeric(18,2);
  v_operation_id text := nullif(trim(coalesce(p_operation_id, '')), '');
BEGIN
  IF NOT (
    rbcost.boleh_proyek(p_proyek_id, 'pemohon', v_uid)
    OR rbcost.is_admin(v_uid)
  ) THEN
    RAISE EXCEPTION 'Peran Pemohon diperlukan untuk membuat pengajuan.';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Tambahkan minimal satu item pengajuan.';
  END IF;
  IF char_length(trim(coalesce(p_catatan, ''))) > 1000 THEN
    RAISE EXCEPTION 'Catatan maksimal 1.000 karakter.';
  END IF;

  IF v_operation_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_operation_id, 0));
    SELECT * INTO v_existing FROM rbcost.pengajuan WHERE operation_id = v_operation_id;
    IF FOUND THEN
      IF v_existing.proyek_id <> p_proyek_id OR v_existing.pemohon_id <> v_uid THEN
        RAISE EXCEPTION 'Operation ID sudah digunakan oleh pengajuan lain.';
      END IF;
      RETURN jsonb_build_object('ok', true, 'id', v_existing.id, 'nomor', v_existing.nomor, 'idempotent', true);
    END IF;
  END IF;

  -- Lock all affected categories in stable order to serialize concurrent submissions/approvals.
  PERFORM 1
  FROM rbcost.kategori_budget k
  WHERE k.proyek_id = p_proyek_id
    AND k.id IN (
      SELECT DISTINCT (x->>'kategori_id')::uuid
      FROM jsonb_array_elements(p_items) x
    )
  ORDER BY k.id
  FOR UPDATE;

  FOR v_item IN
    SELECT x.*
    FROM jsonb_to_recordset(p_items) AS x(
      kategori_id uuid, produk_id uuid, nama_item text, jenis_item text,
      keterangan_pekerjaan text, qty numeric, satuan text, harga_satuan numeric
    )
  LOOP
    IF coalesce(trim(v_item.nama_item), '') = '' OR coalesce(trim(v_item.satuan), '') = '' THEN
      RAISE EXCEPTION 'Nama item dan satuan wajib diisi.';
    END IF;
    IF v_item.qty IS NULL OR v_item.qty <= 0 OR v_item.harga_satuan IS NULL OR v_item.harga_satuan <= 0 THEN
      RAISE EXCEPTION 'Jumlah dan harga satuan harus lebih dari 0.';
    END IF;
    IF v_item.jenis_item NOT IN ('material','subkon_qc','upah','subkon_pm') THEN
      RAISE EXCEPTION 'Jenis item tidak valid.';
    END IF;
    IF v_item.jenis_item IN ('upah','subkon_pm')
       AND char_length(trim(coalesce(v_item.keterangan_pekerjaan,''))) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'Keterangan Upah/Subkon PM wajib 3–300 karakter.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM rbcost.kategori_budget k
      WHERE k.id = v_item.kategori_id
        AND k.proyek_id = p_proyek_id
        AND k.jenis_item = v_item.jenis_item
    ) THEN
      RAISE EXCEPTION 'Kategori budget tidak valid atau jenis item tidak sesuai.';
    END IF;
    IF v_item.produk_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM rbcost.produk pr
      WHERE pr.id = v_item.produk_id AND pr.aktif = true
        AND pr.jenis_item = v_item.jenis_item
    ) THEN
      RAISE EXCEPTION 'Produk tidak aktif atau jenis item tidak sesuai.';
    END IF;
  END LOOP;

  FOR v_item IN
    SELECT (x->>'kategori_id')::uuid AS kategori_id,
           sum((x->>'qty')::numeric * (x->>'harga_satuan')::numeric) AS jumlah
    FROM jsonb_array_elements(p_items) x
    GROUP BY (x->>'kategori_id')::uuid
  LOOP
    SELECT nilai_budget - nilai_aktual - nilai_komitmen INTO v_sisa
    FROM rbcost.kategori_budget
    WHERE id = v_item.kategori_id AND proyek_id = p_proyek_id;
    IF v_item.jumlah > greatest(0, coalesce(v_sisa, 0)) THEN
      RAISE EXCEPTION 'Nilai item melebihi sisa budget kategori (tersedia Rp %, diajukan Rp %).',
        greatest(0, coalesce(v_sisa, 0)), v_item.jumlah;
    END IF;
  END LOOP;

  v_nomor := 'PR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  INSERT INTO rbcost.pengajuan (nomor, proyek_id, pemohon_id, catatan, operation_id)
  VALUES (v_nomor, p_proyek_id, v_uid, trim(coalesce(p_catatan,'')), v_operation_id)
  RETURNING id INTO v_id;

  INSERT INTO rbcost.pengajuan_item (
    pengajuan_id, kategori_id, produk_id, nama_item, jenis_item,
    keterangan_pekerjaan, qty, satuan, harga_satuan
  )
  SELECT v_id, (x->>'kategori_id')::uuid, nullif(x->>'produk_id','')::uuid,
         trim(x->>'nama_item'), x->>'jenis_item',
         trim(coalesce(x->>'keterangan_pekerjaan','')),
         (x->>'qty')::numeric, trim(x->>'satuan'), (x->>'harga_satuan')::numeric
  FROM jsonb_array_elements(p_items) x;

  PERFORM rbcost.catat_audit(
    p_proyek_id, 'pengajuan', 'buat_pengajuan', 'pengajuan', v_id, v_uid,
    jsonb_build_object('nomor', v_nomor, 'jumlah_item', jsonb_array_length(p_items))
  );

  SELECT COALESCE(sum(i.subtotal),0) INTO v_total
  FROM rbcost.pengajuan_item i WHERE i.pengajuan_id = v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'nomor', v_nomor, 'total', v_total, 'idempotent', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbcost_aksi_pengajuan(
  p_pengajuan_id uuid,
  p_aksi text,
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pr rbcost.pengajuan%ROWTYPE;
  v_item record;
  v_sisa numeric(18,2);
BEGIN
  SELECT * INTO v_pr
  FROM rbcost.pengajuan
  WHERE id = p_pengajuan_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan tidak ditemukan.'; END IF;
  IF v_pr.status <> 'menunggu' THEN RAISE EXCEPTION 'Pengajuan sudah diproses.'; END IF;

  IF p_aksi = 'setujui' THEN
    IF NOT (rbcost.boleh_proyek(v_pr.proyek_id, 'approver', v_uid) OR rbcost.is_admin(v_uid)) THEN
      RAISE EXCEPTION 'Peran Approver diperlukan untuk menyetujui pengajuan.';
    END IF;
    IF v_pr.pemohon_id = v_uid AND NOT rbcost.is_admin(v_uid) THEN
      RAISE EXCEPTION 'Pemohon tidak boleh menyetujui pengajuannya sendiri.';
    END IF;

    PERFORM 1
    FROM rbcost.kategori_budget k
    WHERE k.proyek_id = v_pr.proyek_id
      AND k.id IN (SELECT DISTINCT kategori_id FROM rbcost.pengajuan_item WHERE pengajuan_id = p_pengajuan_id)
    ORDER BY k.id
    FOR UPDATE;

    FOR v_item IN
      SELECT i.kategori_id, sum(i.subtotal) AS jumlah
      FROM rbcost.pengajuan_item i
      WHERE i.pengajuan_id = p_pengajuan_id
      GROUP BY i.kategori_id
    LOOP
      SELECT nilai_budget - nilai_aktual - nilai_komitmen INTO v_sisa
      FROM rbcost.kategori_budget WHERE id = v_item.kategori_id AND proyek_id = v_pr.proyek_id;
      IF v_item.jumlah > greatest(0, coalesce(v_sisa,0)) THEN
        RAISE EXCEPTION 'Pengajuan tidak dapat disetujui: sisa budget terbaru tidak cukup (tersedia Rp %, dibutuhkan Rp %).',
          greatest(0,coalesce(v_sisa,0)), v_item.jumlah;
      END IF;
    END LOOP;

    UPDATE rbcost.kategori_budget k
    SET nilai_komitmen = k.nilai_komitmen + x.jumlah,
        versi = versi + 1, diubah_pada = now()
    FROM (
      SELECT kategori_id, sum(subtotal) AS jumlah
      FROM rbcost.pengajuan_item WHERE pengajuan_id = p_pengajuan_id GROUP BY kategori_id
    ) x
    WHERE k.id = x.kategori_id;

    UPDATE rbcost.pengajuan
    SET status = 'disetujui', disetujui_oleh = v_uid, disetujui_pada = now(),
        versi = versi + 1, diubah_pada = now()
    WHERE id = p_pengajuan_id;

    PERFORM rbcost.catat_audit(
      v_pr.proyek_id, 'pengajuan', 'setujui_pengajuan', 'pengajuan', p_pengajuan_id, v_uid,
      jsonb_build_object('nomor', v_pr.nomor)
    );
  ELSIF p_aksi = 'batalkan' THEN
    IF NOT (v_pr.pemohon_id = v_uid OR rbcost.boleh_proyek(v_pr.proyek_id, 'approver', v_uid) OR rbcost.is_admin(v_uid)) THEN
      RAISE EXCEPTION 'Anda tidak berhak membatalkan pengajuan ini.';
    END IF;
    UPDATE rbcost.pengajuan
    SET status = 'dibatalkan', versi = versi + 1, diubah_pada = now()
    WHERE id = p_pengajuan_id;
    PERFORM rbcost.catat_audit(
      v_pr.proyek_id, 'pengajuan', 'batalkan_pengajuan', 'pengajuan', p_pengajuan_id, v_uid,
      jsonb_build_object('nomor', v_pr.nomor, 'catatan', left(trim(coalesce(p_catatan,'')),300))
    );
  ELSE
    RAISE EXCEPTION 'Aksi tidak dikenal.';
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_pengajuan_id, 'aksi', p_aksi);
END;
$$;

REVOKE ALL ON FUNCTION public.rbcost_pengajuan_data(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_daftar_pengajuan(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_simpan_pengajuan(uuid, jsonb, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rbcost_aksi_pengajuan(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_pengajuan_data(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_daftar_pengajuan(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_simpan_pengajuan(uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rbcost_aksi_pengajuan(uuid, text, text) TO authenticated;
