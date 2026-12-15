-- Automatically submit a fully paid order for Approver review once all required proofs and price decisions are complete.
CREATE OR REPLACE FUNCTION rbcost.coba_ajukan_review_otomatis()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rbcost, pg_temp
AS $$
DECLARE
  v_order_id uuid;
  v_pm rbcost.pemesanan%ROWTYPE;
  v_total numeric(18,2);
  v_paid numeric(18,2);
  v_missing_count integer;
  v_pending_changes integer;
  v_actor uuid := auth.uid();
BEGIN
  IF TG_TABLE_NAME = 'pembayaran_vendor' OR TG_TABLE_NAME = 'bukti_pemesanan' THEN
    v_order_id := NEW.pemesanan_id;
  ELSIF TG_TABLE_NAME = 'perubahan_harga_item' THEN
    SELECT pemesanan_id INTO v_order_id
    FROM rbcost.pemesanan_item WHERE id = NEW.pemesanan_item_id;
  ELSE
    RETURN NEW;
  END IF;

  IF v_order_id IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO v_pm FROM rbcost.pemesanan
  WHERE id = v_order_id AND dihapus_pada IS NULL
  FOR UPDATE;
  IF NOT FOUND OR v_pm.status <> 'open' THEN RETURN NEW; END IF;

  SELECT COALESCE(sum(qty * harga_aktual), 0)
    INTO v_total FROM rbcost.pemesanan_item WHERE pemesanan_id = v_order_id;
  SELECT COALESCE(sum(jumlah), 0)
    INTO v_paid FROM rbcost.pembayaran_vendor
    WHERE pemesanan_id = v_order_id AND dibatalkan = false;

  IF v_paid + 0.005 < v_total THEN RETURN NEW; END IF;

  SELECT count(*) INTO v_missing_count
  FROM (VALUES ('dana_masuk'), ('transfer_vendor'), ('kuitansi')) required(kind)
  WHERE NOT EXISTS (
    SELECT 1 FROM rbcost.bukti_pemesanan b
    WHERE b.pemesanan_id = v_order_id
      AND b.jenis_bukti = required.kind
      AND b.dihapus = false
  );
  IF v_missing_count > 0 THEN RETURN NEW; END IF;

  SELECT count(*) INTO v_pending_changes
  FROM rbcost.perubahan_harga_item c
  JOIN rbcost.pemesanan_item i ON i.id = c.pemesanan_item_id
  WHERE i.pemesanan_id = v_order_id AND c.status = 'menunggu';
  IF v_pending_changes > 0 THEN RETURN NEW; END IF;

  UPDATE rbcost.pemesanan
  SET status = 'need_review', alasan_kembali = NULL, diubah_pada = now()
  WHERE id = v_order_id AND status = 'open';

  IF FOUND THEN
    PERFORM rbcost.catat_audit(
      v_pm.proyek_id, 'pemesanan', 'ajukan_review_otomatis',
      'pemesanan', v_order_id, v_actor,
      jsonb_build_object('total', v_total, 'total_dibayar', v_paid,
        'pemicu', TG_TABLE_NAME)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_review_after_payment ON rbcost.pembayaran_vendor;
CREATE TRIGGER trg_auto_review_after_payment
AFTER INSERT OR UPDATE OF dibatalkan ON rbcost.pembayaran_vendor
FOR EACH ROW EXECUTE FUNCTION rbcost.coba_ajukan_review_otomatis();

DROP TRIGGER IF EXISTS trg_auto_review_after_proof ON rbcost.bukti_pemesanan;
CREATE TRIGGER trg_auto_review_after_proof
AFTER INSERT OR UPDATE OF dihapus ON rbcost.bukti_pemesanan
FOR EACH ROW EXECUTE FUNCTION rbcost.coba_ajukan_review_otomatis();

DROP TRIGGER IF EXISTS trg_auto_review_after_price_decision ON rbcost.perubahan_harga_item;
CREATE TRIGGER trg_auto_review_after_price_decision
AFTER UPDATE OF status ON rbcost.perubahan_harga_item
FOR EACH ROW EXECUTE FUNCTION rbcost.coba_ajukan_review_otomatis();

REVOKE ALL ON FUNCTION rbcost.coba_ajukan_review_otomatis() FROM PUBLIC, anon, authenticated;
