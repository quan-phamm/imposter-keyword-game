// API duy nhất của game: POST /api/room  { action, code, token, ... }
// Server giữ toàn bộ vai trò và từ khóa; mỗi người chỉ nhận thẻ của chính mình.
// [chủ đề, từ 1, từ 2, gợi ý Classic, nhóm (Đời thường/Giới trẻ/Người thật/18+), 1 = chỉ dùng cho Classic]
const BANK = require('../data/bank.json');

// Tìm cấu hình Upstash dù Vercel đặt tên biến kiểu nào (có hoặc không có Custom Prefix).
function findRedis() {
  const E = process.env, keys = Object.keys(E);
  for (const k of keys) {
    const m = k.match(/^(.*?)(KV_REST_API|UPSTASH_REDIS_REST|REDIS_REST|REST_API)_URL$/);
    if (!m || !E[k]) continue;
    const t = E[m[1] + m[2] + '_TOKEN'];
    if (t) return { url: E[k], tok: t };
  }
  // Chỉ có chuỗi kết nối rediss://default:MATKHAU@host:6379 → dùng REST API của Upstash cùng host.
  for (const k of keys) {
    if (!/(REDIS_URL|KV_URL)$/.test(k) || !E[k]) continue;
    try { const u = new URL(E[k]); if (/upstash\.io$/.test(u.hostname) && u.password) return { url: 'https://' + u.hostname, tok: decodeURIComponent(u.password) }; } catch (e) {}
  }
  return null;
}
const RC = findRedis();
const R_URL = RC && RC.url, R_TOK = RC && RC.tok;
const MEM = !RC; // không có Redis: lưu tạm trong bộ nhớ (chỉ để chạy thử)
const ENV_SEEN = Object.keys(process.env).filter(k => /REDIS|KV_|UPSTASH/.test(k)).sort();
const mem = globalThis.__imposterRooms || (globalThis.__imposterRooms = new Map());
const TTL = 6 * 3600;

async function redis(cmd) {
  const r = await fetch(R_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${R_TOK}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error('Redis: ' + j.error);
  return j.result;
}
async function load(code) {
  if (MEM) { const s = mem.get(code); return s ? JSON.parse(s) : null; }
  const s = await redis(['GET', 'room:' + code]);
  return s ? JSON.parse(s) : null;
}
async function save(room) {
  room.v = (room.v || 0) + 1;
  const s = JSON.stringify(room);
  if (MEM) { mem.set(room.code, s); return; }
  await redis(['SET', 'room:' + room.code, s, 'EX', TTL]);
}
async function lock(code) {
  if (MEM) return async () => {};
  const k = 'lock:' + code, id = Math.random().toString(36).slice(2);
  for (let i = 0; i < 40; i++) {
    if (await redis(['SET', k, id, 'NX', 'PX', 3000])) {
      return async () => { try { if ((await redis(['GET', k])) === id) await redis(['DEL', k]); } catch (e) {} };
    }
    await new Promise(r => setTimeout(r, 75));
  }
  throw err('Phòng đang bận, thử lại.');
}

const err = (m, status = 400) => Object.assign(new Error(m), { status });
const rid = n => { let s = ''; const a = 'abcdefghijkmnpqrstuvwxyz23456789'; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
const genCode = () => { let s = ''; const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; for (let i = 0; i < 4; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const groupOk = (c, x) => (x[4] !== '18+' || c.adult) && (x[4] !== 'Người thật' || c.real);
const modeOk = (c, x) => c.mode === 'classic' || !x[5];
const cleanName = n => { const t = String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24); if (!t) throw err('Nhập tên của bạn.'); return t; };
const newPlayer = name => ({ id: rid(6), token: rid(24), name, alive: true, role: null, word: null, seen: false });
const defCfg = () => { const c = { mode: 'classic', imp: 1, mw: 0, mates: true, guess: true, reveal: 'role', vote: 'public', adult: false, real: false }; c.cats = [...new Set(BANK.filter(x => groupOk(c, x)).map(x => x[0]))]; return c; };
const bank = room => BANK.concat(room.custom.map(c => ['Tự thêm', c[0], c[1], c[2], 'Đời thường', 0]));
const eligible = room => bank(room).filter(x => groupOk(room.cfg, x) && modeOk(room.cfg, x));
const allCats = room => [...new Set(eligible(room).map(x => x[0]))];
const canGuess = (g, p) => p.role === 'mw' || (p.role === 'imp' && g.cfg.guess);
const roleName = (role, mode) => role === 'mw' ? 'Mr. White' : mode === 'classic' ? (role === 'imp' ? 'Imposter' : 'Dân thường') : (role === 'imp' ? 'Imposter (keyword thiểu số)' : 'Dân thường (keyword đa số)');

const okCounts = (n, imp, mw) => n - imp - mw > imp;
function clamp(room) {
  const c = room.cfg, n = room.players.length;
  c.imp = Math.max(1, c.imp | 0); c.mw = Math.max(0, c.mw | 0);
  while (!okCounts(n, c.imp, c.mw) && c.mw > 0) c.mw--;
  while (!okCounts(n, c.imp, c.mw) && c.imp > 1) c.imp--;
  if ((c.mw > 0 || c.guess) && c.reveal === 'hidden') c.reveal = 'role';
  const cats = allCats(room), had = c.cats.length; c.cats = c.cats.filter(x => cats.includes(x));
  if (had && !c.cats.length) c.cats = cats.slice(); // phòng cũ: tên chủ đề đã đổi
}
function applyCfg(room, x) {
  const c = room.cfg, before = allCats(room);
  if (x.mode === 'classic' || x.mode === 'unaware') c.mode = x.mode;
  const n = room.players.length;
  if (x.imp != null && Number.isFinite(+x.imp)) { c.imp = Math.max(1, Math.min(19, +x.imp | 0)); while (c.imp > 1 && !okCounts(n, c.imp, c.mw)) c.imp--; }
  if (x.mw != null && Number.isFinite(+x.mw)) { c.mw = Math.max(0, Math.min(19, +x.mw | 0)); while (c.mw > 0 && !okCounts(n, c.imp, c.mw)) c.mw--; }
  for (const k of ['mates', 'guess', 'adult', 'real']) if (typeof x[k] === 'boolean') c[k] = x[k];
  if (x.reveal === 'role' || x.reveal === 'hidden') c.reveal = x.reveal;
  if (['public', 'secret', 'offline'].includes(x.vote)) c.vote = x.vote;
  if (Array.isArray(x.cats)) c.cats = x.cats.map(String);
  else for (const k of allCats(room)) if (!before.includes(k) && !c.cats.includes(k)) c.cats.push(k); // bật 18+ / Người thật thì chọn sẵn chủ đề mới
  clamp(room);
}
function problems(room) {
  const c = room.cfg, n = room.players.length, e = [];
  if (n < 3) e.push('Cần ít nhất 3 người chơi.');
  else if (!okCounts(n, c.imp, c.mw)) e.push('Dân thường phải đông hơn Imposter.');
  if (!eligible(room).some(x => c.cats.includes(x[0]))) e.push('Chọn ít nhất một chủ đề từ khóa.');
  return e;
}
function deal(room) {
  const e = problems(room); if (e.length) throw err(e.join(' '));
  const c = room.cfg, n = room.players.length;
  const pool = eligible(room).filter(x => c.cats.includes(x[0])).map(x => ({ x, k: x[1] + '|' + x[2] }));
  let fresh = pool.filter(o => !room.used.includes(o.k));
  if (!fresh.length) { room.used = room.used.filter(k => !pool.some(o => o.k === k)); fresh = pool; }
  const o = fresh[Math.floor(Math.random() * fresh.length)]; room.used.push(o.k);
  let [cat, a, b, hint] = o.x; if (Math.random() < 0.5) [a, b] = [b, a];
  const roles = shuffle([...Array(c.imp).fill('imp'), ...Array(c.mw).fill('mw'), ...Array(n - c.imp - c.mw).fill('civ')]);
  room.players.forEach((p, i) => { p.role = roles[i]; p.word = roles[i] === 'civ' ? a : roles[i] === 'imp' && c.mode === 'unaware' ? b : null; p.alive = true; p.seen = false; });
  const cand = room.players.filter(p => p.role !== 'mw');
  room.g = { id: rid(6), cfg: JSON.parse(JSON.stringify(c)), mode: c.mode, cat, main: a, other: b, hint, round: 1,
    first: cand[Math.floor(Math.random() * cand.length)].id, log: [], hist: [], pending: null, win: null, vote: null, lastVote: null };
  room.phase = 'play';
}
function check(room) {
  const al = room.players.filter(p => p.alive), I = al.filter(p => p.role === 'imp').length, C = al.filter(p => p.role === 'civ').length, M = al.filter(p => p.role === 'mw');
  if (M.length && (al.length <= 2 || (I === 0 && C === 0))) return { side: 'mw', why: `${M.map(p => p.name).join(', ')} sống sót tới hai người cuối.` };
  if (I === 0) return { side: 'civ', why: 'Toàn bộ Imposter đã bị loại.' };
  if (I >= C) return { side: 'imp', why: `Còn ${I} Imposter và ${C} Dân thường.` };
  return null;
}
const snap = room => JSON.stringify({ alive: room.players.map(p => p.alive), log: room.g.log, round: room.g.round, pending: room.g.pending, win: room.g.win, phase: room.phase, vote: room.g.vote || null, lastVote: room.g.lastVote || null });
const voteMode = g => g.cfg.vote || 'public';
function closeVote(room) {
  const g = room.g, v = g.vote, al = room.players.filter(p => p.alive);
  g.hist.push(snap(room));
  const tally = new Map(al.map(p => [p.id, 0]));
  for (const [from, to] of Object.entries(v.ballots)) if (tally.has(to) && al.some(p => p.id === from)) tally.set(to, tally.get(to) + 1);
  const rows = [...tally].map(([id, n]) => ({ id, name: room.players.find(p => p.id === id).name, n })).filter(r => r.n > 0).sort((a, b) => b.n - a.n);
  const max = rows.length ? rows[0].n : 0, top = rows.filter(r => r.n === max);
  const nameOf = id => (room.players.find(p => p.id === id) || {}).name;
  g.lastVote = { round: g.round, mode: voteMode(g), tally: rows, cast: Object.keys(v.ballots).length, total: al.length,
    skips: Object.values(v.ballots).filter(t => t === 'skip').length,
    ballots: voteMode(g) === 'public' ? al.map(p => ({ from: p.name, to: v.ballots[p.id] === undefined ? null : v.ballots[p.id] === 'skip' ? 'skip' : nameOf(v.ballots[p.id]) })) : null,
    outcome: max === 0 ? 'none' : top.length > 1 ? 'tie' : 'elim', tied: top.length > 1 ? top.map(r => r.id) : null, out: top.length === 1 && max > 0 ? top[0].id : null };
  g.vote = null;
  if (g.lastVote.outcome === 'none') { g.log.push({ type: 'none', round: g.round, text: 'Không ai bị vote. Không ai bị loại.' }); g.round++; }
  else if (g.lastVote.outcome === 'elim') {
    const p = room.players.find(x => x.id === g.lastVote.out);
    if (canGuess(g, p)) g.pending = { pid: p.id }; else eliminate(room, p, 'none');
  }
}
function eliminate(room, p, gr) {
  const g = room.g, ok = canGuess(g, p);
  p.alive = false; g.pending = null;
  const shown = g.cfg.reveal === 'role';
  g.log.push({ round: g.round, pid: p.id, name: p.name, role: shown ? p.role : null, roleName: shown ? roleName(p.role, g.mode) : null,
    gtxt: ok && gr !== 'none' ? (gr === 'right' ? 'Đoán đúng từ khóa.' : 'Đoán sai từ khóa.') : '' });
  let w = null;
  if (gr === 'right' && ok) w = p.role === 'imp' ? { side: 'imp', why: `${p.name} bị vote ra nhưng đoán đúng từ khóa chính.` } : { side: 'mw', why: `${p.name} bị vote ra và đoán đúng từ khóa chính.` };
  else w = check(room);
  g.round++;
  if (w) { g.win = w; room.phase = 'end'; }
}

function card(room, me) {
  const g = room.g; if (!g || !me.role) return null;
  const c = g.cfg, cat = me.role !== 'mw' ? g.cat : null;
  if (me.role === 'mw') return { kind: 'mw', guess: true };
  if (g.mode === 'classic' && me.role === 'imp') {
    return { kind: 'imp', hint: g.hint, cat, mates: c.mates ? room.players.filter(p => p.role === 'imp' && p.id !== me.id).map(p => p.name) : null };
  }
  return { kind: g.mode === 'classic' ? 'civ' : 'word', word: me.word, cat };
}
function counts(room, showAlive) {
  const t = { civ: 0, imp: 0, mw: 0 }, a = { civ: 0, imp: 0, mw: 0 };
  for (const p of room.players) if (p.role) { t[p.role]++; if (p.alive) a[p.role]++; }
  return { total: t, alive: showAlive ? a : null };
}
function view(room, me) {
  const g = room.g, ended = room.phase === 'end', host = me.id === room.host;
  return {
    v: room.v, code: room.code, phase: room.phase, mem: MEM, envSeen: MEM ? ENV_SEEN : undefined, cats: allCats(room), custom: host ? room.custom : [], cfg: room.cfg,
    me: { id: me.id, name: me.name, host, alive: me.alive },
    players: room.players.map(p => ({ id: p.id, name: p.name, host: p.id === room.host, alive: p.alive, seen: p.seen,
      role: ended ? p.role : (g && !p.alive && g.cfg.reveal === 'role' ? p.role : null), word: ended ? p.word : null })),
    card: g ? card(room, me) : null,
    game: g ? {
      id: g.id, mode: g.mode, round: g.round, first: g.first, log: g.log, win: g.win, reveal: g.cfg.reveal, guess: g.cfg.guess,
      imp: g.cfg.imp, mw: g.cfg.mw, canUndo: host && g.hist.length > 0, voteMode: voteMode(g),
      counts: counts(room, ended || g.cfg.reveal === 'role'),
      vote: g.vote ? { cands: g.vote.cands, voted: Object.keys(g.vote.ballots), my: g.vote.ballots[me.id] || null, need: room.players.filter(p => p.alive).length } : null,
      lastVote: g.lastVote || null,
      pending: g.pending ? { pid: g.pending.pid, name: (room.players.find(p => p.id === g.pending.pid) || {}).name, me: g.pending.pid === me.id } : null,
      end: ended ? { main: g.main, other: g.other, hint: g.hint, cat: g.cat } : null,
    } : null,
  };
}

async function handle(b) {
  const A = b.action;
  if (A === 'create') {
    const name = cleanName(b.name);
    let code = genCode();
    for (let i = 0; i < 20 && (await load(code)); i++) code = genCode();
    const p = newPlayer(name);
    const room = { code, host: p.id, phase: 'lobby', cfg: defCfg(), players: [p], custom: [], used: [], g: null };
    await save(room);
    return { token: p.token, ...view(room, p) };
  }
  const code = String(b.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (!code) throw err('Nhập mã phòng.');
  if (A === 'state') {
    const room = await load(code); if (!room) throw err('Phòng không tồn tại hoặc đã hết hạn.', 404);
    const me = room.players.find(p => p.token === b.token); if (!me) throw err('Bạn không còn trong phòng này.', 403);
    if (b.v && b.v === room.v) return { same: true, v: room.v };
    return view(room, me);
  }
  const unlock = await lock(code);
  try {
    const room = await load(code); if (!room) throw err('Phòng không tồn tại hoặc đã hết hạn.', 404);
    if (A === 'join') {
      const again = b.token && room.players.find(p => p.token === b.token);
      if (again) return { token: again.token, ...view(room, again) };
      const name = cleanName(b.name);
      if (room.phase !== 'lobby') throw err('Ván đang chơi, chờ ván sau rồi vào nhé.');
      if (room.players.length >= 20) throw err('Phòng đã đủ 20 người.');
      if (room.players.some(p => norm(p.name) === norm(name))) throw err('Tên này đã có người dùng trong phòng.');
      const p = newPlayer(name); room.players.push(p); await save(room);
      return { token: p.token, ...view(room, p) };
    }
    const me = room.players.find(p => p.token === b.token); if (!me) throw err('Bạn không còn trong phòng này.', 403);
    const host = me.id === room.host, g = room.g;
    const needHost = () => { if (!host) throw err('Chỉ chủ phòng làm được việc này.'); };
    const needLobby = () => { if (room.phase !== 'lobby') throw err('Chỉ đổi được khi đang ở phòng chờ.'); };
    const needPlay = () => { if (room.phase !== 'play' || !g) throw err('Ván chưa bắt đầu.'); };
    switch (A) {
      case 'config': needHost(); needLobby(); applyCfg(room, b.cfg || {}); break;
      case 'addPair': {
        needHost(); needLobby();
        const t = [b.a, b.b, b.hint].map(x => String(x || '').trim().slice(0, 30));
        if (t.some(x => !x)) throw err('Điền đủ từ 1, từ 2 và gợi ý.');
        if (room.custom.length >= 60) throw err('Tối đa 60 cặp từ tự thêm.');
        room.custom.push(t); if (!room.cfg.cats.includes('Tự thêm')) room.cfg.cats.push('Tự thêm');
        break;
      }
      case 'rmPair': needHost(); needLobby(); room.custom.splice(+b.i, 1); clamp(room); break;
      case 'kick': {
        needHost(); needLobby();
        if (b.pid === room.host) throw err('Không thể mời chủ phòng ra.');
        room.players = room.players.filter(p => p.id !== b.pid); clamp(room); break;
      }
      case 'leave': {
        if (room.phase === 'play') throw err('Không rời phòng được khi ván đang chơi.');
        room.players = room.players.filter(p => p.id !== me.id);
        if (host && room.players.length) room.host = room.players[0].id;
        clamp(room); await save(room); return { left: true };
      }
      case 'start': needHost(); if (room.phase === 'play') throw err('Ván đang diễn ra.'); deal(room); break;
      case 'seen': if (g) me.seen = true; break;
      case 'elim': {
        needHost(); needPlay();
        if (g.pending) throw err('Đang chờ người bị loại đoán từ khóa.');
        g.vote = null;
        const p = room.players.find(x => x.id === b.pid && x.alive); if (!p) throw err('Người chơi này không còn trong ván.');
        g.hist.push(snap(room));
        if (canGuess(g, p)) g.pending = { pid: p.id }; else eliminate(room, p, 'none');
        break;
      }
      case 'guess': {
        needPlay();
        if (!g.pending || g.pending.pid !== me.id) throw err('Bạn không ở lượt đoán.');
        const t = norm(b.text);
        eliminate(room, me, !b.skip && t && t === norm(g.main) ? 'right' : 'wrong');
        break;
      }
      case 'undo': {
        needHost(); if (!g || !g.hist.length) throw err('Không có gì để hoàn tác.');
        const h = JSON.parse(g.hist.pop());
        room.players.forEach((p, i) => { p.alive = h.alive[i] !== false; });
        Object.assign(g, { log: h.log, round: h.round, pending: h.pending, win: h.win, vote: h.vote || null, lastVote: h.lastVote || null }); room.phase = h.phase;
        break;
      }
      case 'voteStart': {
        needHost(); needPlay();
        if (voteMode(g) === 'offline') throw err('Ván này vote ngoài đời.');
        if (g.pending) throw err('Đang chờ người bị loại đoán từ khóa.');
        if (g.vote) throw err('Đang vote rồi.');
        const lv = g.lastVote, re = b.revote && lv && lv.outcome === 'tie' && lv.round === g.round ? lv.tied.filter(id => room.players.some(p => p.id === id && p.alive)) : null;
        g.vote = { round: g.round, cands: re, ballots: {} }; g.lastVote = null;
        break;
      }
      case 'vote': {
        needPlay();
        const v = g.vote; if (!v) throw err('Chưa mở vote.');
        if (!me.alive) throw err('Bạn đã bị loại nên không vote được.');
        const t = String(b.target || '');
        if (t !== 'skip') {
          if (t === me.id) throw err('Không tự vote cho mình được.');
          if (!room.players.some(p => p.id === t && p.alive)) throw err('Người này không còn trong ván.');
          if (v.cands && !v.cands.includes(t)) throw err('Vòng vote lại chỉ chọn trong những người hòa phiếu.');
        }
        v.ballots[me.id] = t;
        if (room.players.filter(p => p.alive).every(p => v.ballots[p.id] !== undefined)) closeVote(room);
        break;
      }
      case 'voteClose': needHost(); needPlay(); if (!g.vote) throw err('Chưa mở vote.'); closeVote(room); break;
      case 'voteCancel': needHost(); needPlay(); g.vote = null; break;
      case 'voteSkip': {
        needHost(); needPlay();
        const lv = g.lastVote; if (!lv || lv.outcome !== 'tie' || lv.round !== g.round) throw err('Không có vòng hòa phiếu để bỏ qua.');
        g.hist.push(snap(room));
        g.log.push({ type: 'none', round: g.round, text: 'Hòa phiếu. Không ai bị loại.' }); lv.resolved = true; g.round++;
        break;
      }
      case 'stop': needHost(); needPlay(); g.hist.push(snap(room)); g.pending = null; room.phase = 'end'; break;
      case 'again': needHost(); deal(room); break;
      case 'lobby': needHost(); room.phase = 'lobby'; room.g = null; room.players.forEach(p => { p.alive = true; p.role = null; p.word = null; p.seen = false; }); clamp(room); break;
      default: throw err('Thao tác không hợp lệ.');
    }
    await save(room);
    return view(room, me);
  } finally { await unlock(); }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; res.end(JSON.stringify({ error: 'Chỉ nhận POST.' })); return; }
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  try {
    const out = await handle(b || {});
    res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(out));
  } catch (e) {
    res.statusCode = e.status || 500; res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: e.status ? e.message : 'Lỗi máy chủ: ' + e.message }));
  }
};
module.exports._handle = handle;
