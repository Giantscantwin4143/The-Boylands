const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const timerEl = document.getElementById('timer');
const walletEl = document.getElementById('wallet');
const goalEl = document.getElementById('goal');
const comboEl = document.getElementById('combo');
const threatEl = document.getElementById('threat');
const cooldownEl = document.getElementById('cooldown');
const eventsEl = document.getElementById('events');

const keys = new Set();
const W = canvas.width;
const H = canvas.height;

const FOOD = {
  wings: { key: '1', cost: 80, calmMs: 5000, label: 'Wings', radius: 70 },
  pizza: { key: '2', cost: 120, calmMs: 7000, label: 'Pizza', radius: 95 },
  burger: { key: '3', cost: 170, calmMs: 9000, label: 'Burgers', radius: 110 },
  nachos: { key: '4', cost: 240, calmMs: 12000, label: 'Nachos', radius: 140 }
};

function rand(min, max) {
  return Math.random() * (max - min) + min;
}
function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

let state;

function resetGame() {
  state = {
    timeLeft: 90,
    targetMoney: 900,
    money: 0,
    gameOver: false,
    win: false,
    combo: 1,
    comboDecayAt: 0,
    foodCooldownUntil: 0,
    distractionUntil: 0,
    foodAnchor: null,
    level: 1,
    hitGraceUntil: 0,
    player: { x: 120, y: 120, r: 22, speed: 200 },
    chaser: { x: W - 130, y: H - 140, r: 24, speed: 138 },
    stashes: [],
    alleys: [],
    log: []
  };

  buildMap();
  spawnStashes(6);
  logEvent('Run started. Reach $900 before time runs out.', 'warn');
  updateHud();
}

function buildMap() {
  state.alleys = [
    { x: 170, y: 140, w: 220, h: 34 },
    { x: 500, y: 100, w: 260, h: 30 },
    { x: 270, y: 290, w: 380, h: 36 },
    { x: 120, y: 460, w: 280, h: 32 },
    { x: 530, y: 470, w: 290, h: 28 }
  ];
}

function spawnStashes(n) {
  while (state.stashes.length < n) {
    const stash = {
      x: rand(70, W - 70),
      y: rand(80, H - 80),
      amount: Math.floor(rand(60, 180))
    };

    const farEnough =
      dist(stash, state.player) > 120 &&
      dist(stash, state.chaser) > 120 &&
      state.stashes.every((s) => dist(s, stash) > 70);

    if (farEnough) state.stashes.push(stash);
  }
}

function logEvent(text, type = '') {
  state.log.unshift({ text, type });
  state.log = state.log.slice(0, 8);
  eventsEl.innerHTML = state.log
    .map((e) => `<p class="event ${e.type}">${e.text}</p>`)
    .join('');
}

function updateHud() {
  timerEl.textContent = state.timeLeft.toFixed(1);
  walletEl.textContent = `$${Math.max(0, Math.floor(state.money))}`;
  goalEl.textContent = `$${state.targetMoney}`;
  comboEl.textContent = `x${state.combo.toFixed(1)}`;

  const now = performance.now();
  const alert = computeThreat();
  threatEl.textContent = alert;

  if (now < state.foodCooldownUntil) {
    cooldownEl.textContent = `${((state.foodCooldownUntil - now) / 1000).toFixed(1)}s`;
  } else {
    cooldownEl.textContent = 'Ready';
  }
}

function computeThreat() {
  const d = dist(state.player, state.chaser);
  if (d < 90) return 'HIGH';
  if (d < 170) return 'MED';
  return 'Low';
}

function applyFood(foodName) {
  if (state.gameOver) return;
  const now = performance.now();
  const item = FOOD[foodName];
  if (!item) return;

  if (now < state.foodCooldownUntil) {
    logEvent('Food vendor needs a moment. Cooldown active.', 'warn');
    return;
  }
  if (state.money < item.cost) {
    logEvent(`Need $${item.cost} for ${item.label}.`, 'bad');
    return;
  }

  state.money -= item.cost;
  state.distractionUntil = now + item.calmMs;
  state.foodCooldownUntil = now + 3000;
  state.foodAnchor = {
    x: clamp(state.player.x + rand(-70, 70), 45, W - 45),
    y: clamp(state.player.y + rand(-70, 70), 45, H - 45),
    radius: item.radius,
    label: item.label
  };
  logEvent(`${item.label} dropped! She's distracted for ${(item.calmMs / 1000).toFixed(0)}s.`, 'good');
}

function movePlayer(dt) {
  let dx = 0;
  let dy = 0;
  if (keys.has('w') || keys.has('arrowup')) dy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dy += 1;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;

  const sprint = keys.has('shift') ? 1.35 : 1;
  const len = Math.hypot(dx, dy) || 1;
  state.player.x = clamp(state.player.x + (dx / len) * state.player.speed * sprint * dt, state.player.r, W - state.player.r);
  state.player.y = clamp(state.player.y + (dy / len) * state.player.speed * sprint * dt, state.player.r, H - state.player.r);
}

function moveChaser(dt) {
  const now = performance.now();
  const p = state.player;
  const c = state.chaser;

  // Scaling pressure: as money and time pressure increase, she gets faster.
  const moneyPressure = clamp(state.money / 1100, 0, 1);
  const timePressure = clamp((90 - state.timeLeft) / 90, 0, 1);
  const baseSpeed = 130 + 26 * moneyPressure + 22 * timePressure;

  if (now < state.distractionUntil && state.foodAnchor) {
    // Distracted mode: circles the food anchor and ignores player unless very close.
    const orbit = state.foodAnchor;
    const angle = now / 450;
    const target = {
      x: orbit.x + Math.cos(angle) * orbit.radius * 0.5,
      y: orbit.y + Math.sin(angle) * orbit.radius * 0.5
    };
    const vx = target.x - c.x;
    const vy = target.y - c.y;
    const l = Math.hypot(vx, vy) || 1;
    c.x = clamp(c.x + (vx / l) * baseSpeed * 0.65 * dt, c.r, W - c.r);
    c.y = clamp(c.y + (vy / l) * baseSpeed * 0.65 * dt, c.r, H - c.r);
  } else {
    const vx = p.x - c.x;
    const vy = p.y - c.y;
    const l = Math.hypot(vx, vy) || 1;
    c.speed = baseSpeed;
    c.x = clamp(c.x + (vx / l) * c.speed * dt, c.r, W - c.r);
    c.y = clamp(c.y + (vy / l) * c.speed * dt, c.r, H - c.r);
    state.foodAnchor = null;
  }
}

function collectStashes() {
  state.stashes = state.stashes.filter((s) => {
    if (dist(state.player, s) < state.player.r + 17) {
      const earned = Math.round(s.amount * state.combo);
      state.money += earned;
      state.combo = clamp(state.combo + 0.18, 1, 3.4);
      state.comboDecayAt = performance.now() + 3500;
      logEvent(`Hidden stash found: +$${earned}`, 'good');
      return false;
    }
    return true;
  });

  if (state.stashes.length < 5) spawnStashes(1);
}

function resolveContact() {
  const now = performance.now();
  if (now < state.hitGraceUntil) return;
  if (dist(state.player, state.chaser) < state.player.r + state.chaser.r - 4) {
    const steal = Math.max(35, Math.round(72 + state.money * 0.11));
    state.money -= steal;
    state.combo = 1;
    state.hitGraceUntil = now + 850;
    logEvent(`She tagged you! -$${steal}`, 'bad');
  }
}

function tickDifficulty() {
  if (state.money >= state.targetMoney) {
    state.level = 2;
    state.targetMoney = 1250;
  }
  if (state.money >= 1250) {
    state.level = 3;
    state.targetMoney = 1700;
  }
}

function update(dt) {
  if (state.gameOver) return;

  state.timeLeft -= dt;
  if (state.timeLeft <= 0) {
    state.timeLeft = 0;
    state.gameOver = true;
    state.win = state.money >= 900;
    logEvent(state.win ? 'You banked enough and escaped! WIN.' : 'Time up! You got hustled.', state.win ? 'good' : 'bad');
    return;
  }

  if (performance.now() > state.comboDecayAt) {
    state.combo = clamp(state.combo - dt * 0.25, 1, 3.4);
  }

  tickDifficulty();
  movePlayer(dt);
  moveChaser(dt);
  collectStashes();
  resolveContact();
  updateHud();
}

function drawCityBg() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#111a2a');
  grad.addColorStop(1, '#1d2738');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // roads
  ctx.fillStyle = '#252f44';
  for (const road of state.alleys) {
    ctx.fillRect(road.x, road.y, road.w, road.h);
  }

  // street dashes
  ctx.strokeStyle = '#7f8bab66';
  ctx.lineWidth = 2;
  for (const road of state.alleys) {
    ctx.beginPath();
    ctx.moveTo(road.x + 8, road.y + road.h / 2);
    ctx.lineTo(road.x + road.w - 8, road.y + road.h / 2);
    ctx.setLineDash([8, 10]);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // city blocks
  for (let i = 0; i < 26; i++) {
    const x = (i * 191) % W;
    const y = (i * 137) % H;
    const w = 54 + (i % 4) * 18;
    const h = 46 + ((i + 1) % 3) * 22;
    ctx.fillStyle = '#0e1423';
    ctx.fillRect(x, y, w, h);
  }
}

function drawStashes() {
  for (const s of state.stashes) {
    ctx.beginPath();
    ctx.arc(s.x, s.y, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#f7d93e';
    ctx.fill();
    ctx.fillStyle = '#1b2234';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('$', s.x, s.y + 4);
  }
}

function drawFoodZone() {
  if (!state.foodAnchor) return;
  if (performance.now() > state.distractionUntil) return;

  const f = state.foodAnchor;
  ctx.beginPath();
  ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
  ctx.fillStyle = '#7ae58233';
  ctx.fill();
  ctx.strokeStyle = '#7ae582a8';
  ctx.stroke();

  ctx.fillStyle = '#d5f5db';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${f.label} zone`, f.x, f.y - f.radius - 10);
}

function drawCharacter(ch, palette, label) {
  ctx.save();
  ctx.translate(ch.x, ch.y);

  // shadow
  ctx.beginPath();
  ctx.ellipse(0, ch.r + 10, ch.r * 0.9, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#0008';
  ctx.fill();

  // body
  ctx.beginPath();
  ctx.arc(0, 0, ch.r, 0, Math.PI * 2);
  ctx.fillStyle = palette.main;
  ctx.fill();

  // accent / hair
  ctx.beginPath();
  ctx.arc(0, -ch.r * 0.25, ch.r * 0.68, Math.PI, 0, false);
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.accent;
  ctx.stroke();

  // eyes
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(-7, -3, 3, 0, Math.PI * 2);
  ctx.arc(7, -3, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111';
  ctx.beginPath();
  ctx.arc(-7, -3, 1.4, 0, Math.PI * 2);
  ctx.arc(7, -3, 1.4, 0, Math.PI * 2);
  ctx.fill();

  // smile
  ctx.beginPath();
  ctx.arc(0, 5, 8, 0, Math.PI);
  ctx.strokeStyle = '#20130f';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#f4f8ff';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, 0, -ch.r - 14);
  ctx.restore();
}

function drawGameOver() {
  if (!state.gameOver) return;
  ctx.fillStyle = '#000000b0';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText(state.win ? 'GETAWAY COMPLETE' : 'BUSTED', W / 2, H / 2 - 10);
  ctx.font = '22px sans-serif';
  ctx.fillText(`Final Wallet: $${Math.max(0, Math.floor(state.money))}`, W / 2, H / 2 + 30);
  ctx.font = '16px sans-serif';
  ctx.fillText('Tap Restart Run to play again', W / 2, H / 2 + 66);
}

function render() {
  drawCityBg();
  drawFoodZone();
  drawStashes();
  drawCharacter(state.player, { main: '#6ea8ff', accent: '#d9d9d9' }, 'Husband');
  drawCharacter(state.chaser, { main: '#ff8fab', accent: '#ffdd57' }, 'Wife');
  drawGameOver();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

window.addEventListener('keydown', (e) => {
  keys.add(e.key.toLowerCase());

  if (e.key === '1') applyFood('wings');
  if (e.key === '2') applyFood('pizza');
  if (e.key === '3') applyFood('burger');
  if (e.key === '4') applyFood('nachos');
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

document.querySelectorAll('[data-food]').forEach((btn) => {
  btn.addEventListener('click', () => applyFood(btn.dataset.food));
});
document.getElementById('restart').addEventListener('click', resetGame);

resetGame();
requestAnimationFrame(frame);
