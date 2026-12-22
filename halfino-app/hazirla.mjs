// Oyunu iPhone uygulamasının içine (www/) hazırlar. Paketler bir üst klasördeki node_modules'tan gelir, sürümleri orada kilitlidir.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const here = new URL('./', import.meta.url), root = new URL('../', here), www = new URL('www/', here);
await rm(www, { recursive: true, force: true });
await mkdir(www);
for (const name of ['gizlioyun/logo.png', 'vendor/supabase.js']) await cp(new URL(name, root), new URL(name, www), { recursive: true });
await cp(new URL('node_modules/@capacitor/core/dist/capacitor.js', root), new URL('capacitor.js', www));
await cp(new URL('native.js', here), new URL('native.js', www));
const html = await readFile(new URL('gizlioyun/index.html', root), 'utf8'), mark = '<meta charset="utf-8">';
if (html.split(mark).length !== 2) throw new Error('index.html: charset satırı bulunamadı');
await writeFile(new URL('index.html', www), html.replace(mark, mark + '<script src="capacitor.js"></script><script src="native.js"></script>'));
