ALTER TABLE rbcost.pengajuan
  DROP CONSTRAINT IF EXISTS pengajuan_status_check,
  ADD CONSTRAINT pengajuan_status_check
    CHECK (status = ANY (ARRAY['menunggu','disetujui','ditolak','dibatalkan']));

ALTER TABLE rbcost.pengajuan
  ADD COLUMN IF NOT EXISTS ditolak_oleh uuid REFERENCES rbcost.pengguna(user_id),
  ADD COLUMN IF NOT EXISTS ditolak_pada timestamptz;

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
          catatan = concat_ws(E'\\n', nullif(trim(coalesce(catatan,'')), ''), 'Alasan penolakan: ' || v_catatan),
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
