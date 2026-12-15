-- Correct reservation predicate: only open replacement/supplement requests reserve ordered quantity.
DO $$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef('public.rbcost_daftar_qc(uuid)'::regprocedure);
  v_def := replace(v_def,
    $old$(k.status <> 'selesai' OR k.tindak_lanjut NOT IN ('penggantian','kirim_susulan'))$old$,
    $new$(k.status <> 'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$new$);
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text)'::regprocedure);
  v_def := replace(v_def,
    $old$(k.status<>'selesai' OR k.tindak_lanjut NOT IN ('penggantian','kirim_susulan'))$old$,
    $new$(k.status<>'selesai' AND k.tindak_lanjut IN ('penggantian','kirim_susulan'))$new$);
  EXECUTE v_def;
END $$;