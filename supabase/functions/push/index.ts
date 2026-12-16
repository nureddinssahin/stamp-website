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

// ---------- iPhone uygulaması (APNs) ----------
// Gizli ayarlar: APNS_KEY (.p8 dosyasının içi), APNS_KEY_ID, APNS_TEAM_ID. Yoksa iPhone uygulamasına bildirim gitmez, web etkilenmez.
const APNS = 'https://api.push.apple.com/3/device/';
const base64url = (data: string | ArrayBuffer) =>
  btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

// Apple anahtarı 20 dakikadan sık yenileyeni, 60 dakikadan eskisini reddeder
// Söz saklanır: aynı anda giden bildirimler tek anahtarı paylaşsın.
let apnsJwt: { value?: Promise<string>; at: number } = { at: 0 };
function apnsToken() {
  const now = Math.floor(Date.now() / 1000);
  if (!apnsJwt.value || now - apnsJwt.at >= 2400) {
    apnsJwt = { value: signApns(now), at: now };
    apnsJwt.value!.catch(() => { apnsJwt = { at: 0 }; });
  }
  return apnsJwt.value!;
}
async function signApns(now: number) {
  const der = Uint8Array.from(atob(Deno.env.get('APNS_KEY')!.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = base64url(JSON.stringify({ alg: 'ES256', kid: Deno.env.get('APNS_KEY_ID') }));
  const text = `${head}.${base64url(JSON.stringify({ iss: Deno.env.get('APNS_TEAM_ID'), iat: now }))}`;
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(text));
  return `${text}.${base64url(sign)}`;
}

async function sendApns(j: Record<string, string>) {
  if (!Deno.env.get('APNS_KEY')) return;
  const res = await fetch(j.endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      authorization: 'bearer ' + await apnsToken(),
      'apns-topic': 'com.glublu.app',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 1800),
      'apns-collapse-id': 'su',
    },
    body: JSON.stringify({ aps: { alert: { title: j.title, body: j.body }, sound: 'default' }, code: j.code }),
  });
  if (res.ok) return;
  const { reason } = await res.json().catch(() => ({}));
  if (res.status === 410 || reason === 'BadDeviceToken') await rpc('drop_push', { p_endpoint: j.endpoint });
  else console.error('apns', res.status, reason);
}

Deno.serve(async () => {
  // İlk çağrıda üretilen anahtar saklanır, sonrakilerde saklanan döner
  const fresh = webpush.generateVAPIDKeys();
  const keys = await rpc('init_push_keys', { p_public: fresh.publicKey, p_private: fresh.privateKey });
  const jobs = await rpc('claim_push');
  await Promise.allSettled(jobs.map(async (j: Record<string, string>) => {
    if (j.endpoint.startsWith(APNS)) return sendApns(j);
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
