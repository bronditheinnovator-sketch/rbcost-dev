-- RBCost · Biaya tanpa QC menjadi Aktual saat Pemesanan ditutup.
--
-- QC hanya berlaku untuk Material, dan selama ini hanya persetujuan QC yang memindahkan
-- Komitmen ke Aktual. Akibatnya Upah, Subkon PM, dan Subkon Purlog tetap menjadi Komitmen
-- walaupun Pemesanan sudah Closed. Sisa budget tidak berubah oleh perbaikan ini, karena
-- nilai yang sama dikurangkan dari Komitmen dan ditambahkan ke Aktual.
--
-- Bagian 4 mengoreksi Pemesanan yang sudah Closed. Aman dijalankan ulang: item yang nilainya
-- sudah diterapkan dilewati.

BEGIN;

-- 1. Pindahkan sisa nilai item non-Material dari Komitmen ke Aktual.
CREATE OR REPLACE FUNCTION rbcost.terapkan_aktual_nonqc(p_pemesanan_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_row record;
  v_komitmen numeric(18,2);
  v_total numeric(18,2) := 0;
BEGIN
  PERFORM 1 FROM rbcost.pemesanan_item
  WHERE pemesanan_id = p_pemesanan_id AND jenis_item <> 'material'
  ORDER BY id FOR UPDATE;

  FOR v_row IN
    SELECT kategori_id, sum(round(qty * harga_aktual, 2) - nilai_aktual_diterapkan) AS jumlah
    FROM rbcost.pemesanan_item
    WHERE pemesanan_id = p_pemesanan_id
      AND jenis_item <> 'material'
      AND round(qty * harga_aktual, 2) > nilai_aktual_diterapkan
    GROUP BY kategori_id
    ORDER BY kategori_id
  LOOP
    SELECT nilai_komitmen INTO v_komitmen
    FROM rbcost.kategori_budget WHERE id = v_row.kategori_id FOR UPDATE;

    -- Toleransi Rp 1 hanya untuk selisih pembulatan.
    IF v_komitmen + 1 < v_row.jumlah THEN
      RAISE EXCEPTION 'Komitmen kategori (Rp %) lebih kecil dari nilai Pemesanan yang akan menjadi Aktual (Rp %).',
        v_komitmen, v_row.jumlah;
    END IF;

    UPDATE rbcost.kategori_budget
    SET nilai_komitmen = greatest(0, nilai_komitmen - v_row.jumlah),
        nilai_aktual = nilai_aktual + v_row.jumlah,
        versi = versi + 1, diubah_pada = now()
    WHERE id = v_row.kategori_id;
    v_total := v_total + v_row.jumlah;
  END LOOP;

  UPDATE rbcost.pemesanan_item
  SET nilai_aktual_diterapkan = round(qty * harga_aktual, 2)
  WHERE pemesanan_id = p_pemesanan_id
    AND jenis_item <> 'material'
    AND round(qty * harga_aktual, 2) > nilai_aktual_diterapkan;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION rbcost.terapkan_aktual_nonqc(uuid) FROM PUBLIC, anon, authenticated;

-- 2. Jalankan otomatis setiap kali Pemesanan menjadi Closed.
CREATE OR REPLACE FUNCTION rbcost.aktual_nonqc_saat_tutup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_total numeric(18,2);
BEGIN
  v_total := rbcost.terapkan_aktual_nonqc(NEW.id);
  IF v_total > 0 THEN
    PERFORM rbcost.catat_audit(NEW.proyek_id, 'pemesanan', 'terapkan_aktual_nonqc',
      'pemesanan', NEW.id, auth.uid(), jsonb_build_object('nilai', v_total));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION rbcost.aktual_nonqc_saat_tutup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_aktual_nonqc_saat_tutup ON rbcost.pemesanan;
CREATE TRIGGER trg_aktual_nonqc_saat_tutup
AFTER UPDATE OF status ON rbcost.pemesanan
FOR EACH ROW
WHEN (NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed')
EXECUTE FUNCTION rbcost.aktual_nonqc_saat_tutup();

-- 3. Sama seperti riwayat QC: Pemesanan yang nilainya sudah menjadi Aktual tidak dapat dihapus.
CREATE OR REPLACE FUNCTION rbcost.cegah_hapus_pemesanan_setelah_aktual()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = rbcost, pg_temp
AS $$
BEGIN
  IF OLD.dihapus_pada IS NULL AND NEW.dihapus_pada IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM rbcost.pemesanan_item
       WHERE pemesanan_id = OLD.id AND nilai_aktual_diterapkan > 0
     ) THEN
    RAISE EXCEPTION 'Pemesanan tidak dapat dihapus karena nilainya sudah tercatat sebagai Aktual.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cegah_hapus_pemesanan_setelah_aktual ON rbcost.pemesanan;
CREATE TRIGGER trg_cegah_hapus_pemesanan_setelah_aktual
BEFORE UPDATE OF dihapus_pada ON rbcost.pemesanan
FOR EACH ROW
EXECUTE FUNCTION rbcost.cegah_hapus_pemesanan_setelah_aktual();

-- 4. Koreksi Pemesanan yang sudah Closed sebelum perbaikan ini.
DO $$
DECLARE
  v_pm record;
  v_nilai numeric(18,2);
BEGIN
  FOR v_pm IN
    SELECT id, proyek_id FROM rbcost.pemesanan
    WHERE status = 'closed' AND dihapus_pada IS NULL
    ORDER BY id FOR UPDATE
  LOOP
    v_nilai := rbcost.terapkan_aktual_nonqc(v_pm.id);
    IF v_nilai > 0 THEN
      PERFORM rbcost.catat_audit(v_pm.proyek_id, 'pemesanan', 'koreksi_aktual_nonqc',
        'pemesanan', v_pm.id, auth.uid(), jsonb_build_object('nilai', v_nilai));
    END IF;
  END LOOP;
END;
$$;

COMMIT;
