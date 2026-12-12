-- RBCost · Migration 010: pre-register project access before first login.
-- Pending invitations remain private in the internal rbcost schema.
CREATE TABLE IF NOT EXISTS rbcost.akses_proyek_pending (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proyek_id uuid NOT NULL REFERENCES rbcost.proyek(id) ON DELETE CASCADE,
  email text NOT NULL,
  nama text NOT NULL DEFAULT '',
  peran text NOT NULL CHECK (peran IN ('pemohon', 'approver', 'qc')),
  aktif boolean NOT NULL DEFAULT true,
  dibuat_oleh uuid NOT NULL REFERENCES rbcost.pengguna(user_id),
  dibuat_pada timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proyek_id, email, peran)
);
REVOKE ALL ON rbcost.akses_proyek_pending FROM PUBLIC, anon, authenticated;
