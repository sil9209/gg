import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('./year-end-pony-derby/', import.meta.url)));
await import('./year-end-pony-derby/lan.mjs');
