// App Store Connect anahtarını Mac sırası beklemeden dener ve neyin yanlış olduğunu söyler. Gizli değerleri yazmaz.
import { createPrivateKey, sign } from 'node:crypto';

const fail = (text) => {
  console.log('::error::' + text);
  process.exit(1);
};
const { ASC_KEY = '', ASC_KEY_ID = '', ASC_ISSUER_ID = '', APPLE_TEAM_ID = '' } = process.env;
const kid = ASC_KEY_ID.trim(), iss = ASC_ISSUER_ID.trim();
if (!/^[A-Z0-9]{10}$/.test(kid)) fail('ASC_KEY_ID 10 karakter olmalı (büyük harf ve rakam). Issuer ID ile karışmış olabilir.');
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(iss)) fail('ASC_ISSUER_ID tireli, 36 karakterlik uzun kod olmalı.');
if (!/^[A-Z0-9]{10}$/.test(APPLE_TEAM_ID.trim())) fail('APPLE_TEAM_ID 10 karakter olmalı.');
let key;
try {
  key = createPrivateKey(ASC_KEY.trim());
} catch {
  fail('ASC_KEY okunamadı. .p8 dosyasının tamamı olmalı, BEGIN ve END satırları dahil.');
}
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const text = `${part({ alg: 'ES256', kid, typ: 'JWT' })}.${part({ iss, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' })}`;
const jwt = `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
const get = (path) => fetch('https://api.appstoreconnect.apple.com/v1/' + path, { headers: { authorization: 'Bearer ' + jwt } });

const res = await get('bundleIds?filter[identifier]=com.glublu.app');
if (res.status === 401) fail('Apple anahtarı tanımadı (401). ASC_KEY, ASC_KEY_ID ve ASC_ISSUER_ID aynı anahtara ait değil ya da anahtar iptal edilmiş.');
if (res.status === 403) fail('Anahtarın yetkisi yetmiyor (403). App Store Connect anahtarı Admin yetkili olmalı.');
if (!res.ok) fail('Apple beklenmedik cevap verdi: ' + res.status);
if (!(await res.json()).data.some((b) => b.attributes.identifier === 'com.glublu.app')) fail('com.glublu.app kimliği bu hesapta yok (Identifiers).');
const apps = await get('apps?filter[bundleId]=com.glublu.app');
if (!apps.ok || !(await apps.json()).data.length) fail('App Store Connect\'te com.glublu.app için uygulama kaydı bulunamadı.');
console.log('::notice::Anahtar, uygulama kimliği ve uygulama kaydı tamam.');
