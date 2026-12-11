const DURATIONS = {
  onsetMs: 90 * 60 * 1000,
  cycleMs: 4 * 60 * 60 * 1000,
  decayMs: 90 * 60 * 1000,
};

const STORAGE = {
  messages: 'medtrack.messages.v1',
  state: 'medtrack.state.v1',
};

const DEFAULT_MESSAGES = {
  c1_start: 'Ciclo 1 começou (pico de energia). Foque nas tarefas mais difíceis.',
  c1_end: 'Ciclo 1 terminou (queda). Hidrate-se e ajuste o ritmo.',
  c2_start: 'Ciclo 2 começou (pico moderado). Mantenha a cadência.',
  c2_end: 'Ciclo 2 terminou (queda). Faça uma pausa breve.',
  c3_start: 'Ciclo 3 começou (pico leve). Finalize pendências.',
  c3_end: 'Ciclo 3 terminou (queda). Prepare o encerramento das atividades.',
  effect_end: 'Decaimento concluído. Efeito finalizado.',
};

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

const el = {
  takeNowBtn: document.getElementById('takeNowBtn'),
  cancelBtn: document.getElementById('cancelBtn'),
  enableNotifications: document.getElementById('enableNotifications'),
  scheduleBody: document.getElementById('scheduleBody'),
  scheduleTable: document.getElementById('scheduleTable'),
  messagesForm: document.getElementById('messagesForm'),
  saveMessagesBtn: document.getElementById('saveMessagesBtn'),
  viz3d: document.getElementById('viz3d'),
  toast: document.getElementById('toast'),
  statusCycle: document.getElementById('statusCycle'),
  statusInto: document.getElementById('statusInto'),
  statusNext: document.getElementById('statusNext'),
  statusNextLabel: document.getElementById('statusNextLabel'),
  statusRec: document.getElementById('statusRec'),
  statusConcPct: document.getElementById('statusConcPct'),
  statusConcBar: document.getElementById('statusConcBar'),
  toggleDetailsBtn: document.getElementById('toggleDetailsBtn'),
  detailsCard: document.getElementById('detailsCard'),
  intakeAt: document.getElementById('intakeAt'),
  startAtBtn: document.getElementById('startAtBtn'),
  enableSound: document.getElementById('enableSound'),
  messagesCard: document.getElementById('messagesCard'),
  concModelLinear: document.getElementById('concModelLinear'),
  concModelHalf: document.getElementById('concModelHalf'),
  halfLifeMin: document.getElementById('halfLifeMin'),
  leftPanel: document.getElementById('leftPanel'),
  rightPanel: document.getElementById('rightPanel'),
  leftPanelContent: document.getElementById('leftPanelContent'),
  rightPanelContent: document.getElementById('rightPanelContent'),
  toggleLeftPanel: document.getElementById('toggleLeftPanel'),
  toggleRightPanel: document.getElementById('toggleRightPanel'),
};

let scheduleInterval = null;
let timeoutHandles = new Map(); // id -> timeoutId

let three = null;
let threeReady = false;

// Helpers for cycle window and UI lock
function cycleEndMsFromBase(baseMs){
  return baseMs + DURATIONS.onsetMs + 3 * DURATIONS.cycleMs + DURATIONS.decayMs;
}
function isCycleActive(state, nowMs){
  if (!state || !state.baseMs) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  return now < cycleEndMsFromBase(state.baseMs);
}
function setControlsLocked(locked){
  if (el.takeNowBtn) { el.takeNowBtn.disabled = !!locked; el.takeNowBtn.title = locked ? 'Já existe um ciclo em andamento. Aguarde terminar ou cancele.' : ''; }
  if (el.startAtBtn) { el.startAtBtn.disabled = !!locked; el.startAtBtn.title = locked ? 'Já existe um ciclo em andamento. Aguarde terminar ou cancele.' : ''; }
  if (el.intakeAt) el.intakeAt.disabled = !!locked;
}

function loadMessages() {
  try {
    const raw = localStorage.getItem(STORAGE.messages);
    if (!raw) return { ...DEFAULT_MESSAGES };
    const obj = JSON.parse(raw);
    return { ...DEFAULT_MESSAGES, ...obj };
  } catch (e) {
    console.error('Erro ao carregar mensagens', e);
    return { ...DEFAULT_MESSAGES };
  }
}

function saveMessages(msgs) {
  localStorage.setItem(STORAGE.messages, JSON.stringify(msgs));
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE.state);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    console.error('Erro ao carregar estado', e);
    return null;
  }
}

function saveState(state) {
  localStorage.setItem(STORAGE.state, JSON.stringify(state));
}

function clearState() {
  localStorage.removeItem(STORAGE.state);
}

function showToast(text) {
  if (!el.toast) return;
  el.toast.textContent = text;
  el.toast.classList.add('show');
  setTimeout(() => el.toast.classList.remove('show'), 2200);
}

function fmtDateTime(ms) {
  const d = new Date(ms);
  return d.toLocaleString([], { hour12: false });
}

function fmtCountdown(ms) {
  if (ms <= 0) return '—';
  const sec = Math.floor(ms / 1000);
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (days > 0) return `${days}d ${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${s}s`;
}

function requestNotifPermissionIfNeeded() {
  if (!('Notification' in window)) return Promise.resolve('denied');
  if (!el.enableNotifications.checked) return Promise.resolve(Notification.permission);
  if (Notification.permission === 'granted') return Promise.resolve('granted');
  if (Notification.permission === 'denied') return Promise.resolve('denied');
  return Notification.requestPermission();
}

function buildRawEvents(baseMs) {
  const start1 = baseMs + DURATIONS.onsetMs;
  const end1 = start1 + DURATIONS.cycleMs;
  const start2 = end1;
  const end2 = start2 + DURATIONS.cycleMs;
  const start3 = end2;
  const end3 = start3 + DURATIONS.cycleMs;
  const effectEnd = end3 + DURATIONS.decayMs;

  return [
    { key: 'c1_start', label: 'Início ciclo 1 (pico)', at: start1 },
    { key: 'c1_end', label: 'Fim ciclo 1 (queda)', at: end1 },
    { key: 'c2_start', label: 'Início ciclo 2 (pico)', at: start2 },
    { key: 'c2_end', label: 'Fim ciclo 2 (queda)', at: end2 },
    { key: 'c3_start', label: 'Início ciclo 3 (pico)', at: start3 },
    { key: 'c3_end', label: 'Fim ciclo 3 (queda)', at: end3 },
    { key: 'effect_end', label: 'Efeito finalizado (fim do decaimento)', at: effectEnd },
  ];
}

function groupEventsByTime(rawEvents) {
  const byTime = new Map();
  for (const ev of rawEvents) {
    if (!byTime.has(ev.at)) byTime.set(ev.at, []);
    byTime.get(ev.at).push(ev);
  }
  const groups = [];
  for (const [at, arr] of byTime) {
    const id = `evt-${at}`;
    const label = arr.map(a => a.label).join(' • ');
    const keys = arr.map(a => a.key);
    groups.push({ id, at, label, keys, notify: true });
  }
  groups.sort((a,b)=>a.at-b.at);
  return groups;
}

function renderMessagesForm(messages) {
  const fields = [
    ['c1_start', 'Mensagem: início do ciclo 1 (pico)'],
    ['c1_end', 'Mensagem: fim do ciclo 1 (queda)'],
    ['c2_start', 'Mensagem: início do ciclo 2 (pico)'],
    ['c2_end', 'Mensagem: fim do ciclo 2 (queda)'],
    ['c3_start', 'Mensagem: início do ciclo 3 (pico)'],
    ['c3_end', 'Mensagem: fim do ciclo 3 (queda)'],
    ['effect_end', 'Mensagem: término do efeito (fim do decaimento)'],
  ];
  el.messagesForm.innerHTML = '';
  for (const [key, label] of fields) {
    const lab = document.createElement('div');
    lab.className = 'event-label';
    lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = messages[key] ?? '';
    input.id = `msg-${key}`;
    input.dataset.key = key;
    el.messagesForm.appendChild(lab);
    el.messagesForm.appendChild(input);
  }
}

function collectMessagesFromForm() {
  const inputs = el.messagesForm.querySelectorAll('input[data-key]');
  const out = {};
  inputs.forEach(i => out[i.dataset.key] = i.value.trim());
  return out;
}

function notify(title, body) {
  if (!el.enableNotifications.checked) return;
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const icon = undefined;
    new Notification(title, { body, icon });
    if (el.enableSound && el.enableSound.checked) {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.1, ctx.currentTime + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.3);
        o.start(); o.stop(ctx.currentTime + 0.32);
        setTimeout(()=>ctx.close(), 400);
      } catch {}
    }
  } catch (e) {
    console.error('Falha ao notificar', e);
  }
}

function cancelAllTimeouts() {
  for (const handle of timeoutHandles.values()) clearTimeout(handle);
  timeoutHandles.clear();
}

function clearCountdownInterval() {
  if (scheduleInterval) clearInterval(scheduleInterval);
  scheduleInterval = null;
}

function buildAndRenderSchedule(baseMs, medicine, messages, enabledNotifications) {
  const raw = buildRawEvents(baseMs);
  const groups = groupEventsByTime(raw);
  const state = { baseMs, medicine, enabledNotifications, groups };
  saveState(state);
  renderSchedule(state, messages);
  scheduleNotifications(state, messages);
  update3D(state);
}

function renderSchedule(state, messages) {
  el.scheduleBody.innerHTML = '';
  const now = Date.now();
  for (const g of state.groups) {
    const tr = document.createElement('tr');
    const tdEvent = document.createElement('td');
    tdEvent.textContent = g.label;
    const tdWhen = document.createElement('td');
    tdWhen.textContent = fmtDateTime(g.at);
    const tdTz = document.createElement('td');
    tdTz.textContent = tz;
    const tdLeft = document.createElement('td');
    tdLeft.dataset.id = g.id;
    tdLeft.textContent = fmtCountdown(g.at - now);
    const tdNotify = document.createElement('td');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = g.notify;
    cb.addEventListener('change', () => {
      g.notify = cb.checked;
      const st = loadState();
      if (st) { const gg = st.groups.find(x=>x.id===g.id); if (gg) { gg.notify = g.notify; saveState(st);} }
    });
    tdNotify.appendChild(cb);

    tr.appendChild(tdEvent);
    tr.appendChild(tdWhen);
    tr.appendChild(tdTz);
    tr.appendChild(tdLeft);
    tr.appendChild(tdNotify);
    el.scheduleBody.appendChild(tr);
  }

  clearCountdownInterval();
  scheduleInterval = setInterval(() => {
    const now = Date.now();
    state.groups.forEach(g => {
      const cell = el.scheduleBody.querySelector(`td[data-id="${g.id}"]`);
      if (cell) cell.textContent = fmtCountdown(g.at - now);
    });
    updateNowPanel(state, messages);
  }, 1000);
  updateNowPanel(state, messages);
}

function scheduleNotifications(state, messages) {
  cancelAllTimeouts();
  requestNotifPermissionIfNeeded().then(() => {
    const now = Date.now();
    for (const g of state.groups) {
      const delay = g.at - now;
      if (delay <= 0) continue;
      const id = g.id;
      const handle = setTimeout(() => {
        const title = 'Remédio: novo evento';
        const bodies = g.keys.map(k => messages[k]).filter(Boolean);
        const body = bodies.length ? bodies.join(' \u2022 ') : g.label;
        if (g.notify) notify(title, body);
        showToast(body);
        timeoutHandles.delete(id);
      }, delay);
      timeoutHandles.set(id, handle);
    }
  });
}

function handleTakeNow() {
  const medicine = 'Remédio';
  const enabledNotifications = el.enableNotifications.checked;
  const messages = loadMessages();
  // Prevent starting if there is an active cycle
  const existing = loadState();
  if (existing && isCycleActive(existing)) {
    showToast('Já há um ciclo em andamento. Cancele antes de iniciar outro.');
    setControlsLocked(true);
    return;
  }
  const baseMs = Date.now();
  buildAndRenderSchedule(baseMs, medicine, messages, enabledNotifications);
  showToast('Agendamentos criados.');
}

function handleCancel() {
  cancelAllTimeouts();
  clearCountdownInterval();
  el.scheduleBody.innerHTML = '';
  clearState();
  showToast('Agendamentos cancelados.');
  // Unlock controls after cancelling
  setControlsLocked(false);
}

function init() {
  const msgs = loadMessages();
  renderMessagesForm(msgs);
  el.saveMessagesBtn.addEventListener('click', () => {
    const m = collectMessagesFromForm();
    saveMessages(m);
    showToast('Mensagens salvas.');
  });

  el.takeNowBtn.addEventListener('click', handleTakeNow);
  el.cancelBtn.addEventListener('click', handleCancel);
  if (el.toggleDetailsBtn) {
    el.toggleDetailsBtn.addEventListener('click', () => {
      const hidden = el.detailsCard.hasAttribute('hidden');
      if (hidden) {
        el.detailsCard.removeAttribute('hidden');
        el.toggleDetailsBtn.textContent = 'Ocultar detalhes';
        if (el.messagesCard) el.messagesCard.removeAttribute('hidden');
      } else {
        el.detailsCard.setAttribute('hidden', '');
        el.toggleDetailsBtn.textContent = 'Ver detalhes';
        if (el.messagesCard) el.messagesCard.setAttribute('hidden', '');
      }
    });
  }
  if (el.toggleLeftPanel) {
    el.toggleLeftPanel.addEventListener('click', () => {
      if (!el.leftPanel) return;
      el.leftPanel.classList.add('left');
      el.leftPanel.classList.toggle('show');
      document.body.classList.toggle('with-left-panel', el.leftPanel.classList.contains('show'));
      // Force resize so renderer adapts to new width
      setTimeout(()=>{ window.dispatchEvent(new Event('resize')); }, 10);
    });
  }
  // Remove right panel functionality
  if (el.startAtBtn) {
    el.startAtBtn.addEventListener('click', () => {
      const existing = loadState();
      if (existing && isCycleActive(existing)) {
        showToast('Já há um ciclo em andamento. Cancele antes de iniciar outro.');
        setControlsLocked(true);
        return;
      }
      const dt = el.intakeAt && el.intakeAt.value ? new Date(el.intakeAt.value) : null;
      if (!dt || Number.isNaN(dt.getTime())) { showToast('Informe um horário válido.'); return; }
      const baseMs = dt.getTime();
      const messages = loadMessages();
      const enabledNotifications = el.enableNotifications.checked;
      buildAndRenderSchedule(baseMs, 'Remédio', messages, enabledNotifications);
      showToast('Agendamentos criados a partir do horário informado.');
    });
  }

  el.enableNotifications.addEventListener('change', () => {
    if (el.enableNotifications.checked) {
      requestNotifPermissionIfNeeded().then((p) => {
        if (p !== 'granted') {
          showToast('Permissão negada. Notificações desativadas.');
          el.enableNotifications.checked = false;
        } else {
          showToast('Notificações ativas.');
        }
        const st = loadState();
        if (st) { st.enabledNotifications = el.enableNotifications.checked; saveState(st); }
      });
    } else {
      const st = loadState();
      if (st) { st.enabledNotifications = false; saveState(st); }
      showToast('Notificações desativadas.');
    }
  });

  // Initialize 3D visualization immediately
  ensureThree();

  // Move full blocks to side panels and leave only canvas in center
  if (el.leftPanel) {
    // Populate left with the real "Agora" hero
    const nowPanel = document.getElementById('nowPanel');
    if (nowPanel) {
      nowPanel.style.display = 'block';
      el.leftPanelContent.appendChild(nowPanel);
      el.leftPanel.classList.add('show','left');
      document.body.classList.add('with-left-panel');
    }
    // Populate right with the real controls/messages/details
    const controls = document.getElementById('controlsCard');
    const messages = document.getElementById('messagesCard');
    const details = document.getElementById('detailsCard');
    if (controls) { controls.style.display = 'block'; el.leftPanelContent.appendChild(controls); }
    if (messages) { el.leftPanelContent.appendChild(messages); }
    if (details) { el.leftPanelContent.appendChild(details); }
    setTimeout(()=>{ window.dispatchEvent(new Event('resize')); }, 10);
  }

  const st = loadState();
  if (st) {
    el.enableNotifications.checked = !!st.enabledNotifications;
    renderSchedule(st, msgs);
    scheduleNotifications(st, msgs);
    update3D(st);
    // Lock controls if cycle still active
    setControlsLocked(isCycleActive(st));
  }
}

init();

// 3D Visualization (Three.js minimal donut timeline)
function ensureThree() {
  if (three) return three;
  // Lazy import using dynamic script tag for portability
  // If already loaded (from cache), reuse
  if (!window.THREE) {
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/three@0.158.0/build/three.min.js';
    script.async = true;
    document.head.appendChild(script);
    script.onload = () => {
      three = setupThree();
      threeReady = !!three;
      if (!threeReady) showToast('Falha ao iniciar a visualização 3D.');
      const st = loadState();
      if (st) update3D(st);
    };
    script.onerror = () => {
      showToast('Não foi possível carregar a visualização 3D.');
    };
    return null;
  }
  three = setupThree();
  threeReady = !!three;
  return three;
}

function setupThree() {
  const THREE = window.THREE;
  const container = el.viz3d;
  if (!container) return null;
  const overlay = document.getElementById('hudOverlay');
  const mount = document.getElementById('threeMount') || container;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(container.clientWidth, container.clientHeight);
  // mount three canvas below overlay/buttons
  mount.innerHTML = '';
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 200);
  camera.position.set(0, 0, 6);

  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.position.set(2, 3, 4);
  scene.add(light);
  scene.add(new THREE.AmbientLight(0xffffff, 0.4));

  const spinGroup = new THREE.Group();
  scene.add(spinGroup);
  const hudGroup = new THREE.Group();
  spinGroup.add(hudGroup);
  const helixGroup = new THREE.Group();
  hudGroup.add(helixGroup);

  // Build ring segments: onset (1.5h), c1 (4h), c2 (4h), c3 (4h), decay (1.5h)
  const totalMs = DURATIONS.onsetMs + 3 * DURATIONS.cycleMs + DURATIONS.decayMs; // 15h
  const parts = [
    { key: 'onset', dur: DURATIONS.onsetMs, color: 0x8b5cf6 },
    { key: 'c1', dur: DURATIONS.cycleMs, color: 0xa78bfa },
    { key: 'c2', dur: DURATIONS.cycleMs, color: 0xc084fc },
    { key: 'c3', dur: DURATIONS.cycleMs, color: 0xe879f9 },
    { key: 'decay', dur: DURATIONS.decayMs, color: 0xf0abfc },
  ];
  // Helix curve timeline (creative replacement)
  class HelixCurve extends THREE.Curve {
    constructor(radius = 1.9, height = 6.0, turns = 3.2) { super(); this.radius = radius; this.height = height; this.turns = turns; }
    getPoint(t, target = new THREE.Vector3()) {
      const angle = t * Math.PI * 2 * this.turns;
      const r = this.radius * (0.9 + 0.1 * Math.sin(t * Math.PI * 2));
      const x = Math.cos(angle) * r;
      const y = (t - 0.5) * this.height;
      const z = Math.sin(angle) * r;
      return target.set(x, y, z);
    }
  }
  const baseCurve = new HelixCurve(1.9, 6.2, 3.4);
  const tubeRadius = 0.08;
  function createTubeSegment(t0, t1, color) {
    const subCurve = new THREE.Curve();
    subCurve.getPoint = function(u, target = new THREE.Vector3()) { return baseCurve.getPoint(t0 + (t1 - t0) * u, target); };
    const geom = new THREE.TubeGeometry(subCurve, 96, tubeRadius, 10, false);
    const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.35, emissive: new THREE.Color(color), emissiveIntensity: 0.15 });
    const mesh = new THREE.Mesh(geom, mat);
    const glowMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending });
    const glow = new THREE.Mesh(new THREE.TubeGeometry(subCurve, 96, tubeRadius * 1.18, 10, false), glowMat);
    helixGroup.add(mesh);
    helixGroup.add(glow);
    return { mesh, glow, mat, glowMat };
  }
  const segments = [];
  let acc = 0;
  for (const p of parts) {
    const t0 = acc / totalMs;
    const t1 = (acc + p.dur) / totalMs;
    const { mesh, glow } = createTubeSegment(t0, t1, p.color);
    segments.push({ key: p.key, t0, t1, mesh, glow });
    acc += p.dur;
  }

  // Continuous tail showing the traveled path along the helix (prebuilt geometry + drawRange)
  const tail = { mesh: null, glow: null, mat: null, glowMat: null, tubularSegs: 180, radialSegs: 8 };
  {
    const tailCurve = new THREE.Curve();
    tailCurve.getPoint = function(u, target = new THREE.Vector3()) { return baseCurve.getPoint(u, target); };
    const geom = new THREE.TubeGeometry(tailCurve, tail.tubularSegs, tubeRadius * 0.55, tail.radialSegs, false);
    const glowGeom = new THREE.TubeGeometry(tailCurve, tail.tubularSegs, tubeRadius * 0.85, tail.radialSegs, false);
    tail.mat = new THREE.MeshStandardMaterial({ color: 0xc084fc, metalness: 0.1, roughness: 0.45, emissive: new THREE.Color(0xc084fc), emissiveIntensity: 0.25, transparent: true, opacity: 0.7 });
    tail.mesh = new THREE.Mesh(geom, tail.mat);
    tail.glowMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending });
    tail.glow = new THREE.Mesh(glowGeom, tail.glowMat);
    // Initially hidden via drawRange=0
    geom.setDrawRange(0, 0);
    glowGeom.setDrawRange(0, 0);
    helixGroup.add(tail.mesh);
    helixGroup.add(tail.glow);
  }
  function updateTail(progress01) {
    const p = Math.max(0, Math.min(1, progress01));
    const segs = Math.max(0, Math.floor(tail.tubularSegs * p));
    const idxPerSeg = tail.radialSegs * 6;
    // Draw from start to current progress exactly; keep geometry visible to avoid layout jank
    const countMain = tail.mesh.geometry.index ? Math.min(segs * idxPerSeg, tail.mesh.geometry.index.count) : 0;
    const countGlow = tail.glow.geometry.index ? Math.min(segs * idxPerSeg, tail.glow.geometry.index.count) : 0;
    if (tail.mesh.geometry.index) tail.mesh.geometry.setDrawRange(0, countMain);
    if (tail.glow.geometry.index) tail.glow.geometry.setDrawRange(0, countGlow);
    tail.mesh.visible = countMain > 0; tail.glow.visible = countGlow > 0;
  }

  // Decorative center glow column
  const coreGeom = new THREE.CylinderGeometry(0.02, 0.02, 6.6, 12);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.45 });
  const core = new THREE.Mesh(coreGeom, coreMat);
  core.position.set(0, 0, 0);
  hudGroup.add(core);

  // Marker
  const markerGeom = new THREE.SphereGeometry(0.1, 24, 24);
  const markerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xc084fc, emissiveIntensity: 0.8 });
  const marker = new THREE.Mesh(markerGeom, markerMat);
  helixGroup.add(marker);

  // ---- Label sprites (phase and countdown) ----
  function createTextSprite(text, options = {}) {
    const font = options.font || '700 20px Outfit, system-ui, -apple-system, Segoe UI, Roboto';
    const color = options.color || '#e5e7eb';
    const padding = options.padding || 10;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 192;
    const ctx = canvas.getContext('2d');
    function draw(t) {
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const lines = String(t).split('\n');
      let y = padding;
      for (const ln of lines) { ctx.fillText(ln, padding, y); y += 28; }
    }
    draw(text || '');
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true; tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(2.2, 0.9, 1); // world units
    spr.userData._canvas = canvas; spr.userData._ctx = ctx; spr.userData._draw = draw; spr.userData._texture = tex;
    return spr;
  }
  function setSpriteText(sprite, text) {
    if (!sprite) return;
    sprite.userData._draw(text);
    sprite.userData._texture.needsUpdate = true;
  }

  // Specialized pill label sprite with highlighted background
  function createPillSprite(text, options = {}){
    const textColor = options.textColor || '#2e1065';
    const bgA = options.bgA || 'rgba(240,171,252,0.85)';
    const bgB = options.bgB || 'rgba(192,132,252,0.85)';
    const stroke = options.stroke || 'rgba(250,232,255,0.9)';
    const font = options.font || '700 28px Outfit, system-ui, -apple-system, Segoe UI, Roboto';
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 192;
    const ctx = canvas.getContext('2d');
    function roundRect(x,y,w,h,r){
      ctx.beginPath();
      ctx.moveTo(x+r,y);
      ctx.arcTo(x+w,y,x+w,y+h,r);
      ctx.arcTo(x+w,y+h,x,y+h,r);
      ctx.arcTo(x,y+h,x,y,r);
      ctx.arcTo(x,y,x+w,y,r);
      ctx.closePath();
    }
    function draw(str){
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const pad = 18; let x = pad, y = pad; let w = canvas.width - pad*2; let h = 64;
      const g = ctx.createLinearGradient(x,y,x,y+h);
      g.addColorStop(0, bgA); g.addColorStop(1, bgB);
      ctx.fillStyle = g; ctx.strokeStyle = stroke; ctx.lineWidth = 2;
      roundRect(x,y,w,h,22); ctx.fill(); ctx.stroke();
      ctx.fillStyle = textColor; ctx.font = font; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText(String(str || ''), x + w/2, y + h/2 + 2);
    }
    draw(text || '');
    const tex = new THREE.CanvasTexture(canvas); tex.needsUpdate = true; tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(1.8, 0.6, 1);
    spr.userData._draw = draw; spr.userData._texture = tex;
    return spr;
  }

  const phaseSprite = createTextSprite('—');
  const nextSprite = createTextSprite('—', { color: '#a5b4fc' });
  helixGroup.add(phaseSprite);
  helixGroup.add(nextSprite);

  // Hover tooltip sprite
  const hoverSprite = createTextSprite('', { color: '#f5d0fe' });
  hoverSprite.visible = false;
  helixGroup.add(hoverSprite);

  // "Você está aqui" label for zoomed-out views
  const youHereSprite = createPillSprite('você está aqui', { textColor: '#2e1065', bgA: 'rgba(240,171,252,0.92)', bgB: 'rgba(192,132,252,0.92)', stroke: 'rgba(250,232,255,0.95)', font: '700 28px Outfit, system-ui, -apple-system, Segoe UI, Roboto' });
  youHereSprite.visible = false;
  youHereSprite.material.opacity = 0;
  youHereSprite.scale.set(1.6, 0.6, 1);
  helixGroup.add(youHereSprite);
  let youHereAlpha = 0;

  // ---- Info Card (3D sprite with rounded background) ----
  const colorByKey = { onset: 0x8b5cf6, c1: 0xa78bfa, c2: 0xc084fc, c3: 0xe879f9, decay: 0xf0abfc };
  const infoDict = {
    onset: { title: 'Início (onset)', duration: '1h30', desc: 'Organize prioridades; energia chegando.' },
    c1: { title: 'Ciclo 1', duration: '4h', desc: 'Pico: foque nas tarefas difíceis.' },
    c2: { title: 'Ciclo 2', duration: '4h', desc: 'Pico moderado: mantenha cadência.' },
    c3: { title: 'Ciclo 3', duration: '4h', desc: 'Pico leve: finalize o essencial.' },
    decay: { title: 'Decaimento', duration: '1h30', desc: 'Desacelere e cuide-se.' },
  };
  function segmentInfo(key){
    const base = infoDict[key] || { title: key, duration: '', desc: '' };
    return { ...base, color: colorByKey[key] || 0xa78bfa };
  }
  function createInfoCardSprite(){
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 320;
    const ctx = canvas.getContext('2d');
    function roundRect(x,y,w,h,r){
      ctx.beginPath();
      ctx.moveTo(x+r,y);
      ctx.arcTo(x+w,y,x+w,y+h,r);
      ctx.arcTo(x+w,y+h,x,y+h,r);
      ctx.arcTo(x,y+h,x,y,r);
      ctx.arcTo(x,y,x+w,y,r);
      ctx.closePath();
    }
    function drawCard({ title, duration, desc, color }){
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const pad = 24;
      const w = canvas.width - pad*2;
      const h = canvas.height - pad*2;
      const x = pad, y = pad, r = 26;
      // Background gradient
      const g = ctx.createLinearGradient(x, y, x, y+h);
      g.addColorStop(0, 'rgba(167,139,250,0.18)');
      g.addColorStop(1, 'rgba(124,58,237,0.10)');
      ctx.fillStyle = g;
      ctx.strokeStyle = `rgba(${(color>>16)&255}, ${(color>>8)&255}, ${color&255}, 0.65)`;
      ctx.lineWidth = 2.0;
      ctx.save(); roundRect(x,y,w,h,r); ctx.fill(); ctx.stroke(); ctx.restore();
      // Title
      ctx.fillStyle = '#f3e8ff';
      ctx.font = '700 40px Outfit, system-ui, -apple-system, Segoe UI, Roboto';
      ctx.textBaseline = 'top';
      ctx.fillText(title, x+22, y+18);
      // Duration pill
      const pill = `Duração ${duration}`;
      ctx.font = '600 22px Outfit, system-ui, -apple-system, Segoe UI, Roboto';
      const pw = ctx.measureText(pill).width + 22;
      const ph = 32; const px = x+22; const py = y+76;
      ctx.fillStyle = 'rgba(192,132,252,0.18)';
      ctx.strokeStyle = 'rgba(240,171,252,0.6)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); roundRect(px, py, pw, ph, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e9d5ff';
      ctx.fillText(pill, px+11, py+5);
      // Description
      ctx.font = '500 26px Outfit, system-ui, -apple-system, Segoe UI, Roboto';
      ctx.fillStyle = '#d6bcfa';
      wrapText(desc, x+22, y+132, w-44, 32);
      // Corner highlight
      ctx.strokeStyle = 'rgba(216,180,254,0.35)';
      ctx.beginPath();
      ctx.moveTo(x+w-90, y+14); ctx.lineTo(x+w-14, y+14); ctx.lineTo(x+w-14, y+90);
      ctx.stroke();
    }
    function wrapText(text, x, y, maxWidth, lineHeight){
      const words = String(text).split(' ');
      let line = '';
      for (let n = 0; n < words.length; n++){
        const test = line + words[n] + ' ';
        const w = ctx.measureText(test).width;
        if (w > maxWidth && n > 0){ ctx.fillText(line, x, y); line = words[n] + ' '; y += lineHeight; }
        else { line = test; }
      }
      ctx.fillText(line, x, y);
    }
    const tex = new THREE.CanvasTexture(canvas); tex.needsUpdate = true; tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0 });
    const spr = new THREE.Sprite(mat);
    spr.scale.set(2.6, 1.3, 1);
    spr.userData._draw = (data)=>{ drawCard(data); tex.needsUpdate = true; };
    return spr;
  }
  function setInfoCardContent(spr, data){ if (!spr) return; spr.userData._draw(data); }
  const infoCard = createInfoCardSprite();
  infoCard.visible = false;
  hudGroup.add(infoCard);
  let cardTarget = 0; let cardOpacity = 0;

  let progressProvider = () => 0; // function returning [0,1]
  function setProgressProvider(fn) { progressProvider = typeof fn === 'function' ? fn : () => 0; }

  // Helpers to align marker, tail and labels exactly along the curve
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  function getCurveFrameAt(t, outPos, outTangent, outNormal) {
    baseCurve.getPoint(t, outPos);
    const dt = 1e-4;
    baseCurve.getPoint(Math.min(1, t + dt), tmpA);
    outTangent.subVectors(tmpA, outPos).normalize();
    // Build a stable normal from tangent using world up as reference
    const up = new THREE.Vector3(0,1,0);
    if (Math.abs(outTangent.dot(up)) > 0.98) up.set(1,0,0);
    outNormal.copy(up).cross(outTangent).normalize();
  }
  const curPos = new THREE.Vector3();
  const curTan = new THREE.Vector3();
  const curNor = new THREE.Vector3();
  function setProgress(progress01) {
    const p = Math.max(0, Math.min(1, progress01));
    getCurveFrameAt(p, curPos, curTan, curNor);
    marker.position.copy(curPos);
    // Align marker orientation so its Y axis points along normal, Z along tangent
    const binormal = new THREE.Vector3().crossVectors(curTan, curNor).normalize();
    const m = new THREE.Matrix4();
    m.makeBasis(binormal, curNor, curTan);
    marker.setRotationFromMatrix(m);
    // Place labels consistently to the outside of the helix
    const outward = new THREE.Vector3(curPos.x, 0, curPos.z).normalize().multiplyScalar(0.6);
    phaseSprite.position.copy(curPos).add(outward).add(new THREE.Vector3(0, 0.35, 0));
    nextSprite.position.copy(curPos).add(outward).add(new THREE.Vector3(0, -0.15, 0));
    // Position the "you are here" label closer to the marker
    const outwardLabel = new THREE.Vector3(curPos.x, 0, curPos.z).normalize().multiplyScalar(0.45);
    youHereSprite.position.copy(curPos).add(outwardLabel).add(new THREE.Vector3(0, 0.38, 0));
  }

  function onResize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', onResize);

  // Interactivity: parallax + raycast hover
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2(0, 0);
  let targetRotX = 0, targetRotY = 0;
  let needsRaycast = false; let lastRaycast = 0; const RAYCAST_INTERVAL = 80;
  renderer.domElement.addEventListener('mousemove', (e) => {
    const rect = renderer.domElement.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    mouse.x = x * 2 - 1;
    mouse.y = -(y * 2 - 1);
    targetRotX = (0.5 - y) * 0.25;
    targetRotY = (x - 0.5) * 0.25;
    needsRaycast = true;
  });
  renderer.domElement.addEventListener('mouseleave', () => {
    targetRotX = 0; targetRotY = 0; hoverSprite.visible = false; hovered = null;
    cardTarget = 0; // hide card when leaving canvas
  });

  const pickables = [];
  let hovered = null;
  // Will fill pickables after segments created
  segments.forEach(s => { pickables.push(s.mesh); });

  // Marker trail
  const trail = [];
  const trailCount = 20;
  for (let i = 0; i < trailCount; i++) {
    const sg = new THREE.SphereGeometry(0.03, 10, 10);
    const sm = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: Math.max(0.12, i / trailCount * 0.5) });
    const sp = new THREE.Mesh(sg, sm);
    sp.visible = false;
    trail.push(sp);
    hudGroup.add(sp);
  }
  let trailPtr = 0;

  // OrbitControls (from CDN)
  let controls = null;
  function ensureControls() {
    if (controls) return;
    const hasOrbit = THREE && THREE.OrbitControls;
    if (hasOrbit) {
      // OrbitControls available immediately
      createControls();
      return;
    }
    // Create immediate fallback so interactions work even if CDN fails/slow
    createControls();
    // Try to lazy-load OrbitControls and upgrade when available
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/three@0.158.0/examples/js/controls/OrbitControls.js';
    s.onload = () => {
      try {
        if (controls && controls.type === 'fallback' && THREE && THREE.OrbitControls) {
          // Dispose fallback listeners and upgrade to OrbitControls
          if (typeof controls.dispose === 'function') controls.dispose();
          controls = null;
          createControls();
        }
      } catch {}
    };
    document.head.appendChild(s);
  }
  function createControls(){
    if (controls) return;
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.cursor = 'grab';
    if (THREE && THREE.OrbitControls) {
      controls = new THREE.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true; controls.dampingFactor = 0.08;
      controls.enablePan = true; controls.keyPanSpeed = 50.0;
      controls.minDistance = 2.2; controls.maxDistance = 12; // tighter zoom-out
      controls.target.set(0,0,0);
      controls.update();
      window.__controls = controls; // debug hook
    } else {
      // Fallback minimal orbit/zoom implementation
      const spherical = new THREE.Spherical();
      const target = new THREE.Vector3(0,0,0);
      const MAX_DIST = 12; const MIN_DIST = 2.2;
      let isDragging = false; let lastX=0, lastY=0; let shift = false;
      function syncCamera(){
        const offset = new THREE.Vector3();
        offset.setFromSpherical(spherical);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
      }
      // init spherical from current camera
      const offset0 = camera.position.clone().sub(target);
      spherical.setFromVector3(offset0);
      spherical.radius = Math.min(Math.max(spherical.radius, MIN_DIST), MAX_DIST);
      syncCamera();
      function onDown(e){ isDragging = true; lastX=e.clientX; lastY=e.clientY; renderer.domElement.style.cursor='grabbing'; if(e.shiftKey) shift=true; }
      function onUp(){ isDragging=false; renderer.domElement.style.cursor='grab'; shift=false; }
      function onMove(e){
        if (!isDragging) return;
        const dx = e.clientX - lastX; const dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
        if (!shift) {
          const rotSpeed = 0.005;
          spherical.theta -= dx * rotSpeed;
          spherical.phi -= dy * rotSpeed;
          const eps = 0.001;
          spherical.phi = Math.max(eps, Math.min(Math.PI - eps, spherical.phi));
        } else {
          // simple pan in view plane
          const panSpeed = 0.002 * spherical.radius;
          const panX = -dx * panSpeed; const panY = dy * panSpeed;
          const pan = new THREE.Vector3();
          camera.getWorldDirection(pan).cross(camera.up).setLength(panX);
          target.add(pan); camera.position.add(pan);
          const upMove = camera.up.clone().setLength(panY);
          target.add(upMove); camera.position.add(upMove);
        }
        syncCamera();
      }
      function onWheel(e){
        const delta = Math.sign(e.deltaY);
        spherical.radius *= (1 + delta * 0.12);
        spherical.radius = Math.min(Math.max(spherical.radius, MIN_DIST), MAX_DIST);
        syncCamera();
      }
      renderer.domElement.addEventListener('mousedown', onDown);
      window.addEventListener('mouseup', onUp);
      window.addEventListener('mousemove', onMove);
      renderer.domElement.addEventListener('wheel', onWheel, { passive:false });
      window.__controls = { type:'fallback', dispose: ()=>{
        renderer.domElement.removeEventListener('mousedown', onDown);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('mousemove', onMove);
        renderer.domElement.removeEventListener('wheel', onWheel);
      }};
    }
  }
  ensureControls();

  let textProvider = null;
  function setTextProvider(fn) { textProvider = typeof fn === 'function' ? fn : null; }
  let lastPhaseText = '', lastNextText = '';

  // Cinematic idle orbit control
  let userActiveUntil = 0;
  function markUserActive() { userActiveUntil = performance.now() + 5000; }
  renderer.domElement.addEventListener('pointerdown', markUserActive);
  renderer.domElement.addEventListener('wheel', markUserActive, { passive:true });
  renderer.domElement.addEventListener('touchstart', markUserActive, { passive:true });

  function animate() {
    requestAnimationFrame(animate);
    // Pull current progress, clamp and update marker
    try {
      const p = Math.max(0, Math.min(1, progressProvider()));
      setProgress(p);
      updateTail(p);
      const elapsed = p * totalMs;
      // Determine active segment and pulse its glow
      const t = performance.now() * 0.001;
      for (const s of segments) {
        const inside = p >= s.t0 && p < s.t1;
        s.glow.material.opacity = inside ? 0.4 + 0.3 * Math.abs(Math.sin(t * 2.0)) : 0.05;
        const sscale = inside ? 1.01 + 0.01 * Math.sin(t * 2.0) : 1.0;
        s.mesh.scale.set(sscale, sscale, sscale);
      }
      // Heartbeat pulsation across the helix
      {
        const base = 0.25 + 0.25 * (Math.sin(t * 1.2) * 0.5 + 0.5);
        const period = 1.8;
        const r = t % period;
        const pulse = Math.exp(-Math.pow((r - 0.12) / 0.06, 2)) + 0.6 * Math.exp(-Math.pow((r - 0.34) / 0.07, 2));
        const intensity = base + pulse; // ~0..2 range peaks
        for (const s of segments) {
          if (s.mat) s.mat.emissiveIntensity = 0.15 + 0.35 * intensity;
          if (s.glowMat) s.glowMat.opacity = 0.08 + 0.25 * intensity;
          const gscale = 1.0 + 0.03 * intensity;
          s.glow.scale.set(gscale, gscale, gscale);
        }
        if (tail.mat) tail.mat.emissiveIntensity = 0.25 + 0.45 * intensity;
        if (tail.glowMat) tail.glowMat.opacity = 0.12 + 0.3 * intensity;
      }
      // Overlay shimmer synced with progress
      if (overlay) overlay.style.opacity = String(0.45 + 0.25 * Math.sin(t * 1.6));
      // Update text labels if provider is set
      if (textProvider) {
        const info = textProvider();
        if (info && (info.phaseText !== lastPhaseText || info.nextText !== lastNextText)) {
          lastPhaseText = info.phaseText || '';
          lastNextText = info.nextText || '';
          setSpriteText(phaseSprite, lastPhaseText);
          setSpriteText(nextSprite, lastNextText);
        }
      }
      // Trail update
      const tp = trail[trailPtr % trailCount];
      if (tp) {
        tp.visible = true;
        tp.position.copy(marker.position);
        tp.material.opacity = 0.5;
      }
      for (let i = 0; i < trailCount; i++) {
        const idx = (trailPtr - i + trailCount) % trailCount;
        const sp = trail[idx];
        if (sp && sp.visible) sp.material.opacity = Math.max(0, sp.material.opacity - 0.02);
      }
      trailPtr++;
    } catch {}
    // Parallax
    helixGroup.rotation.x += (targetRotX - helixGroup.rotation.x) * 0.06;
    helixGroup.rotation.y += (targetRotY - helixGroup.rotation.y) * 0.06;
    // Cinematic idle orbit (object spin for fallback, OrbitControls autoRotate when available)
    const nowMs = performance.now();
    const idle = nowMs > userActiveUntil;
    const t2 = nowMs * 0.001;
    if (controls && controls.constructor && controls.constructor.name === 'OrbitControls') {
      // Cinematic follow: always orbit slowly while targeting the moving marker
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.2;
      if (controls.target && marker) {
        controls.target.lerp(marker.position, 0.08);
      }
      // Subtle vertical bob
      const bob = Math.sin(t2 * 0.25) * 0.12;
      if (controls.target) controls.target.y += (bob - controls.target.y) * 0.06;
      controls.update();
    } else {
      // Fallback: rotate the helix itself and bob it
      if (idle) helixGroup.rotation.y += 0.002;
      helixGroup.position.y = Math.sin(t2 * 0.25) * 0.18;
    }

    // Persistent slow spin around its own axis for cinematic feel
    spinGroup.rotation.y += 0.0015;

    // Raycast hover (throttled and only on movement)
    const nowRc = performance.now();
    if (needsRaycast && nowRc - lastRaycast > RAYCAST_INTERVAL) {
      lastRaycast = nowRc; needsRaycast = false;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(pickables, true);
      if (hits && hits.length > 0) {
        const top = hits[0];
        const seg = segments.find(s => s.mesh === top.object);
        if (seg) {
          hovered = seg;
          hoverSprite.visible = true;
          hoverSprite.position.copy(top.point.clone().setY(top.point.y + 0.3).setZ(top.point.z + 0.2));
          setSpriteText(hoverSprite, seg.key.toUpperCase());
          // Info card content + placement
          const info = segmentInfo(seg.key);
          setInfoCardContent(infoCard, info);
          const outward = new THREE.Vector3(top.point.x, 0, top.point.z).normalize().multiplyScalar(1.2);
          infoCard.position.copy(top.point.clone().add(outward).add(new THREE.Vector3(0, 0.6, 0)));
          infoCard.visible = true;
          cardTarget = 1;
        }
      } else {
        hovered = null;
        hoverSprite.visible = false;
        cardTarget = 0;
      }
    }
    // Animate info card fade/scale
    cardOpacity += (cardTarget - cardOpacity) * 0.12;
    infoCard.material.opacity = cardOpacity;
    const baseScale = 2.6; const s = baseScale * (0.9 + 0.1 * cardOpacity);
    infoCard.scale.set(s, s * 0.5, 1);

    // "Você está aqui" label fade based on camera distance
    const camDist = camera.position.distanceTo(marker.position);
    const showLabel = camDist > 6.0; // only when zoomed out
    const targetAlpha = showLabel ? 1 : 0;
    youHereAlpha += (targetAlpha - youHereAlpha) * 0.12;
    youHereSprite.material.opacity = 0.9 * youHereAlpha;
    youHereSprite.visible = youHereAlpha > 0.02;
    renderer.render(scene, camera);
  }
  animate();

  // Starfield background
  const starGeo = new THREE.BufferGeometry();
  const starCount = 800;
  const pos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const r = 2 + Math.random() * 3; // even closer to the helix
    const ang = Math.random() * Math.PI * 2;
    const z = (Math.random() - 0.5) * 2.5;
    pos[i*3] = Math.cos(ang) * r;
    pos[i*3+1] = Math.sin(ang) * r;
    pos[i*3+2] = z;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xd8b4fe, size: 0.02, transparent: true, opacity: 0.8 }));
  scene.add(stars);

  // Legends near helix segments
  const legendGroup = new THREE.Group();
  function placeLegend(text, t0, t1, color) {
    const mid = (t0 + t1) / 2;
    const pos = baseCurve.getPoint(mid);
    const outward = new THREE.Vector3(pos.x, 0, pos.z).normalize().multiplyScalar(0.5);
    const sprite = createTextSprite(text, { color: '#f3e8ff' });
    sprite.scale.set(1.4, 0.6, 1);
    sprite.position.copy(pos.clone().add(outward).add(new THREE.Vector3(0, 0.2, 0))).setZ(pos.z + 0.1);
    // Decorative short arc (small torus section) around the point
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.008, 6, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6 })
    );
    ring.position.copy(pos);
    legendGroup.add(ring);
    legendGroup.add(sprite);
  }
  placeLegend('Início (1h30)', 0, segments.find(s=>s.key==='onset').t1, 0x1d4ed8);
  placeLegend('Ciclo 1 (4h)', segments.find(s=>s.key==='onset').t1, segments.find(s=>s.key==='c1').t1, 0x16a34a);
  placeLegend('Ciclo 2 (4h)', segments.find(s=>s.key==='c1').t1, segments.find(s=>s.key==='c2').t1, 0x06b6d4);
  placeLegend('Ciclo 3 (4h)', segments.find(s=>s.key==='c2').t1, segments.find(s=>s.key==='c3').t1, 0xa855f7);
  placeLegend('Decaimento (1h30)', segments.find(s=>s.key==='c3').t1, segments.find(s=>s.key==='decay').t1, 0xd97706);
  hudGroup.add(legendGroup);

  return { THREE, renderer, scene, camera, marker, setProgress, setProgressProvider, setTextProvider, totalMs };
}

function ringSegmentGeometry(innerR, outerR, startA, endA, segments) {
  const THREE = window.THREE;
  const shape = new THREE.Shape();
  const arc = new THREE.Path();
  // Outer arc
  arc.absarc(0, 0, outerR, startA, endA, false);
  // Inner arc (reverse)
  const inner = new THREE.Path();
  inner.absarc(0, 0, innerR, endA, startA, true);
  shape.add(arc);
  shape.holes.push(inner);
  const geom = new THREE.ShapeGeometry(shape, segments);
  return geom;
}

function update3D(state) {
  const inst = ensureThree();
  if (!inst) return; // will update on load
  const { setProgressProvider, setTextProvider, totalMs } = inst;
  setProgressProvider(() => {
    const now = Date.now();
    const elapsed = Math.max(0, now - state.baseMs);
    return Math.min(1, elapsed / totalMs);
  });
  // Provide text for labels (phase + countdown)
  setTextProvider(() => {
    const now = Date.now();
    const s1 = state.baseMs + DURATIONS.onsetMs;
    const e1 = s1 + DURATIONS.cycleMs;
    const s2 = e1;
    const e2 = s2 + DURATIONS.cycleMs;
    const s3 = e2;
    const e3 = s3 + DURATIONS.cycleMs;
    const end = e3 + DURATIONS.decayMs;
    let phase = 'Início';
    let nextAt = s1;
    if (now < s1) { phase = 'Início (onset)'; nextAt = s1; }
    else if (now < e1) { phase = 'Ciclo 1'; nextAt = e1; }
    else if (now < e2) { phase = 'Ciclo 2'; nextAt = e2; }
    else if (now < e3) { phase = 'Ciclo 3'; nextAt = e3; }
    else if (now < end) { phase = 'Decaimento'; nextAt = end; }
    else { phase = 'Finalizado'; nextAt = end; }
    return { phaseText: phase, nextText: `Próximo: ${fmtCountdown(nextAt - now)}` };
  });
}

function updateNowPanel(state, messages) {
  if (!state || !el.statusCycle) return;
  const now = Date.now();
  const total = DURATIONS.onsetMs + 3 * DURATIONS.cycleMs + DURATIONS.decayMs;
  const elapsed = Math.max(0, now - state.baseMs);
  const remaining = Math.max(0, total - elapsed);

  let phase = 'Início (onset)';
  let intoMs = elapsed;
  let nextAt = state.baseMs + DURATIONS.onsetMs;
  let rec = 'Prepare o ambiente, hidratação e alimentação leve.';
  let cycleNum = 0;

  const s1 = state.baseMs + DURATIONS.onsetMs;
  const e1 = s1 + DURATIONS.cycleMs;
  const s2 = e1;
  const e2 = s2 + DURATIONS.cycleMs;
  const s3 = e2;
  const e3 = s3 + DURATIONS.cycleMs;
  const end = e3 + DURATIONS.decayMs;

  document.body.classList.remove('stage-onset','stage-c1','stage-c2','stage-c3','stage-decay');
  if (now < s1) {
    phase = 'Início (onset)';
    intoMs = now - state.baseMs;
    nextAt = s1;
    rec = 'Organize prioridades; energia chegando.';
    document.body.classList.add('stage-onset');
  } else if (now < e1) {
    phase = 'Ciclo 1';
    cycleNum = 1;
    intoMs = now - s1;
    nextAt = e1;
    // Dentro do ciclo: definir pico (primeira metade) e queda (segunda)
    const half = DURATIONS.cycleMs / 2;
    const intoCycle = now - s1;
    const isPeak = intoCycle < half;
    rec = isPeak ? 'Pico: foque nas tarefas mais difíceis.' : 'Queda: mantenha ritmo e pausas breves.';
    document.body.classList.add('stage-c1');
  } else if (now < e2) {
    phase = 'Ciclo 2';
    cycleNum = 2;
    intoMs = now - s2;
    nextAt = e2;
    const half = DURATIONS.cycleMs / 2;
    const intoCycle = now - s2;
    const isPeak = intoCycle < half;
    rec = isPeak ? 'Pico moderado: mantenha cadência.' : 'Queda: planeje micro-pausas.';
    document.body.classList.add('stage-c2');
  } else if (now < e3) {
    phase = 'Ciclo 3';
    cycleNum = 3;
    intoMs = now - s3;
    nextAt = e3;
    const half = DURATIONS.cycleMs / 2;
    const intoCycle = now - s3;
    const isPeak = intoCycle < half;
    rec = isPeak ? 'Pico leve: finalize o essencial.' : 'Queda: desacelere gradualmente.';
    document.body.classList.add('stage-c3');
  } else if (now < end) {
    phase = 'Decaimento';
    intoMs = now - e3;
    nextAt = end;
    rec = 'Desacelere, foque em cuidados e descanso.';
    document.body.classList.add('stage-decay');
  } else {
    phase = 'Efeito finalizado';
    intoMs = total;
    nextAt = end;
    rec = 'O ciclo terminou.';
  }

  const intoText = fmtCountdown(intoMs);
  const nextText = fmtCountdown(nextAt - now);
  const phaseText = cycleNum ? `Você está no ${phase}` : `Você está no ${phase}`;
  el.statusCycle.textContent = phaseText;
  el.statusInto.textContent = intoText;
  el.statusNext.textContent = nextText;
  el.statusNextLabel.textContent = (phase === 'Decaimento' || phase === 'Efeito finalizado') ? 'até o fim' : 'até o próximo marco';
  el.statusRec.textContent = rec;

  // Concentração: linear vs exponencial (meia-vida)
  let concPct = 0;
  const useHalfLife = el.concModelHalf && el.concModelHalf.checked;
  const tHalf = Math.max(1, Number(el.halfLifeMin ? el.halfLifeMin.value : 45)) * 60 * 1000;
  if (now < s1) {
    if (useHalfLife) {
      const x = (now - state.baseMs) / DURATIONS.onsetMs;
      concPct = Math.max(0, Math.min(100, 100 / (1 + Math.exp(-8*(x-0.5)))));
    } else {
      concPct = Math.max(0, Math.min(100, ((now - state.baseMs) / DURATIONS.onsetMs) * 100));
    }
  } else if (now < e3) {
    concPct = 100;
  } else if (now < end) {
    if (useHalfLife) {
      const t = now - e3;
      const k = Math.log(2) / tHalf;
      const frac = Math.exp(-k * t);
      concPct = Math.max(0, Math.min(100, frac * 100));
    } else {
      concPct = Math.max(0, Math.min(100, ((end - now) / DURATIONS.decayMs) * 100));
    }
  } else {
    concPct = 0;
  }
  if (el.statusConcPct) el.statusConcPct.textContent = `${Math.round(concPct)}%`;
  if (el.statusConcBar) el.statusConcBar.style.width = `${concPct}%`;
}


