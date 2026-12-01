import { mkdir, readFile, writeFile } from 'node:fs/promises';
const html = await readFile('index.html', 'utf8');
const client = await readFile('client.js', 'utf8');
const source = await readFile('worker.js', 'utf8');
await mkdir('dist/server', {recursive:true});
await writeFile('dist/server/index.js', `const page = ${JSON.stringify(html.replace('/* CLIENT */', () => client))};\n${source}`);
