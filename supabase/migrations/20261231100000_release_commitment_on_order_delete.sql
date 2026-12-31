-- RBCost · Lepaskan Komitmen saat Pemesanan dihapus.
--
-- Menghapus Pemesanan hanya mengisi dihapus_pada. Komitmen kategorinya tidak dikurangi,
-- sehingga sisa budget terlihat lebih kecil dari seharusnya.
--
-- Bagian 4 mengoreksi Pemesanan yang sudah dihapus, tetapi hanya jika angkanya cocok. Jika
-- tidak cocok, seluruh perubahan dibatalkan. Aman dijalankan ulang.

BEGIN;

-- Berhenti jika fungsi hapus di database ini sudah mengatur Komitmen sendiri,
-- supaya nilainya tidak dilepas dua kali.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rbcost_hapus_pemesanan'
      AND p.prosrc ILIKE '%nilai_komitmen%'
  ) THEN
    RAISE EXCEPTION 'rbcost_hapus_pemesanan sudah mengubah Komitmen. Migration ini tidak diperlukan.';
  END IF;
END;
$$;

-- 1. Penanda bahwa Komitmen Pemesanan yang dihapus sudah dilepas.
ALTER TABLE rbcost.pemesanan ADD COLUMN IF NOT EXISTS komitmen_dilepas_pada timestamptz;

-- 2. Lepaskan Komitmen saat Pemesanan dihapus.
CREATE OR REPLACE FUNCTION rbcost.lepas_komitmen_saat_hapus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_row record;
  v_komitmen numeric(18,2);
  v_total numeric(18,2) := 0;
BEGIN
  PERFORM 1 FROM rbcost.pemesanan_item WHERE pemesanan_id = NEW.id ORDER BY id FOR UPDATE;

  FOR v_row IN
    SELECT kategori_id, sum(greatest(0, round(qty * harga_aktual, 2) - nilai_aktual_diterapkan)) AS jumlah
    FROM rbcost.pemesanan_item
    WHERE pemesanan_id = NEW.id
    GROUP BY kategori_id
    ORDER BY kategori_id
  LOOP
    SELECT nilai_komitmen INTO v_komitmen
    FROM rbcost.kategori_budget WHERE id = v_row.kategori_id FOR UPDATE;

    -- Toleransi Rp 1 hanya untuk selisih pembulatan.
    IF v_komitmen + 1 < v_row.jumlah THEN
      RAISE EXCEPTION 'Komitmen kategori (Rp %) lebih kecil dari nilai Pemesanan yang dihapus (Rp %).',
        v_komitmen, v_row.jumlah;
    END IF;

    UPDATE rbcost.kategori_budget
    SET nilai_komitmen = greatest(0, nilai_komitmen - v_row.jumlah),
        versi = versi + 1, diubah_pada = now()
    WHERE id = v_row.kategori_id;
    v_total := v_total + v_row.jumlah;
  END LOOP;

  UPDATE rbcost.pemesanan SET komitmen_dilepas_pada = now() WHERE id = NEW.id;
  PERFORM rbcost.catat_audit(NEW.proyek_id, 'pemesanan', 'lepas_komitmen',
    'pemesanan', NEW.id, auth.uid(), jsonb_build_object('nilai', v_total));
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION rbcost.lepas_komitmen_saat_hapus() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_lepas_komitmen_saat_hapus ON rbcost.pemesanan;
CREATE TRIGGER trg_lepas_komitmen_saat_hapus
AFTER UPDATE OF dihapus_pada ON rbcost.pemesanan
FOR EACH ROW
WHEN (OLD.dihapus_pada IS NULL AND NEW.dihapus_pada IS NOT NULL AND NEW.komitmen_dilepas_pada IS NULL)
EXECUTE FUNCTION rbcost.lepas_komitmen_saat_hapus();

-- 3. Nilai item Pemesanan yang sudah dihapus tidak boleh berubah lagi. Tanpa ini, perubahan
--    harga yang masih menunggu dapat disetujui dan mengubah Komitmen yang sudah dilepas.
CREATE OR REPLACE FUNCTION rbcost.cegah_ubah_item_pemesanan_dihapus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM rbcost.pemesanan WHERE id = OLD.pemesanan_id AND dihapus_pada IS NOT NULL) THEN
    RAISE EXCEPTION 'Pemesanan sudah dihapus, jadi nilai itemnya tidak dapat diubah.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION rbcost.cegah_ubah_item_pemesanan_dihapus() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_cegah_ubah_item_pemesanan_dihapus ON rbcost.pemesanan_item;
CREATE TRIGGER trg_cegah_ubah_item_pemesanan_dihapus
BEFORE UPDATE OF qty, harga_aktual, nilai_aktual_diterapkan ON rbcost.pemesanan_item
FOR EACH ROW
EXECUTE FUNCTION rbcost.cegah_ubah_item_pemesanan_dihapus();

-- 4. Koreksi Pemesanan yang sudah dihapus sebelum perbaikan ini.
DO $$
DECLARE
  v_row record;
BEGIN
  LOCK TABLE rbcost.pemesanan, rbcost.pemesanan_item, rbcost.kategori_budget IN SHARE ROW EXCLUSIVE MODE;

  FOR v_row IN
    SELECT k.id, k.proyek_id, k.nama, k.nilai_komitmen, x.aktif, x.dihapus
    FROM rbcost.kategori_budget k
    JOIN (
      SELECT i.kategori_id,
        coalesce(sum(greatest(0, round(i.qty * i.harga_aktual, 2) - i.nilai_aktual_diterapkan))
          FILTER (WHERE pm.dihapus_pada IS NULL), 0) AS aktif,
        coalesce(sum(greatest(0, round(i.qty * i.harga_aktual, 2) - i.nilai_aktual_diterapkan))
          FILTER (WHERE pm.dihapus_pada IS NOT NULL AND pm.komitmen_dilepas_pada IS NULL), 0) AS dihapus
      FROM rbcost.pemesanan_item i
      JOIN rbcost.pemesanan pm ON pm.id = i.pemesanan_id
      GROUP BY i.kategori_id
    ) x ON x.kategori_id = k.id
    WHERE x.dihapus > 0
    ORDER BY k.id
  LOOP
    IF abs(v_row.nilai_komitmen - v_row.aktif - v_row.dihapus) <= 1 THEN
      UPDATE rbcost.kategori_budget
      SET nilai_komitmen = greatest(0, nilai_komitmen - v_row.dihapus),
          versi = versi + 1, diubah_pada = now()
      WHERE id = v_row.id;
      PERFORM rbcost.catat_audit(v_row.proyek_id, 'budget', 'koreksi_komitmen_pemesanan_dihapus',
        'kategori_budget', v_row.id, auth.uid(), jsonb_build_object('nilai', v_row.dihapus));
    ELSIF abs(v_row.nilai_komitmen - v_row.aktif) > 1 THEN
      RAISE EXCEPTION 'Kategori "%" perlu dicek manual: Komitmen Rp %, Pemesanan aktif Rp %, Pemesanan dihapus Rp %.',
        v_row.nama, v_row.nilai_komitmen, v_row.aktif, v_row.dihapus;
    END IF;
    -- Selain itu, Komitmen sudah sama dengan Pemesanan aktif: tidak ada yang perlu dilepas.
  END LOOP;

  UPDATE rbcost.pemesanan SET komitmen_dilepas_pada = now()
  WHERE dihapus_pada IS NOT NULL AND komitmen_dilepas_pada IS NULL;
END;
$$;

COMMIT;
