-- Preserve financial integrity: an order with any QC receipt history cannot be deleted.
-- QC receipts may already have moved committed value into actual budget.
CREATE OR REPLACE FUNCTION rbcost.cegah_hapus_pemesanan_setelah_qc()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = rbcost, pg_temp
AS $$
BEGIN
  IF OLD.dihapus_pada IS NULL AND NEW.dihapus_pada IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM rbcost.pemesanan_item pi
       JOIN rbcost.penerimaan_qc q ON q.pemesanan_item_id = pi.id
       WHERE pi.pemesanan_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'Pemesanan tidak dapat dihapus karena sudah memiliki riwayat penerimaan QC. Pertahankan riwayat dan koreksi melalui proses lanjutan.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cegah_hapus_pemesanan_setelah_qc ON rbcost.pemesanan;
CREATE TRIGGER trg_cegah_hapus_pemesanan_setelah_qc
BEFORE UPDATE OF dihapus_pada ON rbcost.pemesanan
FOR EACH ROW
EXECUTE FUNCTION rbcost.cegah_hapus_pemesanan_setelah_qc();
