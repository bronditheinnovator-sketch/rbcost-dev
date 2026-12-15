-- =============================================================================
-- Uji Aman RPC Sesi, Proyek, & Transfer Budget (ROLLBACK TEST)
-- Mensimulasikan user login (`request.jwt.claim.sub`) dalam transaksi yang dibatalkan.
-- =============================================================================

BEGIN;

-- 1. Buat user sintetis di auth.users & jadikan Admin awal
WITH u AS (
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'admin.uji@rbcost.local',
    'dummy',
    now(), now(), now()
  )
  RETURNING id
)
SELECT rbcost.daftarkan_admin_awal('admin.uji@rbcost.local', 'Admin Uji') FROM u;

-- 2. Simulasikan request datang sebagai user login tersebut
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);

-- 3. Buat proyek & 2 kategori budget lalu uji transfer seimbang Rp 2.000.000
DO $$
DECLARE
  v_proyek_id uuid;
  v_k1 uuid;
  v_k2 uuid;
  v_res jsonb;
  v_duplicate jsonb;
  v_sesi jsonb;
  v_list jsonb;
BEGIN
  v_proyek_id := public.rbcost_simpan_proyek('PRJ-UJI', 'Proyek Rollback RPC', NULL);

  INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget, nilai_komitmen, nilai_aktual)
  VALUES (v_proyek_id, 'Material', 'Besi', 'Besi beton', 'material', 10000000, 1000000, 1000000)
  RETURNING id INTO v_k1;

  INSERT INTO rbcost.kategori_budget (proyek_id, kelompok, subkelompok, nama, jenis_item, nilai_budget)
  VALUES (v_proyek_id, 'Material', 'Finishing', 'Cat dinding', 'material', 5000000)
  RETURNING id INTO v_k2;

  v_res := public.rbcost_transfer_budget(v_proyek_id, v_k1, v_k2, 2000000, 'Penyesuaian pengecatan', 'op-test-001');

  -- Retry payload yang identik harus mengembalikan transfer yang sama.
  v_duplicate := public.rbcost_transfer_budget(v_proyek_id, v_k1, v_k2, 2000000, 'Penyesuaian pengecatan', 'op-test-001');
  IF v_duplicate->>'id' IS DISTINCT FROM v_res->>'id'
    OR v_duplicate->>'idempotent' IS DISTINCT FROM 'true'
  THEN
    RAISE EXCEPTION 'Retry idempoten tidak mengembalikan transfer yang sama.';
  END IF;

  -- Reuse key dengan payload berbeda harus ditolak.
  BEGIN
    PERFORM public.rbcost_transfer_budget(v_proyek_id, v_k1, v_k2, 1000000, 'Payload berbeda', 'op-test-001');
    RAISE EXCEPTION 'Idempotency key conflict was not rejected.';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Idempotency key sudah digunakan untuk operasi transfer yang berbeda.' THEN
      RAISE;
    END IF;
  END;

  v_sesi := public.rbcost_sesi();
  v_list := public.rbcost_daftar_budget(v_proyek_id);

  RAISE NOTICE 'Transfer: % | Retry: % | Proyek di sesi: % | Kategori: %',
    v_res, v_duplicate, jsonb_array_length(v_sesi->'proyek'), jsonb_array_length(v_list);
END;
$$;

SELECT
  nama,
  nilai_budget,
  rbcost.sisa_kategori(id) AS sisa
FROM rbcost.kategori_budget
WHERE proyek_id = (SELECT id FROM rbcost.proyek WHERE kode = 'PRJ-UJI')
ORDER BY nama;

ROLLBACK;
