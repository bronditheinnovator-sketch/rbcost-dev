ALTER TABLE rbcost.pengajuan
  ADD COLUMN IF NOT EXISTS alasan_penolakan text;

CREATE OR REPLACE FUNCTION public.rbcost_aksi_pengajuan(
  p_pengajuan_id uuid,
  p_aksi text,
  p_catatan text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pr rbcost.pengajuan%ROWTYPE;
  v_item record;
  v_sisa numeric(18,2);
  v_catatan text := trim(coalesce(p_catatan, ''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;

  SELECT * INTO v_pr
  FROM rbcost.pengajuan
  WHERE id = p_pengajuan_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Pengajuan tidak ditemukan.'; END IF;
  IF v_pr.status <> 'menunggu' THEN RAISE EXCEPTION 'Pengajuan sudah diproses.'; END IF;

  IF p_aksi IN ('setujui', 'tolak') THEN
    IF NOT (rbcost.boleh_proyek(v_pr.proyek_id, 'approver', v_uid) OR rbcost.is_admin(v_uid)) THEN
      RAISE EXCEPTION 'Peran Approver diperlukan untuk memproses pengajuan.';
    END IF;
    IF v_pr.pemohon_id = v_uid AND NOT rbcost.is_admin(v_uid) THEN
      RAISE EXCEPTION 'Pemohon tidak boleh memproses pengajuannya sendiri.';
    END IF;

    IF p_aksi = 'tolak' THEN
      IF char_length(v_catatan) < 3 OR char_length(v_catatan) > 500 THEN
        RAISE EXCEPTION 'Alasan penolakan wajib 3–500 karakter.';
      END IF;

      UPDATE rbcost.pengajuan
      SET status = 'ditolak', ditolak_oleh = v_uid, ditolak_pada = now(),
          alasan_penolakan = v_catatan,
          versi = versi + 1, diubah_pada = now()
      WHERE id = p_pengajuan_id;

      PERFORM rbcost.catat_audit(
        v_pr.proyek_id, 'pengajuan', 'tolak_pengajuan', 'pengajuan', p_pengajuan_id, v_uid,
        jsonb_build_object('nomor', v_pr.nomor, 'alasan', v_catatan)
      );
    ELSE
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
    END IF;

  ELSIF p_aksi = 'batalkan' THEN
    IF NOT (v_pr.pemohon_id = v_uid OR rbcost.is_admin(v_uid)) THEN
      RAISE EXCEPTION 'Hanya Pemohon atau Admin yang dapat membatalkan pengajuan ini.';
    END IF;
    UPDATE rbcost.pengajuan
    SET status = 'dibatalkan', versi = versi + 1, diubah_pada = now()
    WHERE id = p_pengajuan_id;
    PERFORM rbcost.catat_audit(
      v_pr.proyek_id, 'pengajuan', 'batalkan_pengajuan', 'pengajuan', p_pengajuan_id, v_uid,
      jsonb_build_object('nomor', v_pr.nomor, 'catatan', left(v_catatan,300))
    );
  ELSE
    RAISE EXCEPTION 'Aksi tidak dikenal.';
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_pengajuan_id, 'aksi', p_aksi);
END;
$function$;

REVOKE ALL ON FUNCTION public.rbcost_aksi_pengajuan(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbcost_aksi_pengajuan(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_daftar_pengajuan(p_proyek_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'rbcost', 'pg_temp'
AS $function$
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
        pg.catatan, pg.alasan_penolakan, pg.ditolak_oleh, pg.ditolak_pada,
        pg.disetujui_oleh, pg.disetujui_pada, pg.dibuat_pada,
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
$function$;
