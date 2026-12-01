const $ = id => document.getElementById(id);
const room = new URLSearchParams(location.search).get('room');
const storage = sessionStorage;
const viewerKey = `derby-viewer-${room}`;
const newViewer = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
const viewer = room && (storage.getItem(viewerKey) || newViewer());
const host = room && storage.getItem(`derby-host-${room}`);
if (viewer) storage.setItem(viewerKey, viewer);

const API = room ? `/api/rooms/${encodeURIComponent(room)}` : '/api/rooms';
const slots = [...document.querySelectorAll('.prize')];
const runners = new Map();
const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
let state = null;
let receivedAt = 0;
let busy = false;
let stopped = false;

async function api(suffix = '', method = 'GET', body) {
  const headers = {};
  if (viewer) headers['X-Derby-Viewer'] = viewer;
  if (host) headers['X-Derby-Host'] = host;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(API + suffix, {method, headers, body:body && JSON.stringify(body)});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), {status: response.status});
  return result;
}

function message(text) {
  $('error').hidden = !text;
  $('error').textContent = text;
}

function addRunner(name, index) {
  const lane = document.createElement('div');
  lane.className = 'lane';
  lane.title = name;
  const label = document.createElement('strong');
  label.textContent = name;
  const track = document.createElement('div');
  track.className = 'track';
  const img = document.createElement('img');
  img.className = 'runner';
  img.alt = '';
  img.src = sprites[index % sprites.length];
  track.append(img);
  const number = document.createElement('span');
  number.className = 'lane-number';
  number.setAttribute('aria-hidden', 'true');
  number.textContent = String(index + 1).padStart(2, '0');
  lane.append(number, label, track);
  $('lanes').append(lane);
  runners.set(name,{lane, track, img, index});
}

function render(next) {
  const previous = state;
  // A poll already in flight can finish after a join or start response.
  if (previous && (next.participants.length < previous.participants.length
    || (previous.joined && !next.joined)
    || (previous.elapsed !== null && (next.elapsed === null || next.elapsed < previous.elapsed)))) return;
  receivedAt = performance.now();
  state = next;
  const running = next.elapsed !== null;
  $('join').hidden = next.joined || running;
  $('hostControls').hidden = !next.host;
  $('start').hidden = !next.host || running;
  $('start').disabled = busy || next.participants.length < 3;
  $('invite').hidden = !next.host;
  $('count').textContent = `참가자 ${next.participants.length}명`;
  if (next.participants.length) $('empty').hidden = true;
  next.participants.forEach((name, i) => {
    if (!runners.has(name)) addRunner(name, i);
  });
  if (!running) {
    $('raceStatus').textContent = next.host ? '참가 인원을 확인한 후 경주를 시작하세요.' : next.joined ? '입장 완료. 방장이 경주를 시작할 때까지 기다려 주세요.' : '이름을 입력하면 추첨에 참여할 수 있어요.';
    return;
  }
  next.revealed.forEach((name, i) => {
    slots[i].querySelector('strong').textContent = name;
    const prizeLabel = slots[i].querySelector('small');
    if (prizeLabel) prizeLabel.textContent = next.revealedPrizes[i];
    slots[i].classList.add('revealed');
    runners.get(name).lane.classList.add('won');
  });
  if (next.revealed.length > (previous?.revealed.length ?? 0)) {
    $('announcement').textContent = next.revealed.map((name,i) => `${3-i}등 ${name}, ${next.revealedPrizes[i]}`).join(', ');
  }
  if (next.revealed.length === 3) {
    $('raceStatus').textContent = '추첨이 끝났습니다. 당첨을 축하합니다!';
    $('raceSignal').textContent = '경주 종료';
    $('raceMeter').style.transform = 'scaleX(1)';
    stopped = true;
  }
}

function animate(now) {
  if (state?.elapsed !== null && state?.elapsed !== undefined) {
    const elapsed = state.elapsed + now - receivedAt;
    if (!stopped) {
      const countdown = elapsed < 3000;
      const revealed = state.revealed.length;
      $('raceSignal').textContent = countdown ? `출발까지 ${Math.ceil((3000-elapsed)/1000)}초` : revealed ? `${4-revealed}등 결승선 통과` : '경주 중';
      $('raceStatus').textContent = countdown ? '출발 게이트가 열립니다.' : revealed ? `${3-revealed}등 발표를 기다려 주세요.` : '결승선에 도착하는 순위부터 공개합니다.';
      $('raceMeter').style.transform = `scaleX(${Math.max(0,Math.min(1,(elapsed-3000)/9200))})`;
    }
    $('lanes').classList.toggle('running', !quiet && elapsed >= 3000 && !stopped);
    runners.forEach(({track,img,index},name) => {
      const time = Math.max(0, elapsed - 3000);
      const pace = .45 + (index * 17 % 29) / 52;
      const surge = Math.sin(time / (440 + index % 6 * 70) + index) * Math.min(.09, time / 13000);
      const waiting = Math.max(0, Math.min(.88, time / 8600 * pace + surge));
      const fraction = state.revealed.includes(name) ? 1 : quiet ? 0 : waiting;
      img.style.transform = `translateX(${Math.max(0, track.clientWidth-img.offsetWidth)*fraction}px)`;
    });
  }
  if (!stopped) requestAnimationFrame(animate);
}

async function poll() {
  if (stopped) return;
  try {
    render(await api());
    $('connection').textContent = '';
  } catch (error) {
    $('connection').textContent = error.status === 404 ? error.message : '연결을 다시 시도하고 있어요.';
    if (error.status === 404) {
      stopped = true;
      $('raceStatus').textContent = '입장할 수 없는 방입니다.';
      return;
    }
  }
  if (!stopped) setTimeout(poll, state?.elapsed != null ? 650 : 1600);
}

async function action(button, operation) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  message('');
  try {
    await operation();
  } catch (error) {
    message(error.status ? error.message : '연결에 문제가 있어요. 잠시 후 다시 시도해 주세요.');
  } finally {
    busy = false;
    button.disabled = button.id === 'start' && (state?.participants.length ?? 0) < 3;
  }
}

$('create').addEventListener('click', () => action($('create'), async () => {
  const created = await api('', 'POST');
  storage.setItem(`derby-host-${created.id}`, created.host);
  location.assign(`/?room=${created.id}`);
}));
$('join').addEventListener('submit', event => {
  event.preventDefault();
  action($('joinButton'), async () => render(await api('/join', 'POST', {name:$('name').value})));
});
$('start').addEventListener('click', () => action($('start'), async () => render(await api('/start','POST'))));
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('link').value);
    $('copy').textContent = '복사 완료';
  } catch {
    $('link').select();
  }
});
if (room) {
  $('home').hidden = true;
  $('roomPanel').hidden = false;
  $('link').value = `${location.origin}/?room=${encodeURIComponent(room)}`;
  poll();
  requestAnimationFrame(animate);
}

const fullscreen = $('fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    fullscreen.textContent = '전체화면 사용 불가';
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.textContent = document.fullscreenElement ? '전체화면 해제' : '전체화면';
});
