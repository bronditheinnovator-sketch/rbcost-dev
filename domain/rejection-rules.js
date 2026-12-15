export function validateRejectionReason(reason) {
  const value = String(reason ?? '').trim();
  if (value.length < 3) return { ok: false, message: 'Alasan penolakan minimal 3 karakter.' };
  if (value.length > 500) return { ok: false, message: 'Alasan penolakan maksimal 500 karakter.' };
  return { ok: true, value };
}
