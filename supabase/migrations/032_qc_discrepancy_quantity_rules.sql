-- Keep quantities rejected via return/price deduction out of the remaining receivable balance.
DO $$
DECLARE v_def text;
BEGIN
  v_def := pg_get_functiondef('public.rbcost_daftar_qc(uuid)'::regprocedure);
  v_def := replace(v_def,
    'k.status <> ''selesai''',
    '(k.status <> ''selesai'' OR k.tindak_lanjut NOT IN (''penggantian'',''kirim_susulan''))');
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.rbcost_catat_ketidaksesuaian_qc(uuid,numeric,text,text,text)'::regprocedure);
  v_def := replace(v_def,
    'k.status<>''selesai''',
    '(k.status<>''selesai'' OR k.tindak_lanjut NOT IN (''penggantian'',''kirim_susulan''))');
  EXECUTE v_def;
END $$;