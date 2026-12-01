const REVEALS = [23000, 24500, 26000];
const PRIZES = ['실장님의 사랑', '그룹장님의 사랑', '대표님의 사랑'];
const lifetime = 48 * 60 * 60 * 1000;
const token = () => crypto.randomUUID().replaceAll('-', '');
const tokenPattern = /^[a-f0-9]{32}$/;
const json = (value, status = 200) => Response.json(value, {
  status, headers: {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'}
});
const issue = (message, status) => json({error:message}, status);

function randomIndex(length) {
  const space = 2 ** 32;
  const limit = space - space % length;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return sample[0] % length;
}

function snapshot(room, viewer, host) {
  const closed = room.revision < 0;
  const now = closed ? -room.revision : Date.now();
  const elapsed = room.started === null ? null : now - room.started;
  const roster = JSON.parse(room.roster);
  const winners = room.winners ? JSON.parse(room.winners) : [];
  const revealed = winners.filter((_, index) => elapsed >= REVEALS[index]);
  return {
    participants: roster.map(({name}) => name),
    joined: roster.some(entry => entry.id === viewer),
    host: room.host === host,
    elapsed,
    round: room.started,
    closed,
    revealed,
    revealedPrizes: PRIZES.slice(0, revealed.length),
    finishTimes: REVEALS.slice(0, revealed.length)
  };
}

async function api(request, db, path) {
  const method = request.method;
  if (method !== 'GET' && method !== 'POST') return issue('지원하지 않는 요청입니다.', 405);
  if (method === 'POST' && request.headers.get('Origin') && request.headers.get('Origin') !== new URL(request.url).origin) {
    return issue('이 페이지에서 다시 시도해 주세요.', 403);
  }
  if (method === 'POST' && path === '/api/rooms') {
    const id = token();
    const host = token();
    const now = Date.now();
    await db.batch([
      db.prepare('DELETE FROM rooms WHERE expires < ?').bind(now),
      db.prepare('INSERT INTO rooms(id, host, expires) VALUES (?, ?, ?)').bind(id, host, now + lifetime)
    ]);
    return json({id, host}, 201);
  }
  const match = /^\/api\/rooms\/([a-f0-9]{32})(?:\/(join|start|close|restart))?$/.exec(path);
  if (!match) return issue('방 링크를 확인해 주세요.', 404);
  const [, id, action] = match;
  const host = request.headers.get('X-Derby-Host');
  const viewer = request.headers.get('X-Derby-Viewer');
  const read = () => db.prepare('SELECT * FROM rooms WHERE id = ? AND expires > ?').bind(id, Date.now()).first();
  let room = await read();
  if (!room) return issue('방을 찾을 수 없어요. 초대 링크를 확인해 주세요.', 404);
  if (method === 'GET' && !action) return json(snapshot(room, viewer, host));
  if (method !== 'POST') return issue('지원하지 않는 요청입니다.', 405);
  if (action === 'close') {
    if (room.host !== host) return issue('방장만 게임을 종료할 수 있어요.', 403);
    await db.prepare('UPDATE rooms SET revision = ? WHERE id = ? AND host = ? AND revision >= 0')
      .bind(-Date.now(), id, host).run();
    room = await read();
    return room ? json(snapshot(room, viewer, host)) : issue('방을 찾을 수 없어요.', 404);
  }
  if (action === 'restart') {
    if (room.host !== host) return issue('방장만 재시작할 수 있어요.', 403);
    const payload = await request.json().catch(() => null);
    if (!payload || payload.round !== room.started) return issue('이미 새 경주가 시작됐어요.', 409);
    const now = Date.now();
    if (room.revision >= 0 && (room.started === null || now - room.started < REVEALS[2] + 620)) {
      return issue('경주 종료 후 재시작할 수 있어요.', 409);
    }
    const pool = JSON.parse(room.roster).map(entry => entry.name);
    if (pool.length < 3) return issue('참가자가 3명 이상이어야 재시작할 수 있어요.', 409);
    const winners = Array.from({length:3}, () => pool.splice(randomIndex(pool.length), 1)[0]);
    const result = await db.prepare('UPDATE rooms SET started = ?, winners = ?, revision = 0 WHERE id = ? AND revision = ? AND started IS ?')
      .bind(now, JSON.stringify(winners), id, room.revision, room.started).run();
    if (!result.meta.changes) return issue('방 상태가 바뀌었어요. 다시 확인해 주세요.', 409);
    room = await read();
    return room ? json(snapshot(room, viewer, host)) : issue('방을 찾을 수 없어요.', 404);
  }
  if (room.revision < 0) return issue('방장이 게임을 종료했습니다.', 409);
  if (action === 'start') {
    if (room.host !== host) return issue('방장만 경주를 시작할 수 있어요.', 403);
    if (room.started !== null) return json(snapshot(room, viewer, host));
    for (let attempt = 0; attempt < 8; attempt++) {
      const pool = JSON.parse(room.roster).map(entry => entry.name);
      if (pool.length < 3) return issue('참가자 3명 이상이 입장해야 시작할 수 있어요.', 409);
      const winners = Array.from({length:3}, () => pool.splice(randomIndex(pool.length), 1)[0]);
      const result = await db.prepare('UPDATE rooms SET started = ?, winners = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND revision >= 0 AND started IS NULL').bind(Date.now(), JSON.stringify(winners), id, room.revision).run();
      room = await read();
      if (!room) return issue('방을 찾을 수 없어요.', 404);
      if (room.revision < 0) return issue('방장이 게임을 종료했습니다.', 409);
      if (result.meta.changes || room.started !== null) return json(snapshot(room, viewer, host));
    }
    return issue('입장 중인 참가자가 있어요. 잠시 후 다시 시작해 주세요.', 409);
  }
  if (action !== 'join' || !tokenPattern.test(viewer ?? '')) return issue('입장 요청을 확인해 주세요.', 400);
  const payload = await request.json().catch(() => null);
  const name = typeof payload?.name === 'string' ? payload.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || [...name].length > 30) return issue('이름을 1~30자로 입력해 주세요.', 400);
  const key = name.normalize('NFKC').toLowerCase();
  await db.prepare(`
    UPDATE rooms SET roster = json_insert(roster, '$[#]', json(?)), revision = revision + 1
    WHERE id = ? AND expires > ? AND revision >= 0 AND started IS NULL AND json_array_length(roster) < 100
      AND NOT EXISTS (
        SELECT 1 FROM json_each(roster)
        WHERE json_extract(value, '$.id') = ? OR json_extract(value, '$.key') = ?
      )
  `).bind(JSON.stringify({name, key, id:viewer}), id, Date.now(), viewer, key).run();
  room = await read();
  if (!room) return issue('방을 찾을 수 없어요.', 404);
  if (room.revision < 0) return issue('방장이 게임을 종료했습니다.', 409);
  const roster = JSON.parse(room.roster);
  if (roster.some(entry => entry.id === viewer)) return json(snapshot(room, viewer, host));
  if (room.started !== null) return issue('경주가 시작돼서 입장이 마감됐어요.', 409);
  if (roster.length >= 100) return issue('참가 인원 100명이 모두 찼어요.', 409);
  return issue('같은 이름이 있어요. 이름 뒤에 팀명을 붙여 주세요.', 409);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) {
      try {
        return await api(request, env.DB, path);
      } catch (error) {
        console.error(error);
        return issue('서버 연결에 문제가 있어요. 잠시 후 다시 시도해 주세요.', 503);
      }
    }
    if (path !== '/') return new Response('Not found', {status:404});
    return new Response(page, {headers:{
      'Content-Type':'text/html; charset=UTF-8',
      'Cache-Control':'no-store',
      'Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff'
    }});
  }
};
