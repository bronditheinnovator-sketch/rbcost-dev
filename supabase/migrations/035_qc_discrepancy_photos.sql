-- Evidence photos for QC discrepancy records.
CREATE TABLE rbcost.foto_ketidaksesuaian_qc (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 ketidaksesuaian_id uuid NOT NULL REFERENCES rbcost.ketidaksesuaian_qc(id) ON DELETE RESTRICT,
 nama_file text NOT NULL CHECK(char_length(nama_file) BETWEEN 1 AND 255),
 mime_type text NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp')),
 ukuran_byte bigint NOT NULL CHECK(ukuran_byte>0 AND ukuran_byte<=10485760),
 storage_path text NOT NULL UNIQUE,
 diunggah_oleh uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
 dibuat_pada timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE rbcost.foto_ketidaksesuaian_qc ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rbcost.foto_ketidaksesuaian_qc FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.rbcost_catat_foto_ketidaksesuaian_qc(
 p_ketidaksesuaian_id uuid,p_nama_file text,p_mime_type text,p_ukuran_byte bigint,p_storage_path text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=rbcost,pg_temp
AS $$
DECLARE
 v_uid uuid:=auth.uid();
 v_issue rbcost.ketidaksesuaian_qc%ROWTYPE;
 v_item rbcost.pemesanan_item%ROWTYPE;
 v_pm rbcost.pemesanan%ROWTYPE;
 v_id uuid;
BEGIN
 IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi login diperlukan.'; END IF;
 SELECT * INTO v_issue FROM rbcost.ketidaksesuaian_qc WHERE id=p_ketidaksesuaian_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ketidaksesuaian tidak ditemukan.'; END IF;
 SELECT * INTO v_item FROM rbcost.pemesanan_item WHERE id=v_issue.pemesanan_item_id;
 SELECT * INTO v_pm FROM rbcost.pemesanan WHERE id=v_item.pemesanan_id;
 IF NOT (rbcost.boleh_proyek(v_pm.proyek_id,'pemohon',v_uid)
   OR rbcost.boleh_proyek(v_pm.proyek_id,'approver',v_uid) OR rbcost.is_admin(v_uid)) THEN
   RAISE EXCEPTION 'Akses proyek diperlukan untuk mengunggah bukti.';
 END IF;
 IF p_nama_file IS NULL OR char_length(p_nama_file)<1 OR char_length(p_nama_file)>255
   OR p_mime_type NOT IN ('image/jpeg','image/png','image/webp')
   OR p_ukuran_byte IS NULL OR p_ukuran_byte<=0 OR p_ukuran_byte>10485760
   OR p_storage_path IS NULL OR p_storage_path NOT LIKE v_pm.proyek_id::text||'/qc-discrepancy/'||p_ketidaksesuaian_id::text||'/%' THEN
   RAISE EXCEPTION 'Metadata foto tidak valid.';
 END IF;
 INSERT INTO rbcost.foto_ketidaksesuaian_qc(ketidaksesuaian_id,nama_file,mime_type,ukuran_byte,storage_path,diunggah_oleh)
 VALUES(p_ketidaksesuaian_id,p_nama_file,p_mime_type,p_ukuran_byte,p_storage_path,v_uid)
 RETURNING id INTO v_id;
 RETURN jsonb_build_object('ok',true,'id',v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.rbcost_catat_foto_ketidaksesuaian_qc(uuid,text,text,bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.rbcost_catat_foto_ketidaksesuaian_qc(uuid,text,text,bigint,text) TO authenticated;

DO $$
DECLARE v_def text;
BEGIN
 v_def:=pg_get_functiondef('public.rbcost_daftar_qc(uuid)'::regprocedure);
 v_def:=replace(v_def,
   '''catatan_penyelesaian'',k.catatan_penyelesaian,',
   '''catatan_penyelesaian'',k.catatan_penyelesaian,
          ''foto'',COALESCE((SELECT jsonb_agg(jsonb_build_object(''id'',f.id,''nama_file'',f.nama_file,''storage_path'',f.storage_path) ORDER BY f.dibuat_pada)
            FROM rbcost.foto_ketidaksesuaian_qc f WHERE f.ketidaksesuaian_id=k.id),''[]''::jsonb),');
 EXECUTE v_def;
END $$;