// Only trusted server callers may invoke provider-backed legacy email endpoints.
// The public Supabase API key is never an authorization credential for email.
export async function authorizeEmailService(req: Request, secret: string | undefined) {
  const deny = (status: number, error: string) => new Response(JSON.stringify({ error }), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
  if (req.method !== 'POST') return deny(405, 'METHOD_NOT_ALLOWED');
  if (typeof secret !== 'string' || secret.length < 32) return deny(503, 'EMAIL_SERVICE_UNAVAILABLE');
  const supplied = req.headers.get('x-email-service-token') || '';
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [expected, actual] = await Promise.all([digest(secret), digest(supplied)]);
  let different = 0;
  for (let i = 0; i < expected.length; i++) different |= expected[i] ^ actual[i];
  if (different) return deny(401, 'EMAIL_SERVICE_AUTH_REQUIRED');
  return null;
}
