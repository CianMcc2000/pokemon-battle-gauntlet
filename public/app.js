// ==================
// State
// ==================
let sessionId = null;
let battleId = null;
let currentRequest = null;
let pollInterval = null;
let playerPokemon = [];
let playerActiveName = '???';
let oppActiveName = '???';
let userBrowsing = false;
let sendingChoice = false;
let playerStatus = '';
let oppStatus = '';
let playerTypes = [];
let oppTypes = [];
let playerDexData = null;
let oppDexData = null;
let currentRound = 0;
let currentOpponentName = '';
let roundResults = [];

// Animation state
let messageQueue = [];
let isPlayingMessages = false;
let lastPlayerHp = { current: 0, max: 1 };
let lastOppHp = { current: 0, max: 1 };

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const SPRITE_BASE = 'https://play.pokemonshowdown.com/sprites';

function spriteUrl(name, back = false) {
  const id = name.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/--+/g, '-');
  return `${SPRITE_BASE}/${back ? 'ani-back' : 'ani'}/${id}.gif`;
}
function spriteUrlFallback(name, back = false) {
  const id = name.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/--+/g, '-');
  return `${SPRITE_BASE}/${back ? 'gen5-back' : 'gen5'}/${id}.png`;
}
function miniSpriteUrl(name) {
  const id = name.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/--+/g, '-');
  return `${SPRITE_BASE}/gen5/${id}.png`;
}

// Data caches
const pokemonDataCache = {};
const moveDataCache = {};

async function fetchPokemonData(names) {
  const uncached = names.filter(n => !pokemonDataCache[n]);
  if (uncached.length) {
    try {
      const res = await fetch('/api/pokemon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names: uncached }) });
      Object.assign(pokemonDataCache, await res.json());
    } catch (e) {}
  }
}
async function fetchMoveData(moveIds) {
  const uncached = moveIds.filter(id => !moveDataCache[id]);
  if (uncached.length) {
    try {
      const res = await fetch('/api/moves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moveIds: uncached }) });
      Object.assign(moveDataCache, await res.json());
    } catch (e) {}
  }
}

// ==================
// Helpers
// ==================
const TYPE_COLORS = {
  Bug:'#a8b820', Dark:'#705848', Dragon:'#7038f8', Electric:'#f8d030',
  Fairy:'#ee99ac', Fighting:'#c03028', Fire:'#f08030', Flying:'#a890f0',
  Ghost:'#705898', Grass:'#78c850', Ground:'#e0c068', Ice:'#98d8d8',
  Normal:'#a8a878', Poison:'#a040a0', Psychic:'#f85888', Rock:'#b8a038',
  Steel:'#b8b8d0', Water:'#6890f0',
};

function typeBadgeHtml(type) {
  return `<span class="type-badge type-bg-${type.toLowerCase()}">${type}</span>`;
}

const STATUS_LABELS = { brn:'BRN', par:'PAR', slp:'SLP', frz:'FRZ', psn:'PSN', tox:'TOX' };
function statusBadgeHtml(status) {
  if (!status) return '';
  return `<span class="status-badge status-${status}">${STATUS_LABELS[status] || status.toUpperCase()}</span>`;
}

function statDisplayName(stat) {
  return { atk:'Attack', def:'Defense', spa:'Sp. Atk', spd:'Sp. Def', spe:'Speed', accuracy:'Accuracy', evasion:'Evasion' }[stat] || stat;
}

function parsePokemonName(str) {
  if (!str) return '???';
  const match = str.match(/p[1-4][a-z]: (.+)/);
  return match ? match[1] : str;
}

function parseSide(str) {
  if (!str) return '';
  const match = str.match(/(p[1-4])/);
  return match ? match[1] : '';
}

function parseHp(condition) {
  if (!condition || condition.includes('fnt')) return { current: 0, max: 1, percent: 0 };
  const hpPart = condition.split(' ')[0];
  const [current, max] = hpPart.split('/').map(Number);
  return { current, max, percent: Math.round((current / max) * 100) };
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ==================
// Animations
// ==================
function showDamagePopup(side, amount, type = 'damage') {
  const field = $('#battle-field');
  const popup = document.createElement('div');
  popup.className = 'damage-popup' + (type === 'heal' ? ' heal' : '') + (type === 'crit' ? ' crit' : '');
  popup.textContent = type === 'heal' ? `+${amount}` : `-${amount}`;

  if (side === 'p1') {
    popup.style.left = '25%';
    popup.style.bottom = '35%';
  } else {
    popup.style.right = '25%';
    popup.style.top = '20%';
  }

  field.appendChild(popup);
  setTimeout(() => popup.remove(), 1300);
}

function showEffectivenessFlash(side, text) {
  const field = $('#battle-field');
  const flash = document.createElement('div');
  flash.className = 'effectiveness-flash';
  flash.textContent = text;

  if (side === 'p2') {
    flash.style.right = '15%';
    flash.style.top = '12%';
  } else {
    flash.style.left = '15%';
    flash.style.bottom = '28%';
  }

  field.appendChild(flash);
  setTimeout(() => flash.remove(), 1600);
}

function shakeSprite(side) {
  const el = side === 'p1' ? $('#player-sprite') : $('#opp-sprite');
  el.classList.add('sprite-hit');
  setTimeout(() => el.classList.remove('sprite-hit'), 500);
}

function faintSprite(side) {
  const el = side === 'p1' ? $('#player-sprite') : $('#opp-sprite');
  el.classList.add('sprite-faint');
}

// ==================
// Screen Management
// ==================
function showScreen(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  $(`#${id}`).classList.add('active');
}

function showPanel(id) {
  $$('.control-panel').forEach(p => p.classList.remove('active'));
  const el = $(`#${id}`);
  if (el) el.classList.add('active');
}

// ==================
// Gauntlet Flow
// ==================
$('#start-btn').addEventListener('click', async () => {
  $('#start-btn').disabled = true;
  try {
    const res = await fetch('/api/session/start', { method: 'POST' });
    const data = await res.json();
    sessionId = data.sessionId;
    roundResults = [];
    currentRound = 0;
    renderTypeChoices(data.typeChoices);
    showScreen('type-screen');
  } catch (e) { alert('Failed to start'); }
  $('#start-btn').disabled = false;
});

function renderTypeChoices(types) {
  const container = $('#type-choices');
  container.innerHTML = '';
  for (const type of types) {
    const btn = document.createElement('button');
    btn.className = 'type-choice-btn';
    btn.style.background = TYPE_COLORS[type] || '#555';
    btn.textContent = type;
    btn.addEventListener('click', () => chooseType(type));
    container.appendChild(btn);
  }
}

async function chooseType(type) {
  $$('.type-choice-btn').forEach(b => b.disabled = true);
  $('#type-loading').style.display = '';
  try {
    const res = await fetch(`/api/session/${sessionId}/choose-type`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type }),
    });
    const data = await res.json();
    renderTeamPreview(data.type, data.team);
    showScreen('team-screen');
  } catch (e) { alert('Failed to generate team'); }
  $('#type-loading').style.display = 'none';
  $$('.type-choice-btn').forEach(b => b.disabled = false);
}

function renderTeamPreview(type, team) {
  $('#team-type-label').textContent = type + ' TYPE';
  $('#team-type-label').style.background = TYPE_COLORS[type] || '#555';
  const container = $('#team-preview');
  container.innerHTML = '';

  for (const poke of team) {
    const card = document.createElement('div');
    card.className = 'team-pokemon-card';
    const movesDisplay = poke.moves.map(m => m.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())).join(', ');
    const spriteImg = miniSpriteUrl(poke.name);
    card.innerHTML = `
      <div class="card-sprite"><img src="${spriteImg}" alt="${poke.name}" onerror="this.style.display='none'"></div>
      <div class="card-name">${poke.name}</div>
      <div class="card-info">${poke.types.map(t => typeBadgeHtml(t)).join(' ')}</div>
      <div class="card-info">${poke.ability} | ${poke.item || 'No item'}</div>
      <div class="card-moves">${movesDisplay}</div>
    `;
    container.appendChild(card);
  }
}

$('#begin-battle-btn').addEventListener('click', () => startNextRound());

async function startNextRound() {
  try {
    const res = await fetch(`/api/session/${sessionId}/battle`, { method: 'POST' });
    const data = await res.json();
    battleId = data.battleId;
    currentRound = data.round;
    currentOpponentName = data.opponentName;

    $('#round-number').textContent = `Round ${data.round} of ${data.totalRounds}`;
    $('#opponent-name').textContent = data.opponentName;
    const dots = $('#difficulty-dots');
    dots.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const dot = document.createElement('div');
      dot.className = 'diff-dot' + (i < data.difficulty ? ' active' : '');
      dots.appendChild(dot);
    }
    showScreen('round-intro');
  } catch (e) { alert('Failed to start round'); }
}

$('#fight-round-btn').addEventListener('click', () => {
  sendingChoice = false;
  playerStatus = '';
  oppStatus = '';
  playerTypes = [];
  oppTypes = [];
  playerDexData = null;
  oppDexData = null;
  messageQueue = [];
  isPlayingMessages = false;

  showScreen('battle-screen');
  $('#log-content').innerHTML = '';
  $('#player-types').innerHTML = '';
  $('#opp-types').innerHTML = '';
  $('#player-status').innerHTML = '';
  $('#opp-status').innerHTML = '';
  $('#player-sprite').innerHTML = '';
  $('#player-sprite').className = 'pokemon-sprite';
  $('#opp-sprite').innerHTML = '';
  $('#opp-sprite').className = 'pokemon-sprite';

  $('#round-indicator').textContent = `Round ${currentRound} / 5`;
  const wins = roundResults.filter(r => r).length;
  const losses = roundResults.filter(r => !r).length;
  $('#score-indicator').textContent = `W:${wins} L:${losses}`;

  addLog('Battle started!', 'info');
  setTimeout(() => pollState(), 300);
  pollInterval = setInterval(() => pollState(), 1500);
});

// ==================
// Battle Polling & Log Parsing
// ==================
async function pollState() {
  if (!battleId || sendingChoice) return;
  try {
    const res = await fetch(`/api/battle/${battleId}/state`);
    const data = await res.json();
    if (data.logs.length) {
      for (const log of data.logs) parseBattleLog(log);
    }
    if (data.request) {
      currentRequest = data.request;
      if (!userBrowsing && !isPlayingMessages) updateControls();
    }
    if (data.gameOver) {
      clearInterval(pollInterval);
      if (!isPlayingMessages) {
        setTimeout(() => showRoundResult(data.winner), 1500);
      }
    }
  } catch (e) {}
}

// Parse battle log and queue animated messages
function parseBattleLog(raw) {
  const lines = raw.split('\n');
  const events = [];

  for (const line of lines) {
    if (!line.startsWith('|')) continue;
    const parts = line.slice(1).split('|');
    const cmd = parts[0];

    switch (cmd) {
      case 'player': case 'teamsize': case 'gametype': case 'gen': case 'rule': case '': case 'start': break;
      case 'tier': events.push({ type: 'log', text: `Format: ${parts[1]}`, cls: 'info' }); break;

      case 'switch': case 'drag': {
        const pokemon = parts[1], details = parts[2] || '', condition = parts[3] || '';
        const pokeName = parsePokemonName(pokemon), side = parseSide(pokemon);
        const speciesName = details.split(',')[0].trim();
        events.push({ type: 'switch', side, pokeName, speciesName, details, condition,
          text: `${side === 'p1' ? 'Go! ' + pokeName + '!' : currentOpponentName + ' sent out ' + pokeName + '!'}` });
        break;
      }

      case 'move': {
        const pokeName = parsePokemonName(parts[1]), move = parts[2], side = parseSide(parts[1]);
        events.push({ type: 'log', text: `${side === 'p1' ? pokeName : 'Foe ' + pokeName} used ${move}!`, cls: 'info', delay: 400 });
        break;
      }

      case '-damage': {
        const side = parseSide(parts[1]), condition = parts[2] || '', from = parts[3] || '';
        const pokeName = parsePokemonName(parts[1]);
        events.push({ type: 'damage', side, condition, pokeName, from, delay: 300 });
        break;
      }

      case '-heal': {
        const side = parseSide(parts[1]), condition = parts[2] || '';
        events.push({ type: 'heal', side, condition, pokeName: parsePokemonName(parts[1]), delay: 300 });
        break;
      }

      case '-supereffective':
        events.push({ type: 'effectiveness', text: "It's super effective!", target: 'last', delay: 200 });
        break;
      case '-resisted':
        events.push({ type: 'effectiveness', text: "It's not very effective...", target: 'last', delay: 200 });
        break;
      case '-crit':
        events.push({ type: 'crit', delay: 200 });
        break;
      case '-miss':
        events.push({ type: 'log', text: `${parsePokemonName(parts[1])}'s attack missed!`, cls: 'info', delay: 300 });
        break;
      case '-immune':
        events.push({ type: 'log', text: `It doesn't affect ${parsePokemonName(parts[1])}...`, cls: 'info', delay: 300 });
        break;
      case '-fail':
        events.push({ type: 'log', text: 'But it failed!', cls: 'info', delay: 300 });
        break;

      case '-boost': {
        const pokeName = parsePokemonName(parts[1]), stat = statDisplayName(parts[2]);
        const amount = parseInt(parts[3]) || 1, side = parseSide(parts[1]);
        events.push({ type: 'log', text: `${side === 'p1' ? pokeName : 'Foe ' + pokeName}'s ${stat} rose${amount >= 2 ? ' sharply' : ''}!`, cls: 'boost', delay: 300 });
        break;
      }

      case '-unboost': {
        const pokeName = parsePokemonName(parts[1]), stat = statDisplayName(parts[2]);
        const amount = parseInt(parts[3]) || 1, side = parseSide(parts[1]);
        events.push({ type: 'log', text: `${side === 'p1' ? pokeName : 'Foe ' + pokeName}'s ${stat} fell${amount >= 2 ? ' harshly' : ''}!`, cls: 'damage', delay: 300 });
        break;
      }

      case '-status': {
        const pokeName = parsePokemonName(parts[1]), status = parts[2], side = parseSide(parts[1]);
        const names = { brn:'burned', par:'paralyzed', slp:'fell asleep', frz:'was frozen', psn:'was poisoned', tox:'was badly poisoned' };
        events.push({ type: 'status', side, status, text: `${side === 'p1' ? pokeName : 'Foe ' + pokeName} ${names[status] || status}!`, delay: 300 });
        break;
      }

      case '-curestatus': {
        const side = parseSide(parts[1]);
        events.push({ type: 'curestatus', side, text: `${side === 'p1' ? parsePokemonName(parts[1]) : 'Foe ' + parsePokemonName(parts[1])} was cured!`, delay: 300 });
        break;
      }

      case 'faint': {
        const pokeName = parsePokemonName(parts[1]), side = parseSide(parts[1]);
        events.push({ type: 'faint', side, text: `${side === 'p1' ? pokeName : 'Foe ' + pokeName} fainted!`, delay: 600 });
        break;
      }

      case 'win':
        events.push({ type: 'win', winner: parts[1], text: `${parts[1]} wins!`, delay: 500 });
        break;
      case 'tie':
        events.push({ type: 'win', winner: 'tie', text: "It's a tie!", delay: 500 });
        break;
      case 'turn':
        events.push({ type: 'log', text: `--- Turn ${parts[1]} ---`, cls: 'info', delay: 200 });
        break;

      case '-weather':
        if (parts[1] !== 'none' && !(parts[2] || '').includes('upkeep'))
          events.push({ type: 'log', text: `The weather became ${parts[1]}!`, cls: 'info', delay: 200 });
        break;
      case '-ability':
        events.push({ type: 'log', text: `${parsePokemonName(parts[1])}'s ${parts[2]}!`, cls: 'info', delay: 200 });
        break;
      case 'cant':
        events.push({ type: 'log', text: `${parsePokemonName(parts[1])} can't move!`, cls: 'info', delay: 300 });
        break;
      default: break;
    }
  }

  // Queue events for animated playback
  messageQueue.push(...events);
  if (!isPlayingMessages) playMessages();
}

// Animated sequential message playback
async function playMessages() {
  if (isPlayingMessages) return;
  isPlayingMessages = true;
  let lastDamageSide = null;

  while (messageQueue.length) {
    const evt = messageQueue.shift();
    const d = evt.delay || 150;

    switch (evt.type) {
      case 'log':
        addLog(evt.text, evt.cls);
        break;

      case 'switch': {
        addLog(evt.text, 'switch');
        if (evt.side === 'p1') {
          playerActiveName = evt.pokeName;
          playerStatus = '';
          updatePlayerPokemon(evt.pokeName, evt.details, evt.condition);
          setSprite('player-sprite', evt.speciesName, true);
          loadAndDisplayTypes(evt.speciesName, 'p1');
          updateStatusDisplay('p1');
          lastPlayerHp = parseHp(evt.condition);
        } else {
          oppActiveName = evt.pokeName;
          oppStatus = '';
          updateOppPokemon(evt.pokeName, evt.details, evt.condition);
          setSprite('opp-sprite', evt.speciesName, false);
          loadAndDisplayTypes(evt.speciesName, 'p2');
          updateStatusDisplay('p2');
          lastOppHp = parseHp(evt.condition);
        }
        break;
      }

      case 'damage': {
        const newHp = parseHp(evt.condition);
        const oldHp = evt.side === 'p1' ? lastPlayerHp : lastOppHp;
        const dmg = Math.max(0, oldHp.current - newHp.current);

        if (evt.side === 'p1') { updatePlayerHp(evt.condition); lastPlayerHp = newHp; }
        else { updateOppHp(evt.condition); lastOppHp = newHp; }

        shakeSprite(evt.side);
        if (dmg > 0) showDamagePopup(evt.side, dmg);
        lastDamageSide = evt.side;

        if (evt.from && evt.from.includes('[from]')) {
          const prefix = evt.side === 'p1' ? evt.pokeName : 'Foe ' + evt.pokeName;
          addLog(`${prefix} took damage from ${evt.from.replace('[from] ', '')}!`, 'damage');
        }
        break;
      }

      case 'heal': {
        const newHp = parseHp(evt.condition);
        const oldHp = evt.side === 'p1' ? lastPlayerHp : lastOppHp;
        const healed = Math.max(0, newHp.current - oldHp.current);

        if (evt.side === 'p1') { updatePlayerHp(evt.condition); lastPlayerHp = newHp; }
        else { updateOppHp(evt.condition); lastOppHp = newHp; }

        if (healed > 0) showDamagePopup(evt.side, healed, 'heal');
        addLog(`${evt.side === 'p1' ? evt.pokeName : 'Foe ' + evt.pokeName} recovered HP!`, 'heal');
        break;
      }

      case 'effectiveness':
        addLog(evt.text, evt.text.includes('super') ? 'damage' : 'info');
        if (lastDamageSide) showEffectivenessFlash(lastDamageSide, evt.text);
        break;

      case 'crit':
        addLog('A critical hit!', 'damage');
        break;

      case 'status':
        if (evt.side === 'p1') playerStatus = evt.status; else oppStatus = evt.status;
        updateStatusDisplay(evt.side);
        addLog(evt.text, 'damage');
        break;

      case 'curestatus':
        if (evt.side === 'p1') playerStatus = ''; else oppStatus = '';
        updateStatusDisplay(evt.side);
        addLog(evt.text, 'heal');
        break;

      case 'faint':
        addLog(evt.text, 'faint');
        faintSprite(evt.side);
        if (evt.side === 'p1') { updatePlayerHp('0 fnt'); playerStatus = ''; updateStatusDisplay('p1'); }
        else { updateOppHp('0 fnt'); oppStatus = ''; updateStatusDisplay('p2'); }
        break;

      case 'win':
        addLog(evt.text, 'win');
        break;
    }

    await delay(d);
  }

  isPlayingMessages = false;

  // After all messages played, update controls
  if (currentRequest) updateControls();
}

// ==================
// Display Updates
// ==================
async function loadAndDisplayTypes(speciesName, side) {
  await fetchPokemonData([speciesName]);
  const data = pokemonDataCache[speciesName];
  if (!data) return;
  const html = data.types.map(t => typeBadgeHtml(t)).join('');
  if (side === 'p1') { playerTypes = data.types; playerDexData = data; $('#player-types').innerHTML = html; }
  else { oppTypes = data.types; oppDexData = data; $('#opp-types').innerHTML = html; }
}

function updateStatusDisplay(side) {
  if (side === 'p1') $('#player-status').innerHTML = statusBadgeHtml(playerStatus);
  else $('#opp-status').innerHTML = statusBadgeHtml(oppStatus);
}

function setSprite(elementId, pokeName, isBack) {
  const el = $(`#${elementId}`);
  el.className = 'pokemon-sprite'; // reset faint class
  const url = spriteUrl(pokeName, isBack);
  const fallback = spriteUrlFallback(pokeName, isBack);
  const img = new Image();
  img.style.maxHeight = '96px';
  img.src = url;
  img.alt = pokeName;
  img.onerror = () => { img.onerror = null; img.src = fallback; };
  el.innerHTML = '';
  el.appendChild(img);
}

function updatePlayerPokemon(pokeName, details, condition) {
  $('#player-name').textContent = pokeName;
  const m = details.match(/L(\d+)/);
  $('#player-level').textContent = m ? `Lv${m[1]}` : 'Lv100';
  updatePlayerHp(condition);
}

function updateOppPokemon(pokeName, details, condition) {
  $('#opp-name').textContent = pokeName;
  const m = details.match(/L(\d+)/);
  $('#opp-level').textContent = m ? `Lv${m[1]}` : 'Lv100';
  updateOppHp(condition);
}

function updatePlayerHp(condition) {
  const hp = parseHp(condition);
  $('#player-hp-bar').style.width = hp.percent + '%';
  $('#player-hp-bar').className = 'hp-bar' + (hp.percent <= 20 ? ' red' : hp.percent <= 50 ? ' yellow' : '');
  $('#player-hp-text').textContent = condition.includes('fnt') ? 'FNT' : `${hp.current}/${hp.max}`;
}

function updateOppHp(condition) {
  const hp = parseHp(condition);
  $('#opp-hp-bar').style.width = hp.percent + '%';
  $('#opp-hp-bar').className = 'hp-bar' + (hp.percent <= 20 ? ' red' : hp.percent <= 50 ? ' yellow' : '');
  $('#opp-hp-text').textContent = condition.includes('fnt') ? 'FNT' : `${hp.percent}%`;
}

// ==================
// Controls
// ==================
function updateControls() {
  if (!currentRequest) return;
  if (currentRequest.wait) { showPanel('waiting'); return; }
  if (currentRequest.side?.pokemon) playerPokemon = currentRequest.side.pokemon;
  if (currentRequest.forceSwitch) { renderForceSwitch(); showPanel('force-switch'); }
  else if (currentRequest.active) showPanel('action-buttons');
  else if (currentRequest.teamPreview) sendChoice('default');
}

async function renderMoves() {
  const grid = $('#moves-grid');
  grid.innerHTML = '<p style="color:#888; grid-column:span 2; text-align:center; font-size:0.35rem;">Loading...</p>';
  if (!currentRequest?.active?.[0]) return;
  const moves = currentRequest.active[0].moves || [];
  if (!moves.length) { grid.innerHTML = '<p style="color:#888; font-size:0.35rem;">No moves</p>'; return; }
  await fetchMoveData(moves.map(m => m.id));
  grid.innerHTML = '';
  moves.forEach((move, i) => {
    const d = moveDataCache[move.id];
    const btn = document.createElement('button');
    btn.className = 'move-btn';
    if (d) btn.classList.add(`type-${d.type.toLowerCase()}`);
    btn.disabled = move.disabled;
    const typeName = d ? d.type : '???';
    const power = d ? (d.basePower || '-') : '?';
    const accuracy = d ? (d.accuracy === true ? '-' : d.accuracy) : '?';
    const category = d ? d.category : '?';
    btn.innerHTML = `
      <span class="move-name">${move.move}</span>
      <span class="move-type-badge type-bg-${typeName.toLowerCase()}">${typeName}</span>
      <span class="move-info">${category} Pwr:${power} Acc:${accuracy}</span>
      <span class="move-pp">PP ${move.pp}/${move.maxpp}</span>
    `;
    if (d?.desc) btn.title = d.desc;
    btn.addEventListener('click', () => sendChoice(`move ${i + 1}`));
    grid.appendChild(btn);
  });
}

function renderSwitch() {
  const grid = $('#switch-grid');
  grid.innerHTML = '';
  if (!playerPokemon.length) return;
  playerPokemon.forEach((poke, i) => {
    if (poke.active) return;
    const btn = document.createElement('button');
    btn.className = 'switch-btn';
    const fnt = poke.condition.endsWith('fnt');
    btn.disabled = fnt;
    const hp = parseHp(poke.condition);
    const pokeName = poke.ident.split(': ')[1] || poke.details.split(',')[0];
    const speciesName = poke.details.split(',')[0].trim();
    const spriteImg = miniSpriteUrl(speciesName);
    btn.innerHTML = `
      <div class="switch-sprite"><img src="${spriteImg}" alt="${pokeName}" onerror="this.style.display='none'"></div>
      <div class="switch-text">
        <div class="switch-pokemon-name">${pokeName}</div>
        <div class="switch-pokemon-hp">${fnt ? 'FNT' : `${hp.current}/${hp.max}`}</div>
      </div>`;
    btn.addEventListener('click', () => sendChoice(`switch ${i + 1}`));
    grid.appendChild(btn);
  });
}

function renderForceSwitch() {
  const grid = $('#force-switch-grid');
  grid.innerHTML = '';
  if (!playerPokemon.length) return;
  playerPokemon.forEach((poke, i) => {
    if (poke.active) return;
    const btn = document.createElement('button');
    btn.className = 'switch-btn';
    const fnt = poke.condition.endsWith('fnt');
    btn.disabled = fnt;
    const hp = parseHp(poke.condition);
    const pokeName = poke.ident.split(': ')[1] || poke.details.split(',')[0];
    const speciesName = poke.details.split(',')[0].trim();
    const spriteImg = miniSpriteUrl(speciesName);
    btn.innerHTML = `
      <div class="switch-sprite"><img src="${spriteImg}" alt="${pokeName}" onerror="this.style.display='none'"></div>
      <div class="switch-text">
        <div class="switch-pokemon-name">${pokeName}</div>
        <div class="switch-pokemon-hp">${fnt ? 'FNT' : `${hp.current}/${hp.max}`}</div>
      </div>`;
    btn.addEventListener('click', () => sendChoice(`switch ${i + 1}`));
    grid.appendChild(btn);
  });
}

async function sendChoice(choice) {
  if (sendingChoice) return;
  sendingChoice = true;
  userBrowsing = false;
  showPanel('waiting');
  try {
    const res = await fetch(`/api/battle/${battleId}/choose`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice }),
    });
    const data = await res.json();
    if (data.logs.length) for (const log of data.logs) parseBattleLog(log);
    if (data.request) currentRequest = data.request;
    // Don't update controls here - let playMessages handle it after animations
    if (data.gameOver) {
      clearInterval(pollInterval);
      // Wait for animations to finish, then show result
      const checkDone = setInterval(() => {
        if (!isPlayingMessages) {
          clearInterval(checkDone);
          setTimeout(() => showRoundResult(data.winner), 800);
        }
      }, 200);
    }
  } catch (e) {
    addLog('Error: ' + e.message, 'damage');
    showPanel('action-buttons');
  }
  sendingChoice = false;
}

// Button handlers
$('#btn-fight').addEventListener('click', () => { userBrowsing = true; renderMoves(); showPanel('move-buttons'); });
$('#btn-pokemon').addEventListener('click', () => { userBrowsing = true; renderSwitch(); showPanel('switch-buttons'); });
$('#btn-back-moves').addEventListener('click', () => { userBrowsing = false; showPanel('action-buttons'); });
$('#btn-back-switch').addEventListener('click', () => { userBrowsing = false; showPanel('action-buttons'); });

// ==================
// Round Results
// ==================
function showRoundResult(winner) {
  const won = winner === 'Player';
  roundResults.push(won);
  $('#round-result-text').textContent = won ? `You defeated ${currentOpponentName}!` : `${currentOpponentName} defeated you...`;
  $('#round-result-text').style.color = won ? '#4caf50' : '#c03028';
  fetch(`/api/session/${sessionId}/round-result`, { method: 'POST' });
  $('#btn-next-round').textContent = currentRound >= 5 ? 'See Results' : 'Next Round';
  showPanel('round-result-panel');
}

$('#btn-next-round').addEventListener('click', () => {
  if (currentRound >= 5) showGauntletComplete();
  else startNextRound();
});

function showGauntletComplete() {
  const wins = roundResults.filter(r => r).length;
  const losses = roundResults.filter(r => !r).length;
  if (wins === 5) $('#complete-title').textContent = 'Gauntlet Champion!';
  else if (wins >= 3) $('#complete-title').textContent = 'Great Run!';
  else $('#complete-title').textContent = 'Gauntlet Over';
  $('#complete-record').textContent = `${wins} Wins - ${losses} Losses`;
  const summary = $('#complete-summary');
  summary.innerHTML = '';
  roundResults.forEach((won, i) => {
    const pip = document.createElement('div');
    pip.className = 'round-pip ' + (won ? 'win' : 'loss');
    pip.textContent = i + 1;
    summary.appendChild(pip);
  });
  showScreen('complete-screen');
}

$('#btn-play-again').addEventListener('click', () => { sessionId = null; battleId = null; showScreen('start-screen'); });

// ==================
// Stats Modal
// ==================
function openStatsModal(side) {
  const modal = $('#stats-modal'), modalBox = $('#modal-box');
  const isPlayer = side === 'p1';
  modalBox.className = 'modal-content ' + (isPlayer ? 'player-modal' : 'opponent-modal');
  $('#modal-label').className = 'modal-label ' + (isPlayer ? 'player' : 'opponent');
  $('#modal-label').textContent = isPlayer ? 'YOUR POKEMON' : 'OPPONENT POKEMON';
  $('#modal-name').textContent = isPlayer ? playerActiveName : oppActiveName;
  $('#modal-types').innerHTML = (isPlayer ? playerTypes : oppTypes).map(t => typeBadgeHtml(t)).join('');
  const dexData = isPlayer ? playerDexData : oppDexData;

  if (isPlayer && currentRequest?.side?.pokemon) {
    const active = currentRequest.side.pokemon.find(p => p.active);
    if (active) {
      const ab = (active.ability || active.baseAbility || '???').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
      const it = active.item ? active.item.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()) : 'None';
      $('#modal-ability').innerHTML = `Ability: <span>${ab}</span>`; $('#modal-ability').style.display = '';
      $('#modal-item').innerHTML = `Item: <span>${it}</span>`; $('#modal-item').style.display = '';
    }
  } else {
    if (dexData?.abilities?.length) { $('#modal-ability').innerHTML = `Abilities: <span>${dexData.abilities.join(', ')}</span>`; $('#modal-ability').style.display = ''; }
    else $('#modal-ability').style.display = 'none';
    $('#modal-item').style.display = 'none';
  }

  const sg = $('#modal-stats'); sg.innerHTML = '';
  if (isPlayer && currentRequest?.side?.pokemon) {
    const active = currentRequest.side.pokemon.find(p => p.active);
    if (active?.stats) {
      const hp = parseHp(active.condition);
      const mx = Math.max(hp.max, active.stats.atk, active.stats.def, active.stats.spa, active.stats.spd, active.stats.spe);
      const s = v => Math.min(100, (v / mx) * 100);
      const h = document.createElement('p'); h.style.cssText = 'color:#6890f0;font-size:0.3rem;grid-column:span 3;margin-bottom:0.2rem;'; h.textContent = 'Actual Stats'; sg.appendChild(h);
      renderStatBars(sg, [
        { label:'HP', value:`${hp.current}/${hp.max}`, barPercent:hp.percent, color:hp.percent<=20?'#c03028':hp.percent<=50?'#e8a317':'#4caf50' },
        { label:'Atk', value:active.stats.atk, barPercent:s(active.stats.atk), color:'#c03028' },
        { label:'Def', value:active.stats.def, barPercent:s(active.stats.def), color:'#f08030' },
        { label:'SpA', value:active.stats.spa, barPercent:s(active.stats.spa), color:'#6890f0' },
        { label:'SpD', value:active.stats.spd, barPercent:s(active.stats.spd), color:'#78c850' },
        { label:'Spe', value:active.stats.spe, barPercent:s(active.stats.spe), color:'#f85888' },
      ]);
    }
  } else if (dexData) {
    const bs = dexData.baseStats, mx = Math.max(bs.hp, bs.atk, bs.def, bs.spa, bs.spd, bs.spe, 150);
    const s = v => Math.min(100, (v / mx) * 100);
    const h = document.createElement('p'); h.style.cssText = 'color:#c03028;font-size:0.3rem;grid-column:span 3;margin-bottom:0.2rem;'; h.textContent = 'Base Stats'; sg.appendChild(h);
    renderStatBars(sg, [
      { label:'HP', value:bs.hp, barPercent:s(bs.hp), color:'#4caf50' },
      { label:'Atk', value:bs.atk, barPercent:s(bs.atk), color:'#c03028' },
      { label:'Def', value:bs.def, barPercent:s(bs.def), color:'#f08030' },
      { label:'SpA', value:bs.spa, barPercent:s(bs.spa), color:'#6890f0' },
      { label:'SpD', value:bs.spd, barPercent:s(bs.spd), color:'#78c850' },
      { label:'Spe', value:bs.spe, barPercent:s(bs.spe), color:'#f85888' },
    ]);
  }
  modal.classList.add('active');
}

function renderStatBars(container, stats) {
  for (const stat of stats) {
    const label = document.createElement('div'); label.className = 'stat-label'; label.textContent = stat.label;
    const bc = document.createElement('div'); bc.className = 'stat-bar-container';
    const bar = document.createElement('div'); bar.className = 'stat-bar'; bar.style.width = stat.barPercent+'%'; bar.style.background = stat.color;
    bc.appendChild(bar);
    const val = document.createElement('div'); val.className = 'stat-value'; val.textContent = stat.value;
    container.appendChild(label); container.appendChild(bc); container.appendChild(val);
  }
}

$('#player-sprite').addEventListener('click', () => openStatsModal('p1'));
$('#opp-sprite').addEventListener('click', () => openStatsModal('p2'));
$('#modal-close').addEventListener('click', () => $('#stats-modal').classList.remove('active'));
$('#stats-modal').addEventListener('click', (e) => { if (e.target === $('#stats-modal')) $('#stats-modal').classList.remove('active'); });

function addLog(text, type = '') {
  const el = document.createElement('div');
  el.className = 'log-line' + (type ? ' ' + type : '');
  el.textContent = text;
  $('#log-content').appendChild(el);
  $('#battle-log').scrollTop = $('#battle-log').scrollHeight;
}
