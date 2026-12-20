// Siteyi iPhone uygulamasının içine (www/) hazırlar. Sonrasını "cap sync ios" yapar.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url), www = new URL('www/', root);
await rm(www, { recursive: true, force: true });
await mkdir(www);
for (const name of ['app.js', 'animals.js', 'manzara.js', 'mola.js', 'paylas.js', 'hatira.js', 'ilk.js', 'theme.js', 'native.js', 'config.js', 'styles.css', 'fonts', 'icons', 'vendor']) {
  await cp(new URL(name, root), new URL(name, www), { recursive: true });
}
await cp(new URL('node_modules/@capacitor/core/dist/capacitor.js', root), new URL('capacitor.js', www));
const html = await readFile(new URL('app.html', root), 'utf8'), mark = '  <script src="theme.js';
if (html.split(mark).length !== 2) throw new Error('app.html: theme.js satırı bulunamadı');
await writeFile(new URL('index.html', www), html.replace(mark, `  <script src="capacitor.js"></script>\n  <script src="native.js"></script>\n${mark}`)
  .replace(/^[^\n]*rel="manifest"[^\n]*\n/m, '')
  .replace(/(<meta name="theme-color") content="[^"]*"/, '$1')); // rengi theme.js yazar: önce sarı görünüp sonra değişmesin
