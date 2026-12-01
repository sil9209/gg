import './build.mjs';
import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';

const {default:worker} = await import('./dist/server/index.js');
const db = new DatabaseSync('derby.sqlite');
db.exec(readFileSync('drizzle/0000_derby.sql', 'utf8').replace('CREATE TABLE rooms','CREATE TABLE IF NOT EXISTS rooms'));
const DB = {
  prepare(sql) {
    return {bind: (...args) => ({
      first: async () => db.prepare(sql).get(...args),
      run: async () => ({meta:db.prepare(sql).run(...args)})
    })};
  },
  batch: statements => Promise.all(statements.map(statement => statement.run()))
};
const port = Number(process.env.PORT || 8787);
createServer(async (req,res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4096) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const request = new Request(`${process.env.RENDER === "true" ? "https" : "http"}://${req.headers.host}${req.url}`, {
      method:req.method,
      headers:req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined
    });
    const response = await worker.fetch(request,{DB});
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(400).end();
  }
}).listen(port,'0.0.0.0',() => {
  console.log('Open a LAN address below on the host computer before creating the room.');
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses) {
      if (address.family === 'IPv4' && !address.internal) console.log(`http://${address.address}:${port}`);
    }
  }
  console.log(`Local test: http://localhost:${port}`);
});
