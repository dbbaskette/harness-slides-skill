// Render the exact verified PPTX in temporary storage. Never touch the review
// directory or mint a receipt. Keep a bounded set of pages for this server.
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {hash} from './common.mjs';
import {renderPptx} from './slide-review.mjs';

export function comparisonRenderer() {
  const pages = new Map();
  let rendering;
  return async (bytes, number, count) => {
    const key = hash(bytes) + '/' + number;
    if (pages.has(key)) return pages.get(key);
    if (rendering) {
      await rendering;
      if (pages.has(key)) return pages.get(key);
      if (rendering) throw new Error('A comparison is rendering. Try again shortly.');
    }
    rendering = (async()=>{
      const output = await mkdtemp(join(tmpdir(),'slides-compare-'));
      try {
        const file = join(output,'snapshot.pptx');
        await writeFile(file, bytes, {mode:0o600});
        const rendered = await renderPptx({file,output,selected:[number]});
        if (rendered.count !== count) throw new Error('Native page count differs from the draft. Check the full deck.');
        const image = await readFile(rendered.image(number));
        if (pages.size >= 8) pages.delete(pages.keys().next().value);
        pages.set(key,image);
        return image;
      } catch (error) {
        if (error.code === 'ENOENT') throw new Error('Local comparison needs LibreOffice and Poppler. Check the installation with doctor.');
        throw error;
      } finally { await rm(output,{recursive:true,force:true}); }
    })();
    try { return await rendering; } finally { rendering = null; }
  };
}
