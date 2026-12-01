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
let animationFrame;
let displayed = 0;
let raceEnded = false;
const finishBeginnings = [];
const countdownLength = 3000;
const raceLength = 20000;
const finishMotion = 620;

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
  if (previous && (next.round ?? 0) < (previous.round ?? 0)) return;
  const newRound = next.round !== previous?.round;
  if (!newRound && previous && (previous.closed || (!next.closed && (
    next.participants.length < previous.participants.length
    || (previous.joined && !next.joined)
    || next.elapsed < previous.elapsed)))) return;
  if (newRound) {
    displayed = 0;
    raceEnded = false;
    finishBeginnings.length = 0;
    $('finishHorse').hidden = true;
    $('finishTrack').classList.remove('flash');
    $('finishLabel').textContent = '결승선';
    $('announcement').textContent = '';
    slots.forEach(slot => {
      slot.classList.remove('revealed');
      slot.querySelector('strong').textContent = '공개 대기';
      slot.querySelector('small').textContent = '상품 미공개';
    });
    runners.forEach(({lane,img,index}) => {
      lane.classList.remove('won');
      img.style.transform = '';
      img.src = sprites[index % sprites.length];
    });
    cancelAnimationFrame(animationFrame);
    animationFrame = requestAnimationFrame(animate);
  }
  receivedAt = performance.now();
  state = next;
  next.finishTimes.forEach((finishAt,index) => {
    if (finishBeginnings[index] === undefined) {
      finishBeginnings[index] = next.elapsed - finishAt < 1400 ? Math.max(finishAt,next.elapsed) : finishAt;
    }
  });
  const running = next.elapsed !== null;
  const showEntry = !(next.joined || running || next.closed || next.host);
  $('home').hidden = !showEntry;
  $('roomPanel').hidden = showEntry;
  $('joinButton').disabled = false;
  $('entryStatus').textContent = '';
  $('hostControls').hidden = !next.host;
  $('start').hidden = !next.host || running;
  $('start').disabled = busy || next.participants.length < 3;
  $('invite').hidden = !next.host;
  $('count').textContent = `참가자 ${next.participants.length}명`;
  if (next.participants.length) $('empty').hidden = true;
  next.participants.forEach((name, i) => {
    if (!runners.has(name)) addRunner(name, i);
  });
  $('closeGame').hidden = !next.host || next.closed;
  $('closedNotice').hidden = !next.closed;
  $('restartGame').hidden = !next.host || next.participants.length < 3 || !(next.closed || raceEnded);
  if (next.closed) {
    $('invite').hidden = true;
    $('start').hidden = true;
    $('closedNotice').hidden = false;
    $('raceStatus').textContent = '방장이 게임을 종료했습니다.';
    $('raceSignal').textContent = '게임 종료';
    $('lanes').classList.remove('running');
    next.revealed.forEach((_, index) => announceFinish(index));
    return;
  }
  if (!running) {
    $('raceStatus').textContent = next.host ? '참가 인원을 확인한 후 경주를 시작하세요.' : next.joined ? '입장 완료. 방장이 경주를 시작할 때까지 기다려 주세요.' : '이름을 입력하면 추첨에 참여할 수 있어요.';
    return;
  }
  $('finishView').hidden = false;

}

function announceFinish(position) {
  const name = state.revealed[position];
  const prize = state.revealedPrizes[position];
  slots[position].querySelector('strong').textContent = name;
  slots[position].querySelector('small').textContent = prize;
  slots[position].classList.add('revealed');
  runners.get(name).lane.classList.add('won');
  $('announcement').textContent = `${3-position}등 ${name}, ${prize}`;
}

function showFinishLine(elapsed) {
  if (!state.revealed.length) return;
  const last = state.revealed.length - 1;
  const finishAt = finishBeginnings[last];
  const progress = quiet ? 1 : Math.max(0,Math.min(1,(elapsed-finishAt)/finishMotion));
  const winner = runners.get(state.revealed[last]);
  const horse = $('finishHorse');
  const track = $('finishTrack');
  const color = winner.index % gait.length;
  const striding = progress < 1 ? Math.floor(elapsed/85) % 4 : 0;
  horse.hidden = false;
  const frame = gait[color][striding];
  if (horse.src !== frame) horse.src = frame;
  const distance = Math.max(0,track.clientWidth-horse.offsetWidth);
  horse.style.transform = `translateX(${distance*(.30+.70*progress)}px)`;
  track.classList.toggle('flash',progress === 1);
  $('finishLabel').textContent = progress === 1 ? `${3-last}등 통과` : `${3-last}등 결승 직전`;
  while (displayed < state.revealed.length && (quiet || elapsed >= finishBeginnings[displayed]+finishMotion)) {
    announceFinish(displayed++);
  }
}

function animate(now) {
  if (state?.closed) return;
  if (state?.elapsed != null) {
    const elapsed = state.elapsed + now - receivedAt;
    const time = Math.max(0,elapsed-countdownLength);
    showFinishLine(elapsed);
    raceEnded = displayed === 3;
    if (raceEnded && state.host) $('restartGame').hidden = false;
    const countdown = elapsed < countdownLength;
    const signal = raceEnded ? '경주 종료' : countdown ? `출발까지 ${Math.ceil((countdownLength-elapsed)/1000)}초` : time < raceLength ? `경주 중 · ${Math.min(20,Math.ceil((raceLength-time)/1000))}초` : '결승선 진입';
    if ($('raceSignal').textContent !== signal) $('raceSignal').textContent = signal;
    const status = raceEnded ? '추첨이 끝났습니다. 당첨을 축하합니다!' : countdown ? '출발 게이트에서 대기 중입니다.' : displayed ? `${4-displayed}등이 결승선을 통과했습니다.` : '조랑말들이 결승선을 향해 달립니다.';
    if ($('raceStatus').textContent !== status) $('raceStatus').textContent = status;
    $('raceMeter').style.transform = `scaleX(${Math.min(1,time/raceLength)})`;
    $('lanes').classList.toggle('running',!quiet && !countdown && !raceEnded);
    runners.forEach(({track,img,index},name) => {
      const progress = Math.min(1,time/raceLength);
      const phase = index * 2.39;
      const pace = .54 + (index * 17 % 29)/140;
      const surge = Math.sin(time/1120+phase)*.145 + Math.sin(time/530+phase)*.039;
      const baseline = Math.max(0,Math.min(.86,progress*pace+surge*Math.min(1,progress*5)));
      const winnerIndex = state.revealed.indexOf(name);
      const finishing = winnerIndex < 0 ? 0 : quiet ? 1 : Math.max(0,Math.min(1,(elapsed-finishBeginnings[winnerIndex])/finishMotion));
      const fraction = winnerIndex >= 0 ? baseline+(1-baseline)*finishing : quiet ? 0 : baseline;
      const distance = Math.max(0,track.clientWidth-img.offsetWidth);
      img.style.transform = `translateX(${distance*fraction}px)`;
      const raceStep = !quiet && time && !raceEnded && finishing < 1 ? Math.floor(time/100+index)%4 : 0;
      const frame = gait[index % gait.length][raceStep];
      if (img.src !== frame) img.src = frame;
    });
  }
  if (!raceEnded && !(stopped && state?.elapsed == null)) animationFrame = requestAnimationFrame(animate);
}

async function poll() {
  if (stopped) return;
  try {
    render(await api());
    $('connection').textContent = '';
  } catch (error) {
    $('connection').textContent = error.status === 404 ? error.message : '연결을 다시 시도하고 있어요.';
    if (!$('home').hidden) $('entryStatus').textContent = $('connection').textContent;
    if (error.status === 404) {
      stopped = true;
      $('entryStatus').textContent = error.message;
      $('raceStatus').textContent = '입장할 수 없는 방입니다.';
      return;
    }
  }
  if (!stopped) setTimeout(poll, (raceEnded || state?.closed) ? 1500 : state?.elapsed != null ? 430 : 1250);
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

let pendingRoom;
$('join').addEventListener('submit', event => {
  event.preventDefault();
  action($('joinButton'), async () => {
    const name = $('name').value.trim();
    if (!name) {
      message('이름을 입력해 주세요.');
      return;
    }
    if (room) {
      render(await api('/join', 'POST', {name}));
      return;
    }
    if (!pendingRoom) {
      const created = await api('', 'POST');
      pendingRoom = {...created, viewer:newViewer()};
      storage.setItem(`derby-host-${created.id}`, created.host);
      storage.setItem(`derby-viewer-${created.id}`, pendingRoom.viewer);
    }
    const response = await fetch(`/api/rooms/${pendingRoom.id}/join`, {
      method:'POST',
      headers:{'Content-Type':'application/json','X-Derby-Viewer':pendingRoom.viewer,'X-Derby-Host':pendingRoom.host},
      body:JSON.stringify({name})
    });
    if (!response.ok) {
      const result = await response.json();
      throw Object.assign(new Error(result.error), {status:response.status});
    }
    location.assign(`/?room=${pendingRoom.id}`);
  });
});
$('start').addEventListener('click', () => action($('start'), async () => render(await api('/start','POST'))));
$('closeGame').addEventListener('click', () => {
  if (confirm('게임을 종료할까요? 이 방에서는 입장과 경주가 마감됩니다.')) {
    action($('closeGame'), async () => render(await api('/close','POST')));
  }
});
$('restartGame').addEventListener('click', () => {
  if (confirm('현재 참가자 그대로 새 경주를 시작할까요?')) {
    action($('restartGame'), async () => render(await api('/restart','POST',{round:state.round})));
  }
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('link').value);
    $('copy').textContent = '복사 완료';
  } catch {
    $('link').select();
  }
});
if (room) {
  $('joinButton').textContent = '입장하기';
  $('joinButton').disabled = true;
  $('entryStatus').textContent = '초대 링크 확인 중…';
  $('link').value = `${location.origin}/?room=${encodeURIComponent(room)}`;
  poll();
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
