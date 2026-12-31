-- Rujukan saja, JANGAN dijalankan. Disalin dari database live pada 31 Desember 2026 karena isinya
-- berbeda dari migration di repo.

CREATE OR REPLACE FUNCTION public.rbcost_daftar_produk_admin(p_cari text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'rbcost', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := lower(trim(coalesce(p_cari, '')));
BEGIN
  IF NOT rbcost.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat melihat master produk.';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'kode', p.kode,
        'nama', p.nama,
        'satuan', p.satuan,
        'kelompok', p.kelompok,
        'subkelompok', p.subkelompok,
        'jenis_item', p.jenis_item,
        'harga_referensi', p.harga_referensi,
        'aktif', p.aktif,
        'sumber', p.sumber,
        'sumber_id', p.sumber_id,
        'diubah_pada', p.diubah_pada,

        'excel_kode', p.excel_kode,
        'excel_row', p.excel_row,
        'mekari_item_id', p.mekari_item_id,
        'mekari_kode_produk', p.mekari_kode_produk,
        'mekari_nama_produk', p.mekari_nama_produk,
        'mekari_satuan', p.mekari_satuan,
        'mekari_lv1', p.mekari_lv1,
        'mekari_lv2', p.mekari_lv2,
        'mekari_lv3', p.mekari_lv3
      )
      ORDER BY p.kelompok, p.subkelompok, p.nama
    )
    FROM rbcost.produk p
    WHERE
      v_q = ''
      OR lower(concat_ws(' ',
        p.kode,
        p.nama,
        p.kelompok,
        p.subkelompok,
        p.excel_kode,
        p.mekari_item_id,
        p.mekari_kode_produk,
        p.mekari_nama_produk,
        p.mekari_lv1,
        p.mekari_lv2,
        p.mekari_lv3
      )) LIKE '%' || v_q || '%'
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.rbcost_sesi()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'rbcost', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_user rbcost.pengguna%ROWTYPE;
  v_projects jsonb;
  v_email text;
  v_pending record;
  v_linked_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Belum login.';
  END IF;

  SELECT lower(email) INTO v_email
  FROM auth.users
  WHERE id = v_uid AND email_confirmed_at IS NOT NULL;

  -- Link only active invitations matching this authenticated, verified email.
  IF v_email IS NOT NULL THEN
    FOR v_pending IN
      SELECT * FROM rbcost.akses_proyek_pending
      WHERE email = v_email AND aktif = true
      ORDER BY dibuat_pada
      FOR UPDATE
    LOOP
      INSERT INTO rbcost.pengguna (user_id, email, nama, is_admin, aktif)
      VALUES (
        v_uid,
        v_email,
        coalesce(nullif(trim(v_pending.nama), ''), split_part(v_email, '@', 1)),
        false,
        true
      )
      ON CONFLICT (user_id) DO UPDATE
      SET email = EXCLUDED.email,
          nama = coalesce(nullif(trim(v_pending.nama), ''), rbcost.pengguna.nama),
          aktif = true;

      INSERT INTO rbcost.akses_proyek (proyek_id, user_id, peran, aktif)
      VALUES (v_pending.proyek_id, v_uid, v_pending.peran, true)
      ON CONFLICT (proyek_id, user_id, peran) DO UPDATE
      SET aktif = true;

      DELETE FROM rbcost.akses_proyek_pending WHERE id = v_pending.id;
    END LOOP;
  END IF;

  SELECT * INTO v_user
  FROM rbcost.pengguna
  WHERE user_id = v_uid AND aktif = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun Anda belum terdaftar atau nonaktif. Hubungi Admin.';
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'kode', p.kode,
      'nama', p.nama,
      'peran', CASE
        WHEN v_user.is_admin THEN jsonb_build_array('admin')
        ELSE (
          SELECT coalesce(jsonb_agg(ap.peran ORDER BY ap.peran), '[]'::jsonb)
          FROM rbcost.akses_proyek ap
          WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true
        )
      END
    ) ORDER BY p.kode
  ), '[]'::jsonb)
  INTO v_projects
  FROM rbcost.proyek p
  WHERE p.aktif = true
    AND (
      v_user.is_admin
      OR EXISTS (
        SELECT 1 FROM rbcost.akses_proyek ap
        WHERE ap.proyek_id = p.id AND ap.user_id = v_uid AND ap.aktif = true
      )
    );

  RETURN jsonb_build_object(
    'user_id', v_user.user_id,
    'email', v_user.email,
    'nama', v_user.nama,
    'is_admin', v_user.is_admin,
    'proyek', v_projects
  );
END;
$function$;
