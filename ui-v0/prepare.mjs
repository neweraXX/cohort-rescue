// One-time source import / self-hosted fonts. Run through drun with --net.
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
await mkdir('src/samples', { recursive: true });
for (const name of ['state-before', 'state-after', 'apply', 'plan', 'plan-broad', 'incident', 'simulate-only-reporter', 'simulate-all-off']) {
  await copyFile(`../docs/api-samples/${name}.json`, `src/samples/${name}.json`);
}
await copyFile('../fixtures/customers.json', 'src/samples/customers.json');
await mkdir('fonts', { recursive: true });
for (const [query, name] of [['Manrope:wght@400..800', 'manrope'], ['DM+Mono:wght@400', 'dm-mono-400'], ['DM+Mono:wght@500', 'dm-mono-500']]) {
  const response = await fetch(`https://fonts.googleapis.com/css2?family=${query}&display=swap`, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' } });
  if (!response.ok) throw new Error(`Font CSS failed: ${response.status}`);
  const css = await response.text();
  const urls = [...css.matchAll(/url\((https:\/\/fonts.gstatic.com\/[^)]+)\)/g)];
  const url = urls.at(-1)?.[1];
  if (!url) throw new Error('No font URL');
  const font = await fetch(url);
  if (!font.ok) throw new Error(`Font failed: ${font.status}`);
  await writeFile(`fonts/${name}.woff2`, Buffer.from(await font.arrayBuffer()));
}
for (const family of ['manrope', 'dmmono']) {
  const license = await fetch(`https://raw.githubusercontent.com/google/fonts/main/ofl/${family}/OFL.txt`);
  if (!license.ok) throw new Error(`Font license failed: ${license.status}`);
  await writeFile(`fonts/${family}-OFL.txt`, await license.text());
}
