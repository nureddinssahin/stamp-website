// Sıradaki bildirimleri gönderir. Dışarıdan çağrılması zararsız: yalnızca bekleyenleri işler, veri döndürmez.
import * as webpush from 'npm:web-push@4.0.0';
import { createClient } from 'npm:@supabase/supabase-js@2';

const secrets = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const db = createClient(Deno.env.get('SUPABASE_URL')!, secrets.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function rpc(fn: string, args = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}

Deno.serve(async () => {
  // İlk çağrıda üretilen anahtar saklanır, sonrakilerde saklanan döner
  const fresh = webpush.generateVAPIDKeys();
  const keys = await rpc('init_push_keys', { p_public: fresh.publicKey, p_private: fresh.privateKey });
  const jobs = await rpc('claim_push');
  await Promise.allSettled(jobs.map(async (j: Record<string, string>) => {
    const req = webpush.generateRequestDetails(
      { endpoint: j.endpoint, keys: { p256dh: j.p256dh, auth: j.auth } },
      JSON.stringify({ title: j.title, body: j.body, code: j.code }),
      { vapidDetails: { subject: 'https://www.stampapp.online', ...keys }, TTL: 1800, urgency: 'high' },
    );
    const res = await fetch(j.endpoint, { method: 'POST', headers: req.headers, body: req.body, redirect: 'error' });
    if (res.status === 404 || res.status === 410) await rpc('drop_push', { p_endpoint: j.endpoint });
    else if (!res.ok) console.error(res.status, await res.text());
  }));
  return new Response('ok');
});
