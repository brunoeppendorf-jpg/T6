const CATEGORIES = [
  {id:'buecher', label:'Schulbücher', emoji:'📚'},
  {id:'schreib', label:'Schreibwaren', emoji:'✏️'},
  {id:'taschen', label:'Taschen & Mäppchen', emoji:'🎒'},
  {id:'rechner', label:'Taschenrechner', emoji:'🧮'},
  {id:'sport', label:'Sportzeug', emoji:'⚽'},
  {id:'sonstiges', label:'Sonstiges', emoji:'📦'},
];
const EMOJI_CHOICES = ['📚','✏️','🎒','🧮','⚽','📐','🖍️','📓','🎨','👟','📦','🧪'];
// Nur Probe Inserate 08.09.2026 BE
const SEED_LISTINGS = [
  {id:'seed1', title:'Matheheft-Set, 5 Stück', category:'schreib', price:3, condition:'Wie neu', grade:'5.–7. Klasse', emoji:'📓', desc:'Original verpackt, kariert, DIN A4. Farbe zufällig.', contact:'Lena, 6a', createdAt:1},
  {id:'seed2', title:'Casio Taschenrechner', category:'rechner', price:12, condition:'Gut erhalten', grade:'ab 8. Klasse', emoji:'🧮', desc:'Funktioniert einwandfrei, leichte Kratzer am Gehäuse. Anleitung liegt bei.', contact:'Marco, 10c', createdAt:2},
  {id:'seed3', title:'Schulrucksack', category:'taschen', price:15, condition:'Deutliche Gebrauchsspuren', grade:'5.–9. Klasse', emoji:'🎒', desc:'Ein Reißverschluss etwas schwergängig, sonst stabil. Viel Stauraum.', contact:'Amira, 7b', createdAt:3},
  {id:'seed4', title:'Englischbuch', category:'buecher', price:1000, condition:'Gut erhalten', grade:'7. Klasse', emoji:'📚', desc:'Zu verschenken, ein paar Bleistiftnotizen sind drin, lassen sich radieren.', contact:'Finn, 8a', createdAt:4},
];

let listings = [];
let currentUser = null;
let schoolTicket = null;
let authToken = null;
const USERNAME_PATTERN = /^[a-z0-9._-]{3,30}$/i;
let activeCategory = 'all';
let selectedEmoji = EMOJI_CHOICES[0];
let selectedSchool = null;
let sessionExpiresAt = null;
let sessionTimer;
let formImages = [];
const MAX_IMAGES = 4;

const grid = document.getElementById('listingGrid');
const emptyState = document.getElementById('emptyState');
const chipsEl = document.getElementById('categoryChips');
const toastEl = document.getElementById('toast');

let toastTimer;
function showToast(msg, onClick, duration = 2200){
  toastEl.textContent = msg;
  toastEl.classList.toggle('clickable', Boolean(onClick));
  toastEl.onclick = onClick ? ()=>{ toastEl.classList.remove('show'); onClick(); } : null;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> toastEl.classList.remove('show'), duration);
}

function formatPrice(price){
  const value = Number(price);
  return value > 0 ? value.toFixed(2).replace('.',',') + ' €' : 'Zu verschenken';
}

function thumbHtml(l){
  return l.images && l.images.length
    ? `<img src="${escapeHtml(l.images[0])}" alt="" loading="lazy">`
    : escapeHtml(l.emoji);
}

function categoryLabel(id){ const c = CATEGORIES.find(c=>c.id===id); return c ? c.label : id; }

// Maskiert alle Zeichen, die in HTML-Text oder in Attributwerten (auch in
// Anfuehrungszeichen) Bedeutung haben.
const HTML_ESCAPES = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;', '`':'&#96;' };
function escapeHtml(str){
  return String(str ?? '').replace(/[&<>"'`]/g, ch => HTML_ESCAPES[ch]);
}

/* ---------- AUTH ---------- */
document.getElementById('tabLogin').onclick = ()=> switchAuthTab('login');
document.getElementById('tabRegister').onclick = ()=> switchAuthTab('register');

function switchAuthTab(which){
  document.getElementById('tabLogin').classList.toggle('active', which==='login');
  document.getElementById('tabRegister').classList.toggle('active', which==='register');
  document.getElementById('loginForm').classList.toggle('active', which==='login');
  document.getElementById('registerForm').classList.toggle('active', which==='register');
}

async function withRetry(fn, attempts=2){
  let lastErr;
  for(let i=0;i<attempts;i++){
    try{ return await fn(); }
    catch(e){ lastErr = e; await new Promise(r=>setTimeout(r, 300)); }
  }
  throw lastErr;
}

async function loadAppData(){
  try{
    const res = await withRetry(()=> fetch('/api/listings', { headers:{ 'Authorization': 'Bearer ' + authToken } }).then(r=>{
      if(!r.ok) throw new Error('bad status ' + r.status);
      return r.json();
    }));
    const seeds = currentUser.school === 'sportschule-halle' ? SEED_LISTINGS.slice() : [];
    listings = (Array.isArray(res.listings) && res.listings.length) ? res.listings : seeds;
  }catch(e){
    listings = [];
    showToast('Server nicht erreichbar – läuft nur in dieser Sitzung.');
  }
}

let saveWarningShown = false;
async function createListing(payload){
  const r = await fetch('/api/listings', {
    method:'POST',
    headers:{
      'Content-Type':'application/json',
      'Authorization': 'Bearer ' + authToken
    },
    body: JSON.stringify(payload)
  });
  const data = await r.json();
  if(!r.ok) throw new Error(data.error || ('bad status ' + r.status));
  return data.listing;
}

async function deleteListing(id){
  if(!confirm('Dieses Inserat wirklich löschen?')) return false;
  try{
    const r = await fetch('/api/listings/' + encodeURIComponent(id), {
      method:'DELETE',
      headers:{ 'Authorization': 'Bearer ' + authToken }
    });
    const data = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(data.error || ('bad status ' + r.status));
    listings = listings.filter(l=>l.id !== id);
    renderGrid();
    renderProfile();
    showToast('Inserat gelöscht.');
    return true;
  }catch(e){
    showToast(e.message || 'Löschen hat nicht geklappt.');
    return false;
  }
}

const LAST_USERNAME_KEY = 'schoolsupply_last_username';
function prefillLastUsername(){
  // Uebernimmt den unter dem alten Namen „Heftweise“ gespeicherten Nutzernamen.
  const legacy = localStorage.getItem('heftweise_last_username');
  if(legacy !== null){
    if(localStorage.getItem(LAST_USERNAME_KEY) === null) localStorage.setItem(LAST_USERNAME_KEY, legacy);
    localStorage.removeItem('heftweise_last_username');
  }
  const last = localStorage.getItem(LAST_USERNAME_KEY);
  if(last){ document.getElementById('lUsername').value = last; }
}

async function loadSchools(){
  const select = document.getElementById('schoolSelect');
  const previous = select.value;
  try{
    const response = await fetch('/api/schools');
    const data = await response.json();
    if(!response.ok) throw new Error();
    select.replaceChildren(new Option('Bitte auswählen', ''));
    data.schools.forEach(school => select.add(new Option(school.name, school.id)));
    if(data.schools.some(school => school.id === previous)) select.value = previous;
    else if(data.schools.length === 1) select.value = data.schools[0].id;
    if(!data.schools.length){
      document.getElementById('schoolError').textContent = 'Es ist noch keine Schule eingerichtet.';
    }
  }catch(e){
    document.getElementById('schoolError').textContent = 'Schulen konnten nicht geladen werden. Bitte Seite neu laden.';
  }
}

function showAccess(section, schoolError = ''){
  document.getElementById('schoolGate').hidden = section !== 'schoolGate';
  document.getElementById('adminLogin').hidden = section !== 'adminLogin';
  document.getElementById('accountAccess').hidden = section !== 'accountAccess';
  document.getElementById('schoolError').textContent = schoolError;
  if(section !== 'accountAccess'){
    schoolTicket = null;
    selectedSchool = null;
    document.getElementById('authSchoolBadge').textContent = 'SCHOOLSUPPLY';
  }
  if(section === 'schoolGate') loadSchools();
}

document.getElementById('showAdminLogin').onclick = ()=> showAccess('adminLogin');
document.getElementById('backFromAdmin').onclick = ()=> {
  document.getElementById('adminLoginForm').reset();
  document.getElementById('adminLoginError').textContent = '';
  showAccess('schoolGate');
};
document.getElementById('backFromAccount').onclick = ()=> showAccess('schoolGate');

async function authRequest(route, payload){
  const response = await fetch('/api/' + route, {
    method:'POST',
    headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if(!response.ok){
    if(data.code === 'SCHOOL_ACCESS_REQUIRED') showAccess('schoolGate', data.error);
    throw new Error(data.error || 'Anmeldung fehlgeschlagen.');
  }
  return data;
}

document.getElementById('schoolForm').onsubmit = async event =>{
  event.preventDefault();
  const password = document.getElementById('schoolPassword');
  const status = document.getElementById('schoolError');
  event.submitter.disabled = true;
  status.textContent = '';
  try{
    const { ticket, school } = await authRequest('school/access', {
      school: document.getElementById('schoolSelect').value,
      password: password.value
    });
    password.value = '';
    switchAuthTab('login');
    showAccess('accountAccess');
    schoolTicket = ticket;
    selectedSchool = school;
    document.getElementById('accessSchoolName').textContent = school.name;
    document.getElementById('authSchoolBadge').textContent = school.name.toUpperCase();
  }catch(error){
    status.textContent = error.message;
  }finally{
    event.submitter.disabled = false;
  }
};

document.getElementById('adminLoginForm').onsubmit = async event =>{
  event.preventDefault();
  const password = document.getElementById('adminPassword');
  const status = document.getElementById('adminLoginError');
  event.submitter.disabled = true;
  status.textContent = '';
  try{
    const data = await authRequest('login', {
      username: document.getElementById('adminUsername').value.trim(),
      password: password.value,
      admin: true
    });
    password.value = '';
    currentUser = data.user;
    authToken = data.token;
    sessionExpiresAt = data.expiresAt;
    enterApp();
  }catch(error){
    status.textContent = error.message;
  }finally{
    event.submitter.disabled = false;
  }
};

document.getElementById('doLogin').onclick = async ()=>{
  const username = document.getElementById('lUsername').value.trim();
  const password = document.getElementById('lPassword').value;
  const errEl = document.getElementById('loginError');
  errEl.textContent = '';
  errEl.classList.remove('ok');
  if(!username || !password){
    errEl.textContent = 'Bitte Nutzername und Passwort angeben.';
    return;
  }
  try{
    const data = await authRequest('login', {username, password, schoolTicket});
    currentUser = data.user;
    authToken = data.token;
    sessionExpiresAt = data.expiresAt;
    localStorage.setItem(LAST_USERNAME_KEY, username);
    document.getElementById('lPassword').value = '';
    enterApp();
  }catch(e){
    errEl.textContent = e.message;
  }
};

document.getElementById('doRegister').onclick = async ()=>{
  const name = document.getElementById('rName').value.trim();
  const klasse = document.getElementById('rKlasse').value.trim();
  const username = document.getElementById('rUsername').value.trim();
  const password = document.getElementById('rPassword').value;
  const errEl = document.getElementById('registerError');
  errEl.textContent = '';

  if(!name || !klasse || !username || !password){
    errEl.textContent = 'Bitte alle Felder ausfüllen.';
    return;
  }
  if(!USERNAME_PATTERN.test(username)){
    errEl.textContent = 'Der Nutzername darf nur a–z, Ziffern, Punkt, Bindestrich und Unterstrich enthalten (3–30 Zeichen).';
    return;
  }
  if(password.length < 6){
    errEl.textContent = 'Passwort muss mindestens 6 Zeichen haben.';
    return;
  }
  if(!document.getElementById('rPrivacy').checked){
    errEl.textContent = 'Bitte bestätige, dass du die Datenschutzerklärung gelesen hast.';
    return;
  }
  try{
    const data = await authRequest('register', {username, password, name, klasse, schoolTicket,
      privacyAccepted: document.getElementById('rPrivacy').checked});
    localStorage.setItem(LAST_USERNAME_KEY, username);
    ['rName','rKlasse','rUsername','rPassword'].forEach(id => { document.getElementById(id).value = ''; });
    document.getElementById('rPrivacy').checked = false;
    document.getElementById('lUsername').value = username;
    switchAuthTab('login');
    const loginMsg = document.getElementById('loginError');
    loginMsg.textContent = data.message;
    loginMsg.classList.add('ok');
  }catch(e){
    errEl.textContent = e.message;
  }
};

document.getElementById('logoutBtn').onclick = async ()=>{
  try{
    await fetch('/api/logout', {
      method:'POST',
      headers:{ 'Authorization': 'Bearer ' + authToken }
    });
  }catch(e){ /* Local sign-out still works when the server is unreachable. */ }
  leaveApp();
};

function leaveApp(reason){
  currentUser = null;
  authToken = null;
  sessionExpiresAt = null;
  clearTimeout(sessionTimer);
  clearInterval(messagePoll);
  allMessages.clear();
  document.querySelectorAll('.overlay.show').forEach(overlay => overlay.classList.remove('show'));
  document.querySelectorAll('#adminOverlay form').forEach(form => form.reset());
  document.querySelectorAll('#adminOverlay [role="status"]').forEach(el => { el.textContent = ''; });
  document.getElementById('adminSchools').replaceChildren();
  document.getElementById('adminUsers').replaceChildren();
  adminData = null;
  messagesBody.replaceChildren();
  knownMessageIds = null;
  activeThread = null;
  updateUnreadBadge();
  document.getElementById('appScreen').style.display = 'none';
  document.getElementById('authScreen').style.display = 'flex';
  showAccess('schoolGate', reason);
  document.getElementById('lPassword').value = '';
}

async function enterApp(){
  // Nach 7 Tagen laeuft die Anmeldung ab; dann zurueck zur Anmeldung.
  clearTimeout(sessionTimer);
  if(sessionExpiresAt) sessionTimer = setTimeout(()=> leaveApp('Deine Sitzung ist nach 7 Tagen abgelaufen. Bitte melde dich erneut an.'),
    Math.max(0, sessionExpiresAt - Date.now()));
  document.getElementById('authScreen').style.display = 'none';
  document.getElementById('appScreen').style.display = 'block';
  document.getElementById('whoAmI').innerHTML = `Angemeldet als ${escapeHtml(currentUser.name)} <span class="klasse">(${escapeHtml(currentUser.klasse)})</span>`;
  const schoolLabel = currentUser.admin ? 'ADMIN · ALLE SCHULEN' : (currentUser.schoolName || '').toUpperCase();
  document.getElementById('appSchoolBadge').textContent = schoolLabel;
  document.getElementById('heroKicker').textContent = schoolLabel + ' · SCHULBÖRSE';
  document.getElementById('openAdmin').hidden = !currentUser.admin;
  document.getElementById('openNewListing').hidden = currentUser.admin;
  renderChips();
  const token = authToken;
  await loadAppData();
  if(authToken !== token) return;
  renderGrid();
  clearInterval(messagePoll);
  fetchMessages();
  messagePoll = setInterval(fetchMessages, 2000);
}

/* ---------- LISTINGS ---------- */
function renderChips(){
  chipsEl.innerHTML = '';
  const allChip = document.createElement('div');
  allChip.className = 'chip' + (activeCategory==='all' ? ' active' : '');
  allChip.textContent = 'Alle';
  allChip.onclick = ()=>{ activeCategory='all'; renderChips(); renderGrid(); };
  chipsEl.appendChild(allChip);

  CATEGORIES.forEach(cat=>{
    const chip = document.createElement('div');
    chip.className = 'chip' + (activeCategory===cat.id ? ' active' : '');
    chip.textContent = cat.emoji + ' ' + cat.label;
    chip.onclick = ()=>{ activeCategory=cat.id; renderChips(); renderGrid(); };
    chipsEl.appendChild(chip);
  });
}

function renderGrid(){
  const query = document.getElementById('searchInput').value.trim().toLowerCase();
  let filtered = listings.filter(l=>{
    const matchesCat = activeCategory==='all' || l.category===activeCategory;
    const matchesQuery = !query || l.title.toLowerCase().includes(query) || l.desc.toLowerCase().includes(query);
    return matchesCat && matchesQuery;
  });
  filtered.sort((a,b)=> b.createdAt - a.createdAt);

  grid.innerHTML = '';
  if(filtered.length === 0){ emptyState.style.display = 'block'; return; }
  emptyState.style.display = 'none';

  filtered.forEach(l=>{
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="pin"></div>
      <div class="thumb">${thumbHtml(l)}</div>
      <div class="title">${escapeHtml(l.title)}</div>
      <div class="meta">${escapeHtml(categoryLabel(l.category))} · ${escapeHtml(l.grade || '')}${currentUser.admin && l.schoolName ? ' · ' + escapeHtml(l.schoolName) : ''}</div>
      <div class="price">${formatPrice(l.price)}</div>
    `;
    card.onclick = ()=> openDetail(l);
    grid.appendChild(card);
  });
}

function openDetail(l){
  const modal = document.getElementById('detailModal');
  const isSeed = String(l.id).startsWith('seed');
  const isOwnListing = l.mine === true;
  // Admins gehoeren zu keiner Schule und schreiben keine Nachrichten.
  const canMessage = !isSeed && !isOwnListing && !currentUser.admin;
  const images = l.images || [];
  modal.innerHTML = `
    <button class="close" id="closeDetail" aria-label="Schließen">✕</button>
    <div class="detail-thumb" id="detailMainImage">${thumbHtml(l)}</div>
    ${images.length > 1 ? `<div class="detail-gallery">${images.map((src,i)=>
      `<button type="button" data-index="${i}" class="${i===0?'active':''}" aria-label="Bild ${i+1} anzeigen"><img src="${escapeHtml(src)}" alt=""></button>`).join('')}</div>` : ''}
    <h2>${escapeHtml(l.title)}</h2>
    <div class="detail-price">${formatPrice(l.price)}</div>
    <div class="detail-meta">${escapeHtml(categoryLabel(l.category))} · ${escapeHtml(l.condition)} · ${escapeHtml(l.grade || '')}</div>
    <div class="detail-desc">${escapeHtml(l.desc)}</div>
    <label>Kontakt</label>
    <div class="strong">${escapeHtml(l.contact)}</div>
    ${isOwnListing ? '<div class="tagline mt-14">Das ist dein eigenes Inserat.</div>' : ''}
    ${currentUser.admin && !isSeed ? `<div class="actions"><button class="btn small secondary" id="adminDeleteListing">Inserat als Admin löschen</button></div>` : ''}
    ${canMessage ? `
      <label for="msgText" class="mt-14">Nachricht an ${escapeHtml(l.contact)}</label>
      <textarea id="msgText" placeholder="Hallo, ist das noch verfügbar?"></textarea>
      <div class="actions">
        <button class="btn small" id="sendMsgBtn">Nachricht senden</button>
      </div>
      <button type="button" class="link-report" id="reportListingBtn">Inserat melden</button>
    ` : ''}
  `;
  document.getElementById('closeDetail').onclick = ()=> document.getElementById('detailOverlay').classList.remove('show');
  const reportListing = document.getElementById('reportListingBtn');
  if(reportListing) reportListing.onclick = ()=> openReport({ listingId: l.id }, `Inserat „${l.title}“`);
  modal.querySelectorAll('.detail-gallery button').forEach(button => {
    button.onclick = ()=>{
      modal.querySelectorAll('.detail-gallery button').forEach(b => b.classList.toggle('active', b === button));
      document.getElementById('detailMainImage').innerHTML = `<img src="${escapeHtml(images[button.dataset.index])}" alt="">`;
    };
  });
  const adminDelete = document.getElementById('adminDeleteListing');
  if(adminDelete) adminDelete.onclick = async ()=>{
    if(await deleteListing(l.id)) document.getElementById('detailOverlay').classList.remove('show');
  };
  if(canMessage){
    document.getElementById('sendMsgBtn').onclick = async ()=>{
      const text = document.getElementById('msgText').value.trim();
      if(!text){ showToast('Bitte eine Nachricht schreiben.'); return; }
      try{
        await sendMessage(l.id, undefined, text);
        document.getElementById('detailOverlay').classList.remove('show');
        showToast('Nachricht gesendet 📨');
      }catch(e){
        showToast(e.message || 'Senden hat nicht geklappt.');
      }
    };
  }
  document.getElementById('detailOverlay').classList.add('show');
}

/* ---------- PROFIL ---------- */
function renderProfile(){
  document.getElementById('profileWho').textContent = `${currentUser.name}, ${currentUser.klasse} (${currentUser.username})` +
    (currentUser.schoolName ? ' · ' + currentUser.schoolName : '');
  const mine = listings.filter(l=> l.mine === true);
  const listEl = document.getElementById('myListingsList');
  listEl.innerHTML = '';
  if(mine.length === 0){
    listEl.innerHTML = '<div class="tagline">Du hast noch keine Inserate veröffentlicht.</div>';
    return;
  }
  mine.sort((a,b)=> b.createdAt - a.createdAt).forEach(l=>{
    const row = document.createElement('div');
    row.className = 'profile-btn';
    row.innerHTML = `
      <div>
        <div class="name">${escapeHtml(l.emoji)} ${escapeHtml(l.title)}</div>
        <div class="klasse">${escapeHtml(categoryLabel(l.category))} · ${formatPrice(l.price)}${l.images && l.images.length ? ' · 📷 ' + l.images.length : ''}</div>
      </div>
      <button class="btn small secondary">Entfernen</button>
    `;
    row.querySelector('button').onclick = (e)=>{ e.stopPropagation(); deleteListing(l.id); };
    listEl.appendChild(row);
  });
}

document.getElementById('deleteAccountForm').onsubmit = async event =>{
  event.preventDefault();
  const form = event.target;
  const status = form.querySelector('[role="status"]');
  status.textContent = '';
  if(!confirm('Konto wirklich endgültig löschen? Das kann nicht rückgängig gemacht werden.')) return;
  event.submitter.disabled = true;
  try{
    const r = await fetch('/api/account', {
      method:'DELETE',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + authToken },
      body: JSON.stringify({ password: document.getElementById('deleteAccountPassword').value })
    });
    const data = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(data.error || 'Löschen hat nicht geklappt.');
    form.reset();
    localStorage.removeItem(LAST_USERNAME_KEY);
    document.getElementById('lUsername').value = '';
    leaveApp('Dein Konto wurde gelöscht.');
  }catch(e){
    status.textContent = e.message;
  }finally{
    event.submitter.disabled = false;
  }
};

document.getElementById('openProfile').onclick = ()=>{
  document.getElementById('deleteAccountSection').hidden = currentUser.admin;
  document.getElementById('deleteAccountForm').reset();
  document.getElementById('deleteAccountForm').querySelector('[role="status"]').textContent = '';
  renderProfile();
  document.getElementById('profileOverlay').classList.add('show');
};
document.getElementById('closeProfile').onclick = ()=> document.getElementById('profileOverlay').classList.remove('show');
document.getElementById('profileOverlay').addEventListener('click', (e)=>{ if(e.target.id === 'profileOverlay') e.target.classList.remove('show'); });

/* ---------- MELDEN ---------- */
const reportOverlay = document.getElementById('reportOverlay');
let reportTarget = null;

function openReport(target, label){
  reportTarget = target;
  document.getElementById('reportForm').reset();
  document.getElementById('reportError').textContent = '';
  document.getElementById('reportWhat').textContent = 'Du meldest: ' + label;
  reportOverlay.classList.add('show');
}

function closeReport(){ reportOverlay.classList.remove('show'); reportTarget = null; }
document.getElementById('closeReport').onclick = closeReport;
document.getElementById('cancelReport').onclick = closeReport;
reportOverlay.addEventListener('click', e => { if(e.target === reportOverlay) closeReport(); });

document.getElementById('reportForm').onsubmit = async event =>{
  event.preventDefault();
  const status = document.getElementById('reportError');
  const token = authToken;
  event.submitter.disabled = true;
  status.textContent = '';
  try{
    const r = await fetch('/api/reports', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + token },
      body: JSON.stringify({
        ...reportTarget,
        reason: document.getElementById('reportReason').value,
        details: document.getElementById('reportDetails').value.trim(),
      })
    });
    const data = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(data.error || 'Melden hat nicht geklappt.');
    closeReport();
    showToast('Danke! Ein Admin schaut sich die Meldung an.');
  }catch(e){
    status.textContent = e.message;
  }finally{
    event.submitter.disabled = false;
  }
};

/* ---------- VERWALTUNG (ADMIN) ---------- */
let adminData = null;
const adminOverlay = document.getElementById('adminOverlay');

async function adminRequest(method, path, payload){
  const token = authToken;
  // Inserate werden ueber die normale Inserat-Route geloescht.
  const url = method === 'DELETE_LISTING' ? '/api/listings/' + encodeURIComponent(path) : '/api/admin/' + path;
  if(method === 'DELETE_LISTING') method = 'DELETE';
  const response = await fetch(url, {
    method,
    headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + token },
    body: payload ? JSON.stringify(payload) : undefined
  });
  const data = await response.json().catch(()=>({}));
  if(authToken !== token) throw new Error('Abgemeldet.');
  if(response.status === 401){
    leaveApp('Du wurdest abgemeldet (Sitzung abgelaufen oder beendet). Bitte melde dich erneut an.');
    throw new Error('Abgemeldet.');
  }
  if(!response.ok) throw new Error(data.error || 'Das hat nicht geklappt.');
  return data;
}

async function loadAdmin(){
  try{
    adminData = await adminRequest('GET', 'overview');
    renderAdminReports();
    renderAdminAdmins();
    renderAdminSchools();
    loadLegal();
    renderAdminPending();
    renderAdminUsers();
  }catch(e){
    document.getElementById('adminSchools').textContent = e.message;
  }
}

function adminAction(button, method, path, success, confirmText){
  button.onclick = async ()=>{
    if(confirmText && !confirm(confirmText)) return;
    button.disabled = true;
    try{
      await adminRequest(method, path);
      showToast(success);
      await loadAdmin();
    }catch(e){
      showToast(e.message);
      button.disabled = false;
    }
  };
}

function renderAdminReports(){
  const container = document.getElementById('adminReports');
  container.replaceChildren();
  if(!adminData.reports.length){
    container.innerHTML = '<div class="tagline">Keine offenen Meldungen.</div>';
    return;
  }
  adminData.reports.forEach(report => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    const who = report.reported;
    const what = report.kind === 'listing' ? 'Inserat' : 'Person in einer Unterhaltung';
    row.innerHTML = `
      <div class="report-body">
        <div class="name">${escapeHtml(report.reason)} <span class="pill warn">${escapeHtml(what)}</span></div>
        <div class="klasse">Inserat „${escapeHtml(report.listingTitle || '')}“${report.listingId ? '' : ' (gelöscht)'}
          · gemeldet: ${who ? escapeHtml(who.name + ', ' + who.klasse + ' (' + who.username + ')') : 'gelöschtes Konto'}
          ${who && who.status === 'blocked' ? '<span class="pill danger">gesperrt</span>' : ''}</div>
        <div class="klasse">von ${escapeHtml(report.reporterName)} · ${new Date(report.createdAt).toLocaleString('de-DE')}</div>
        ${report.details ? `<div class="report-excerpt">${escapeHtml(report.details)}</div>` : ''}
        ${report.excerpt.map(m => `<div class="report-excerpt">„${escapeHtml(m.text)}“</div>`).join('')}
      </div>
      <div class="actions">
        ${report.listingId ? '<button class="btn small danger" data-action="delete">Inserat löschen</button>' : ''}
        ${who && who.status !== 'blocked' ? '<button class="btn small danger" data-action="block">Konto sperren</button>' : ''}
        <button class="btn small secondary" data-action="resolve">Erledigt</button>
      </div>`;
    const button = action => row.querySelector(`[data-action="${action}"]`);
    if(button('delete')) adminAction(button('delete'), 'DELETE_LISTING', report.listingId, 'Inserat gelöscht.', 'Dieses Inserat löschen?');
    if(button('block')) adminAction(button('block'), 'POST', 'users/' + encodeURIComponent(who.username) + '/block',
      'Konto gesperrt.', `Konto „${who.username}“ sperren? Die Person wird sofort abgemeldet.`);
    adminAction(button('resolve'), 'POST', 'reports/' + encodeURIComponent(report.id) + '/resolve', 'Meldung erledigt.');
    container.appendChild(row);
  });
}

function renderAdminAdmins(){
  const container = document.getElementById('adminAdmins');
  container.replaceChildren();
  adminData.admins.forEach(admin => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    row.innerHTML = `
      <div>
        <div class="name">${escapeHtml(admin.name)}${admin.self ? ' <span class="pill">du</span>' : ''}</div>
        <div class="klasse">${escapeHtml(admin.username)}</div>
      </div>
      ${admin.self ? '' : '<button class="btn small secondary">Entfernen</button>'}`;
    const remove = row.querySelector('button');
    if(remove) adminAction(remove, 'DELETE', 'admins/' + encodeURIComponent(admin.username),
      'Admin entfernt.', `Admin „${admin.username}“ entfernen?`);
    container.appendChild(row);
  });
}

function setupAdminForm(formId, method, path, payload, success){
  const form = document.getElementById(formId);
  form.onsubmit = async event =>{
    event.preventDefault();
    const status = form.querySelector('[role="status"]');
    event.submitter.disabled = true;
    status.textContent = '';
    try{
      await adminRequest(method, path, payload());
      form.reset();
      status.textContent = success;
      if(formId === 'addAdminForm') await loadAdmin();
    }catch(e){
      status.textContent = e.message;
    }finally{
      event.submitter.disabled = false;
    }
  };
}
setupAdminForm('addAdminForm', 'POST', 'admins', ()=> ({
  name: document.getElementById('newAdminName').value.trim(),
  username: document.getElementById('newAdminUsername').value.trim(),
  password: document.getElementById('newAdminPassword').value,
}), 'Admin angelegt. Bitte Nutzername und Passwort sicher weitergeben.');
setupAdminForm('ownPasswordForm', 'PUT', 'own-password', ()=> ({
  currentPassword: document.getElementById('ownCurrentPassword').value,
  newPassword: document.getElementById('ownNewPassword').value,
}), 'Dein Passwort wurde geändert.');

/* ---------- Impressum & Datenschutz (Verwaltung) ---------- */
const legalForm = document.getElementById('legalForm');

function showLegalStatus(complete){
  const el = document.getElementById('legalStatus');
  el.className = 'pill' + (complete ? '' : ' warn');
  el.textContent = complete ? 'vollständig' : 'unvollständig';
}

async function loadLegal(){
  try{
    const { legal, complete } = await adminRequest('GET', 'legal');
    legalForm.querySelectorAll('[data-legal]').forEach(field => { field.value = legal[field.dataset.legal] || ''; });
    showLegalStatus(complete);
  }catch(e){
    legalForm.querySelector('[role="status"]').textContent = e.message;
  }
}

legalForm.onsubmit = async event =>{
  event.preventDefault();
  const status = legalForm.querySelector('[role="status"]');
  const payload = {};
  legalForm.querySelectorAll('[data-legal]').forEach(field => { payload[field.dataset.legal] = field.value; });
  event.submitter.disabled = true;
  status.textContent = '';
  try{
    const { complete } = await adminRequest('PUT', 'legal', payload);
    showLegalStatus(complete);
    status.textContent = complete ? 'Gespeichert.' : 'Gespeichert. Es fehlen noch Pflichtangaben (Betreiber, Anschrift, E-Mail, Hoster, Aufsichtsbehörde, Rechtsgrundlagen).';
  }catch(e){
    status.textContent = e.message;
  }finally{
    event.submitter.disabled = false;
  }
};

function renderAdminPending(){
  const container = document.getElementById('adminPending');
  container.replaceChildren();
  const pending = adminData.users.filter(u => u.status === 'pending');
  if(!pending.length){
    container.innerHTML = '<div class="tagline">Keine Konten warten auf Freischaltung.</div>';
    return;
  }
  pending.forEach(user => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    row.innerHTML = `
      <div>
        <div class="name">${escapeHtml(user.name)} <span class="klasse">(${escapeHtml(user.klasse)})</span></div>
        <div class="klasse">${escapeHtml(user.username)} · ${escapeHtml(user.schoolName || '')}</div>
      </div>
      <div class="actions">
        <button class="btn small" data-action="approve">Freischalten</button>
        <button class="btn small secondary" data-action="reject">Ablehnen</button>
      </div>`;
    row.querySelectorAll('button').forEach(button => {
      button.onclick = async ()=>{
        const action = button.dataset.action;
        if(action === 'reject' && !confirm(`Konto „${user.username}“ ablehnen und löschen?`)) return;
        button.disabled = true;
        try{
          await adminRequest('POST', 'users/' + encodeURIComponent(user.username) + '/' + action);
          showToast(action === 'approve' ? 'Konto freigeschaltet.' : 'Konto abgelehnt.');
          await loadAdmin();
        }catch(e){
          showToast(e.message);
          button.disabled = false;
        }
      };
    });
    container.appendChild(row);
  });
}

function renderAdminSchools(){
  const container = document.getElementById('adminSchools');
  container.replaceChildren();
  adminData.schools.forEach(school => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    row.innerHTML = `
      <div>
        <div class="name">${escapeHtml(school.name)}${school.hasPassword
          ? '<span class="pill">aktiv</span>' : '<span class="pill warn">kein Passwort</span>'}</div>
        <div class="klasse">${school.userCount} ${school.userCount === 1 ? 'Konto' : 'Konten'}</div>
      </div>
      <form>
        <input type="password" minlength="8" required autocomplete="new-password"
          placeholder="Neues Schulpasswort" aria-label="Neues Schulpasswort für ${escapeHtml(school.name)}">
        <button class="btn small">Speichern</button>
        <p class="admin-status" role="status"></p>
      </form>`;
    const form = row.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const status = form.querySelector('[role="status"]');
      event.submitter.disabled = true;
      status.textContent = '';
      try{
        await adminRequest('PUT', 'schools/' + encodeURIComponent(school.id) + '/password', { password: form.querySelector('input').value });
        form.reset();
        if(!school.hasPassword){ await loadAdmin(); return; }
        status.textContent = 'Schulpasswort gespeichert.';
      }catch(e){
        status.textContent = e.message;
      }finally{
        event.submitter.disabled = false;
      }
    };
    container.appendChild(row);
  });

  const select = document.getElementById('adminUserSchool');
  const previous = select.value;
  select.replaceChildren(new Option('Alle Schulen', ''));
  adminData.schools.forEach(school => select.add(new Option(school.name, school.id)));
  select.value = adminData.schools.some(s => s.id === previous) ? previous : '';
}

function renderAdminUsers(){
  const container = document.getElementById('adminUsers');
  container.replaceChildren();
  if(!adminData) return;
  const schoolId = document.getElementById('adminUserSchool').value;
  const query = document.getElementById('adminUserSearch').value.trim().toLowerCase();
  const users = adminData.users.filter(u => (!schoolId || u.school === schoolId) &&
    (!query || [u.name, u.klasse, u.username].some(v => (v || '').toLowerCase().includes(query))));
  if(!users.length){
    container.innerHTML = '<div class="tagline">Keine Konten gefunden.</div>';
    return;
  }
  users.forEach(user => {
    const row = document.createElement('div');
    row.className = 'admin-row';
    row.innerHTML = `
      <div>
        <div class="name">${escapeHtml(user.name)} <span class="klasse">(${escapeHtml(user.klasse)})</span>${
          user.status === 'pending' ? '<span class="pill warn">wartet</span>' : ''}${
          user.status === 'blocked' ? '<span class="pill danger">gesperrt</span>' : ''}</div>
        <div class="klasse">${escapeHtml(user.username)} · ${escapeHtml(user.schoolName || '')}</div>
        ${user.status === 'active' ? '<button class="btn small secondary" data-action="block">Sperren</button>' : ''}
        ${user.status === 'blocked' ? '<button class="btn small secondary" data-action="unblock">Entsperren</button>' : ''}
        <button class="btn small secondary" data-action="delete">Konto löschen</button>
      </div>
      <form>
        <input type="password" minlength="8" required autocomplete="new-password"
          placeholder="Neues Passwort" aria-label="Neues Passwort für ${escapeHtml(user.username)}">
        <button class="btn small">Zurücksetzen</button>
        <p class="admin-status" role="status"></p>
      </form>`;
    const blockButton = row.querySelector('[data-action="block"]');
    if(blockButton) adminAction(blockButton, 'POST', 'users/' + encodeURIComponent(user.username) + '/block',
      'Konto gesperrt.', `Konto „${user.username}“ sperren? Die Person wird sofort abgemeldet.`);
    const unblockButton = row.querySelector('[data-action="unblock"]');
    if(unblockButton) adminAction(unblockButton, 'POST', 'users/' + encodeURIComponent(user.username) + '/unblock', 'Konto entsperrt.');
    adminAction(row.querySelector('[data-action="delete"]'), 'DELETE', 'users/' + encodeURIComponent(user.username),
      'Konto gelöscht.', `Konto „${user.username}“ mit allen Inseraten und Nachrichten endgültig löschen?`);
    const form = row.querySelector('form');
    form.onsubmit = async event => {
      event.preventDefault();
      const status = form.querySelector('[role="status"]');
      event.submitter.disabled = true;
      status.textContent = '';
      try{
        await adminRequest('PUT', 'user-password', { username: user.username, password: form.querySelector('input').value });
        form.reset();
        status.textContent = 'Passwort zurückgesetzt. Bitte das neue Passwort an die Person weitergeben.';
      }catch(e){
        status.textContent = e.message;
      }finally{
        event.submitter.disabled = false;
      }
    };
    container.appendChild(row);
  });
}

document.getElementById('addSchoolForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.target;
  const status = form.querySelector('[role="status"]');
  event.submitter.disabled = true;
  status.textContent = '';
  try{
    const { school } = await adminRequest('POST', 'schools', {
      name: document.getElementById('newSchoolName').value.trim(),
      password: document.getElementById('newSchoolPasswordInitial').value
    });
    form.reset();
    status.textContent = `„${school.name}“ wurde angelegt und erscheint jetzt in der Schulauswahl.`;
    await loadAdmin();
  }catch(e){
    status.textContent = e.message;
  }finally{
    event.submitter.disabled = false;
  }
};

document.getElementById('adminUserSchool').onchange = renderAdminUsers;
document.getElementById('adminUserSearch').oninput = renderAdminUsers;
document.getElementById('openAdmin').onclick = ()=>{
  adminOverlay.classList.add('show');
  loadAdmin();
};
document.getElementById('closeAdmin').onclick = ()=> adminOverlay.classList.remove('show');
adminOverlay.addEventListener('click', e => { if(e.target === adminOverlay) adminOverlay.classList.remove('show'); });

/* ---------- NACHRICHTEN ---------- */
const allMessages = new Map();
const messagesOverlay = document.getElementById('messagesOverlay');
const messagesBody = document.getElementById('messagesBody');
let activeThread = null;
let messagePoll;
let pendingMessageFetch;
// IDs, die beim letzten Abruf schon bekannt waren. null = noch kein Abruf in
// dieser Sitzung, dann gibt es fuer alte Nachrichten keine Mitteilung.
let knownMessageIds = null;

async function fetchMessages(){
  const token = authToken;
  if(!token || pendingMessageFetch === token) return;
  pendingMessageFetch = token;
  try{
    const r = await fetch('/api/messages', {
      headers:{ 'Authorization': 'Bearer ' + token },
      signal: AbortSignal.timeout(10000)
    });
    if(r.status === 401 && authToken === token){
      leaveApp('Du wurdest abgemeldet (Sitzung abgelaufen oder beendet). Bitte melde dich erneut an.');
      return;
    }
    if(!r.ok) return;
    const data = await r.json();
    if(authToken === token) syncMessages(data.messages);
  }catch(e){
    // Keep the current chat visible. The next poll retries automatically.
  }finally{
    if(pendingMessageFetch === token) pendingMessageFetch = null;
  }
}

function messageState(m){ return m.id + (m.read ? 'r' : 'u'); }

function syncMessages(messages){
  const before = [...allMessages.values()].map(messageState).sort().join();
  const after = messages.map(messageState).sort().join();
  const firstSync = knownMessageIds === null;
  const incoming = firstSync ? [] : messages.filter(m => !knownMessageIds.has(m.id) && !m.mine);
  knownMessageIds = new Set(messages.map(m => m.id));
  if(before === after) return;
  allMessages.clear();
  messages.forEach(m => allMessages.set(m.id, m));
  // Ist die Unterhaltung gerade offen, gilt die neue Nachricht sofort als gelesen.
  const openNow = messagesOverlay.classList.contains('show') && activeThread;
  if(openNow && incoming.some(m => conversationKey(m) === activeThread)) markThreadRead(activeThread);
  refreshMessagesView();
  const notify = incoming.filter(m => !(openNow && conversationKey(m) === activeThread));
  if(notify.length){
    const latest = notify[notify.length - 1];
    const label = notify.length === 1
      ? `📨 Neue Nachricht von ${latest.partnerName} – zum Öffnen tippen`
      : `📨 ${notify.length} neue Nachrichten – zum Öffnen tippen`;
    showToast(label, ()=> openMessages(notify.length === 1 ? conversationKey(latest) : null), 6000);
  }
}

function refreshMessagesView(){
  updateUnreadBadge();
  if(!messagesOverlay.classList.contains('show')) return;
  if(!activeThread) renderInbox();
  else if(threadMessages(activeThread).length) renderThreadMessages();
  else renderInbox();
}

function isUnread(m){ return !m.mine && !m.read; }

function updateUnreadBadge(){
  const badge = document.getElementById('unreadBadge');
  const unread = currentUser ? [...allMessages.values()].filter(isUnread).length : 0;
  badge.style.display = unread ? 'inline' : 'none';
  badge.textContent = unread;
}

async function sendMessage(listingId, to, text){
  const token = authToken;
  const r = await fetch('/api/messages', {
    method:'POST',
    headers:{
      'Content-Type':'application/json',
      'Authorization': 'Bearer ' + token
    },
    body: JSON.stringify({ listingId, to, text })
  });
  const data = await r.json();
  if(!r.ok) throw new Error(data.error || 'Senden hat nicht geklappt.');
  if(authToken === token){
    allMessages.set(data.message.id, data.message);
    knownMessageIds?.add(data.message.id);
    refreshMessagesView();
  }
}

async function conversationAction(action, key){
  const [listingId, other] = JSON.parse(key);
  const r = await fetch('/api/messages/' + action, {
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + authToken },
    body: JSON.stringify({ listingId, other })
  });
  if(!r.ok){
    const data = await r.json().catch(()=>({}));
    throw new Error(data.error || 'Das hat nicht geklappt.');
  }
}

function markThreadRead(key){
  const unread = threadMessages(key).filter(isUnread);
  if(!unread.length) return;
  unread.forEach(m => { m.read = true; });
  updateUnreadBadge();
  conversationAction('read', key).catch(()=>{ /* Der naechste Abruf korrigiert den Zaehler. */ });
}

async function deleteThread(key){
  if(!confirm('Diese Unterhaltung löschen? Sie verschwindet nur bei dir.')) return;
  try{
    await conversationAction('hide', key);
    threadMessages(key).forEach(m => allMessages.delete(m.id));
    activeThread = null;
    refreshMessagesView();
    showToast('Unterhaltung gelöscht.');
  }catch(e){
    showToast(e.message);
  }
}

function conversationKey(m){
  return JSON.stringify([m.listingId, m.partner]);
}

function threadMessages(key){
  return [...allMessages.values()].filter(m => conversationKey(m) === key)
    .sort((a,b) => a.createdAt - b.createdAt);
}

function renderInbox(){
  activeThread = null;
  const body = messagesBody;
  document.getElementById('messagesTitle').textContent = 'Nachrichten';
  if(allMessages.size === 0){
    body.innerHTML = '<div class="tagline">Noch keine Nachrichten.</div>';
    return;
  }
  const byConvo = new Map();
  allMessages.forEach(m=>{
    const key = conversationKey(m);
    const list = byConvo.get(key) || [];
    list.push(m);
    byConvo.set(key, list);
  });
  const convos = [...byConvo.values()].map(list=>{
    list.sort((a,b)=> a.createdAt - b.createdAt);
    return { last: list[list.length - 1], unread: list.filter(isUnread).length };
  }).sort((a,b)=> b.last.createdAt - a.last.createdAt);

  body.innerHTML = '';
  convos.forEach(({ last: m, unread })=>{
    const key = conversationKey(m);
    const otherName = m.partnerName;
    const row = document.createElement('div');
    row.className = 'profile-btn' + (unread ? ' unread' : '');
    row.innerHTML = `
      <div class="min-w-0">
        <div class="name">${escapeHtml(otherName)}${unread ? ` <span class="pill">${unread} neu</span>` : ''}</div>
        <div class="klasse">zu „${escapeHtml(m.listingTitle)}“ · ${escapeHtml(m.text.slice(0,60))}</div>
      </div>
      <button class="btn small secondary" aria-label="Unterhaltung löschen">Löschen</button>
    `;
    row.onclick = ()=> openThread(key);
    row.querySelector('button').onclick = e => { e.stopPropagation(); deleteThread(key); };
    body.appendChild(row);
  });
}

function renderThreadMessages(scrollToEnd = false){
  const history = document.getElementById('chatHistory');
  if(!history) return;
  const nearEnd = history.scrollHeight - history.scrollTop - history.clientHeight < 40;
  const previousTop = history.scrollTop;
  history.innerHTML = threadMessages(activeThread).map(m => {
    const mine = m.mine;
    return `<div class="chat-message${mine ? ' mine' : ''}"><div class="chat-bubble">${escapeHtml(m.text)}</div></div>`;
  }).join('');
  history.scrollTop = scrollToEnd || nearEnd ? history.scrollHeight : previousTop;
}

function openThread(key){
  const [listingId, partnerId] = JSON.parse(key);
  const [first] = threadMessages(key);
  if(!first){ renderInbox(); return; }
  activeThread = key;
  markThreadRead(key);
  const otherName = first.partnerName;
  document.getElementById('messagesTitle').innerHTML = `<button class="btn link" id="backToInbox">← Zurück</button> ${escapeHtml(otherName)}`;

  messagesBody.innerHTML = `
    <div class="tagline mb-10">zu „${escapeHtml(first.listingTitle)}“</div>
    <div class="chat-history" id="chatHistory"></div>
    <textarea id="replyText" placeholder="Antwort schreiben…" aria-label="Antwort schreiben"></textarea>
    <div class="actions">
      <button class="btn small" id="sendReplyBtn">Senden</button>
      <button class="btn small secondary" id="deleteThreadBtn">Unterhaltung löschen</button>
    </div>
    <button type="button" class="link-report" id="reportThreadBtn">Person melden</button>
  `;
  document.getElementById('reportThreadBtn').onclick = ()=>
    openReport({ listingId, user: partnerId }, `${otherName} (Unterhaltung zu „${first.listingTitle}“)`);
  renderThreadMessages(true);
  document.getElementById('backToInbox').onclick = renderInbox;
  document.getElementById('deleteThreadBtn').onclick = ()=> deleteThread(key);
  const reply = document.getElementById('replyText');
  const send = document.getElementById('sendReplyBtn');
  send.onclick = async ()=>{
    const draft = reply.value;
    if(!draft.trim()) return;
    send.disabled = true;
    try{
      await sendMessage(listingId, partnerId, draft);
      if(reply.value === draft) reply.value = '';
      if(reply.isConnected && messagesOverlay.classList.contains('show')) {
        const history = document.getElementById('chatHistory');
        history.scrollTop = history.scrollHeight;
      }
    }catch(e){
      showToast(e.message || 'Senden hat nicht geklappt.');
    }finally{
      send.disabled = false;
    }
  };
}

function openMessages(key){
  document.querySelectorAll('.overlay.show').forEach(o => o.classList.remove('show'));
  messagesOverlay.classList.add('show');
  if(key && threadMessages(key).length) openThread(key);
  else renderInbox();
  fetchMessages();
}

document.getElementById('openMessages').onclick = ()=> openMessages(null);
document.getElementById('closeMessages').onclick = ()=>{ messagesOverlay.classList.remove('show'); activeThread = null; };
messagesOverlay.addEventListener('click', (e)=>{ if(e.target === messagesOverlay){ messagesOverlay.classList.remove('show'); activeThread = null; } });

function setupForm(){
  const catSelect = document.getElementById('fCategory');
  CATEGORIES.forEach(cat=>{
    const opt = document.createElement('option');
    opt.value = cat.id;
    opt.textContent = cat.emoji + ' ' + cat.label;
    catSelect.appendChild(opt);
  });

  const emojiRow = document.getElementById('emojiRow');
  EMOJI_CHOICES.forEach((em,i)=>{
    const btn = document.createElement('div');
    btn.className = 'emoji-choice' + (i===0 ? ' selected' : '');
    btn.textContent = em;
    btn.onclick = ()=>{
      selectedEmoji = em;
      document.querySelectorAll('.emoji-choice').forEach(e=>e.classList.remove('selected'));
      btn.classList.add('selected');
    };
    emojiRow.appendChild(btn);
  });
}

function renderImagePreviews(){
  const container = document.getElementById('imagePreviews');
  container.replaceChildren();
  formImages.forEach((src, index) => {
    const preview = document.createElement('div');
    preview.className = 'image-preview';
    preview.innerHTML = `<img src="${src}" alt="Bild ${index + 1}"><button type="button" aria-label="Bild entfernen">✕</button>`;
    preview.querySelector('button').onclick = ()=>{ formImages.splice(index, 1); renderImagePreviews(); };
    container.appendChild(preview);
  });
  if(formImages.length === 0){
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'image-drop';
    drop.innerHTML = '<span class="icon">📷</span>Fotos hinzufügen<span class="sub">Antippen, um ein Foto aufzunehmen oder auszuwählen – oder Bilder hierher ziehen</span>';
    drop.onclick = ()=> document.getElementById('fImages').click();
    container.appendChild(drop);
  }else if(formImages.length < MAX_IMAGES){
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'image-add';
    add.textContent = '+';
    add.setAttribute('aria-label', 'Weiteres Bild hinzufügen');
    add.onclick = ()=> document.getElementById('fImages').click();
    container.appendChild(add);
  }
}

// Bilder werden vor dem Hochladen auf max. 1280 px verkleinert und als JPEG gespeichert.
function resizeImage(file){
  return new Promise((resolve, reject)=>{
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = ()=>{
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = ()=>{ URL.revokeObjectURL(url); reject(new Error('Dieses Bild kann nicht gelesen werden.')); };
    img.src = url;
  });
}

async function addImageFiles(fileList){
  const files = [...fileList].filter(f => f.type.startsWith('image/'));
  const free = MAX_IMAGES - formImages.length;
  if(files.length > free) showToast(`Es sind höchstens ${MAX_IMAGES} Bilder möglich.`);
  for(const file of files.slice(0, free)){
    try{ formImages.push(await resizeImage(file)); }
    catch(e){ showToast(e.message); }
  }
  renderImagePreviews();
}

document.getElementById('fImages').onchange = event =>{
  const files = [...event.target.files];
  event.target.value = '';
  addImageFiles(files);
};

const imagePreviews = document.getElementById('imagePreviews');
imagePreviews.addEventListener('dragover', e => { e.preventDefault(); imagePreviews.classList.add('dragover'); });
imagePreviews.addEventListener('dragleave', ()=> imagePreviews.classList.remove('dragover'));
imagePreviews.addEventListener('drop', e => {
  e.preventDefault();
  imagePreviews.classList.remove('dragover');
  addImageFiles(e.dataTransfer.files);
});

function resetForm(){
  formImages = [];
  renderImagePreviews();
  document.getElementById('fTitle').value='';
  document.getElementById('fPrice').value='';
  document.getElementById('fGrade').value='';
  document.getElementById('fDesc').value='';
  document.getElementById('fCategory').selectedIndex=0;
  document.getElementById('fCondition').selectedIndex=0;
  selectedEmoji = EMOJI_CHOICES[0];
  document.querySelectorAll('.emoji-choice').forEach((e,i)=>e.classList.toggle('selected', i===0));
}

document.getElementById('openNewListing').onclick = ()=>{
  resetForm();
  document.getElementById('formOverlay').classList.add('show');
};
document.getElementById('closeForm').onclick = ()=> document.getElementById('formOverlay').classList.remove('show');
document.getElementById('cancelForm').onclick = ()=> document.getElementById('formOverlay').classList.remove('show');

document.getElementById('submitListing').onclick = async ()=>{
  const title = document.getElementById('fTitle').value.trim();
  if(!title){ showToast('Bitte einen Titel angeben'); return; }
  const payload = {
    title,
    category: document.getElementById('fCategory').value,
    price: parseFloat(document.getElementById('fPrice').value) || 0,
    condition: document.getElementById('fCondition').value,
    grade: document.getElementById('fGrade').value.trim(),
    emoji: selectedEmoji,
    desc: document.getElementById('fDesc').value.trim(),
    images: formImages,
  };
  const submit = document.getElementById('submitListing');
  submit.disabled = true;
  try{
    const listing = await createListing(payload);
    listings.push(listing);
    document.getElementById('formOverlay').classList.remove('show');
    renderChips();
    renderGrid();
    showToast('Inserat veröffentlicht 🎉');
  }catch(e){
    showToast(e.message || 'Veröffentlichen hat nicht geklappt.');
  }finally{
    submit.disabled = false;
  }
};

document.getElementById('searchInput').addEventListener('input', renderGrid);
document.getElementById('detailOverlay').addEventListener('click', (e)=>{ if(e.target.id === 'detailOverlay') e.target.classList.remove('show'); });
document.getElementById('formOverlay').addEventListener('click', (e)=>{ if(e.target.id === 'formOverlay') e.target.classList.remove('show'); });

/* ---------- INIT ---------- */
function init(){
  setupForm();
  document.getElementById('authScreen').style.display = 'flex';
  prefillLastUsername();
  loadSchools();
}
init();
