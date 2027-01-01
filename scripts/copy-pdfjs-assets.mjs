// Copies the data pdf.js loads at runtime (CJK maps, standard fonts, image
// decoders) into public/, so the app works fully offline.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('public/pdfjs', { recursive: true, force: true });
mkdirSync('public/pdfjs', { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, {
    recursive: true,
    // PDF JavaScript is never run, so its interpreter is left out.
    filter: (source) => !/quickjs/i.test(source),
  });
}
