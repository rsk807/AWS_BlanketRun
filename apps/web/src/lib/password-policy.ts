/**
 * Mirrors the user pool's password policy in infra/cognito.tf (8+ characters,
 * a lowercase letter and a number) so the form can explain a problem before
 * submitting. Cognito stays the authority; this is only early feedback.
 */
export function passwordProblems(pw: string): string[] {
  const out: string[] = [];
  if (pw.length < 8) out.push("at least 8 characters");
  if (!/[a-z]/.test(pw)) out.push("a lowercase letter");
  if (!/[0-9]/.test(pw)) out.push("a number");
  return out;
}
