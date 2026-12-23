(() => {
  'use strict';
  const SUPABASE_URL = 'https://bmscifiyotdwzlodppon.supabase.co';
  // Clé publishable publique uniquement. Ne jamais placer une clé service_role dans le navigateur.
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_GxnMdaCFGDJ-ZukpZlA-LQ_wcMymEkE';
  const DOCUMENT_BUCKET = 'division-documents';
  const TDR_BUCKET = 'tdr_documents';
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const SESSION_INACTIVITY_MS = 2 * 60 * 1000;
  const SESSION_DEADLINE_KEY = 'division_session_deadline';
  let derniereActivite = Date.now();
  try {
    const deadline = Number(localStorage.getItem(SESSION_DEADLINE_KEY) || 0);
    if (deadline) {
      const restant = deadline - Date.now();
      if (restant > 0) derniereActivite = Date.now() - (SESSION_INACTIVITY_MS - restant);
      else derniereActivite = Date.now() - SESSION_INACTIVITY_MS;
    }
  } catch (_) {}
  ['click','keydown','mousemove','touchstart'].forEach(evenement => {
    window.addEventListener(evenement, () => {
      derniereActivite = Date.now();
      try { localStorage.removeItem(SESSION_DEADLINE_KEY); } catch (_) {}
    }, { passive: true });
  });
  window.addEventListener('pagehide', () => {
    try { localStorage.setItem(SESSION_DEADLINE_KEY, String(Date.now() + SESSION_INACTIVITY_MS)); } catch (_) {}
  });
  setInterval(async () => {
    const { data } = await sb.auth.getSession();
    if (!data.session) return;
    if (Date.now() - derniereActivite >= SESSION_INACTIVITY_MS) {
      await sb.auth.signOut();
      try { localStorage.removeItem(SESSION_DEADLINE_KEY); } catch (_) {}
      toast('Déconnecté après 2 minutes d’inactivité.');
    }
  }, 60 * 1000);
  const $ = (id) => document.getElementById(id);
  let currentUser = null;
  let currentRoles = [];
  let membersCache = [];
  let sessionsCache = [];
  let toastTimer;

  const roleLabels = {
    super_admin: 'Super administrateur', administrator: 'Administrateur', secretary: 'Secrétaire',
    treasurer: 'Trésorier', training_manager: 'Responsable formation', counselor: 'Conseiller',
    codifor: 'CODIFOR — accès TDR uniquement', member_manager: 'Gestionnaire des membres'
  };
  const roleViews = {
    overview: ['super_admin','administrator','secretary','treasurer','training_manager','counselor','member_manager'],
    formations: ['super_admin','administrator','secretary','training_manager'],
    tdr: ['super_admin','administrator','secretary','training_manager','codifor'],
    members: ['super_admin','administrator','secretary','member_manager'],
    payments: ['super_admin','administrator','treasurer'],
    attendance: ['super_admin','administrator','training_manager','secretary'],
    certificates: ['super_admin','administrator','training_manager','secretary'],
    news: ['super_admin','administrator','secretary'],
    events: ['super_admin','administrator','secretary','training_manager'],
    documents: ['super_admin','administrator','secretary','training_manager'],
    ideas: ['super_admin','counselor'],
    roles: ['super_admin'],
    audit: ['super_admin','administrator']
  };
  const titles = {overview:'Vue générale',formations:'Formations & inscriptions',tdr:'TDR régionaux',members:'Gestion des membres',payments:'Paiements',attendance:'Présences',certificates:'Certificats',news:'Actualités',events:'Calendrier',documents:'Documents',ideas:'Boîte à idées',roles:'Rôles & accès',audit:'Journal d’activité'};

  function toast(message, error = false) {
    const el = $('toast'); if (!el) return;
    el.textContent = message; el.style.background = error ? '#8f2424' : '#103f32';
    el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
  }
  function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function money(value) { return `${Number(value || 0).toLocaleString('fr-FR')} FCFA`; }
  function date(value) { return value ? new Date(value).toLocaleString('fr-FR') : '—'; }
  function hasRole(...roles) { return currentRoles.some(r => roles.includes(r)); }
  function allowed(view) {
    return (roleViews[view] || []).some(r => currentRoles.includes(r));
  }
  function formValue(id) { return $(id).value.trim(); }
  function statusPill(status) {
    const cls = status === 'confirme' || status === 'actif' || status === 'published' || status === 'present' ? '' : (status === 'refuse' || status === 'inactif' || status === 'absent' ? 'rejected' : 'pending');
    const labels = {en_attente:'En attente',confirme:'Confirmé',refuse:'Refusé',actif:'Actif',inactif:'Inactif',ancien:'Ancien',draft:'Brouillon',published:'Publié',present:'Présent',absent:'Absent',excuse:'Excusé',retard:'En retard',public:'Public',members:'Membres',staff:'Responsables'};
    return `<span class="pill ${cls}">${esc(labels[status] || status)}</span>`;
  }
  function tdrStatusPill(status) {
    const labels = {en_attente:'En attente',valide:'Validé',refuse:'Refusé',corrections_demandees:'Corrections demandées'};
    const cls = status === 'valide' ? '' : (status === 'refuse' ? 'rejected' : 'pending');
    return `<span class="pill ${cls}">${esc(labels[status] || status)}</span>`;
  }
  async function audit(action, entity, recordId = null, details = {}) {
    try { await sb.from('audit_logs').insert({ action, entity, record_id: recordId, details }); } catch (_) { /* l'audit ne bloque pas l'action métier */ }
  }
  function showView(view) {
    if (!allowed(view)) { toast('Votre rôle ne permet pas cet accès.', true); return; }
    document.querySelectorAll('.view').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === view));
    const target = $(`view-${view}`); if (target) target.classList.add('active');
    $('view-title').textContent = titles[view] || 'Administration';
    if (view === 'overview') loadOverview();
    if (view === 'formations') loadFormationsAndInscriptions();
    if (view === 'tdr') loadTdrAdmin();
    if (view === 'members') loadMembers();
    if (view === 'payments') loadPayments();
    if (view === 'attendance') loadAttendance();
    if (view === 'certificates') loadCertificates();
    if (view === 'news') loadNews();
    if (view === 'events') loadEvents();
    if (view === 'documents') loadDocuments();
    if (view === 'ideas') loadIdeas();
    if (view === 'roles') loadRoles();
    if (view === 'audit') loadAudit();
  }
  function configureNavigation() {
    document.querySelectorAll('.nav-item').forEach(btn => {
      const view = btn.dataset.view;
      btn.classList.toggle('hidden', !allowed(view));
      btn.onclick = () => showView(view);
    });
    document.querySelectorAll('[data-go]').forEach(btn => { btn.onclick = () => showView(btn.dataset.go); });
    document.querySelectorAll('[data-action]').forEach(btn => {
      btn.onclick = () => {
        const a = btn.dataset.action;
        if (a === 'reload-inscriptions') loadFormationsAndInscriptions();
        if (a === 'reload-members') loadMembers();
        if (a === 'reload-ideas') loadIdeas();
        if (a === 'reload-audit') loadAudit();
      };
    });
    $('tdr-refresh').onclick = loadTdrAdmin;
  }
  async function loadRolesForUser(user) {
    const { data, error } = await sb.from('division_roles').select('role').eq('user_id', user.id);
    if (error) { currentRoles = []; return; }
    currentRoles = (data || []).map(x => x.role);
  }
  async function updateSession(session) {
    currentUser = session?.user || null;
    $('login-panel').classList.toggle('hidden', Boolean(currentUser));
    $('workspace').classList.add('hidden'); $('workspace').classList.remove('visible'); $('denied-panel').classList.add('hidden');
    if (!currentUser) { $('user-email').textContent = 'Session non ouverte'; return; }
    $('user-email').textContent = currentUser.email || 'Utilisateur connecté';
    await loadRolesForUser(currentUser);
    if (!currentRoles.length) { $('denied-panel').classList.remove('hidden'); return; }
    $('workspace').classList.remove('hidden'); $('workspace').classList.add('visible');
    configureNavigation();
    showView(allowed('overview') ? 'overview' : Object.keys(roleViews).find(allowed));
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); $('login-error').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: formValue('login-email'), password: $('login-password').value });
    if (error) $('login-error').textContent = 'Connexion impossible. Vérifiez vos identifiants ou contactez l’administrateur.';
  });
  $('logout-btn').addEventListener('click', async () => { await sb.auth.signOut(); toast('Session fermée.'); });
  sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => updateSession(session), 0); });
  $('refresh-overview').addEventListener('click', loadOverview);
  $('send-whatsapp-btn').addEventListener('click', async () => {
    const btn = $('send-whatsapp-btn'); btn.disabled = true; $('whatsapp-status').textContent = 'Traitement en cours…';
    const { data, error } = await sb.functions.invoke('send-whatsapp', { body: { limit: 15 } });
    btn.disabled = false;
    if (error) { $('whatsapp-status').textContent = 'Échec. Vérifiez le déploiement de la fonction et les secrets WhatsApp.'; return toast('Envoi WhatsApp indisponible.', true); }
    $('whatsapp-status').textContent = `Messages traités : ${data?.sent ?? 0} envoyés, ${data?.failed ?? 0} en échec.`; toast('File WhatsApp traitée.');
  });

  async function countTable(table, query = q => q) {
    let q = sb.from(table).select('*', { count: 'exact', head: true }); q = query(q);
    const { count, error } = await q; if (error) return null; return count ?? 0;
  }
  async function loadOverview() {
    const jobs = [countTable('inscriptions'), countTable('members'), countTable('formations'), countTable('events', q => q.gte('starts_at', new Date().toISOString()))];
    const [ins, mem, form, events] = await Promise.all(jobs);
    const vals = [['Inscriptions',ins],['Membres',mem],['Formations',form],['Événements à venir',events]];
    $('stats-grid').innerHTML = vals.map(([label,n]) => `<article class="stat-card"><span>${label}</span><strong>${n === null ? '—' : n}</strong><small>${n === null ? 'Vérifier les droits ou la migration SQL' : 'Données actualisées'}</small></article>`).join('');
  }

  // Formations + inscriptions
  $('formation-form').addEventListener('submit', async e => {
    e.preventDefault(); const nom = formValue('formation-name');
    const { error } = await sb.from('formations').insert({ nom });
    if (error) return toast(error.code === '23505' ? 'Cette formation existe déjà.' : 'Impossible d’ajouter la formation.', true);
    $('formation-name').value = ''; await audit('create','formations',null,{nom}); toast('Formation ajoutée.'); loadFormationsAndInscriptions();
  });
  async function loadFormationsAndInscriptions() {
    const [f,i] = await Promise.all([sb.from('formations').select('*').order('nom'), sb.from('inscriptions').select('*').order('created_at',{ascending:false}).limit(2000)]);
    $('formations-list').innerHTML = f.error ? '<p class="muted">Erreur de lecture des formations.</p>' : (f.data || []).map(x => `<div class="data-card"><div><h4>${esc(x.nom)}</h4><p>Créée le ${date(x.created_at)}</p></div><button class="mini-btn danger" data-delete-formation="${esc(x.id)}">Supprimer</button></div>`).join('') || '<p class="muted">Aucune formation.</p>';
    $('formations-list').querySelectorAll('[data-delete-formation]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Supprimer cette formation ? Les formations liées à des inscriptions ne pourront pas être supprimées.')) return;
      const { error } = await sb.from('formations').delete().eq('id', b.dataset.deleteFormation);
      if (error) toast('Suppression impossible : cette formation peut être liée à des inscriptions.', true); else { toast('Formation supprimée.'); loadFormationsAndInscriptions(); }
    }));
    if (i.error) { $('inscriptions-table').innerHTML = '<tr><td colspan="5">Lecture impossible. Vérifiez le rôle et les politiques RLS.</td></tr>'; return; }
    renderInscriptions(i.data || []);
  }
  function renderInscriptions(rows) {
    const canUpdateStatus = hasRole('super_admin','administrator');
    const term = ($('inscription-search').value || '').toLowerCase(); const stat = $('inscription-status').value;
    rows = rows.filter(x => (!stat || x.statut === stat) && (!term || `${x.nom_complet} ${x.numero_whatsapp} ${x.formation_nom}`.toLowerCase().includes(term)));
    $('inscriptions-table').innerHTML = rows.map(x => `<tr><td><strong>${esc(x.nom_complet)}</strong><br><small>${esc(x.numero_whatsapp)}</small></td><td>${esc(x.formation_nom)}</td><td>${money(x.montant_confirme ?? x.montant_envoye)}</td><td>${statusPill(x.statut)}</td><td><div class="table-actions">${canUpdateStatus ? `<button class="mini-btn" data-status="confirme" data-id="${esc(x.id)}">Confirmer</button><button class="mini-btn danger" data-status="refuse" data-id="${esc(x.id)}">Refuser</button>` : ''}${x.statut === 'confirme' ? `<a class="mini-btn" target="_blank" rel="noopener" href="https://wa.me/${esc((x.numero_whatsapp||'').replace(/\D/g,''))}?text=${encodeURIComponent(`Bonjour ${x.nom_complet}, votre inscription à ${x.formation_nom} est confirmée. Division Abidjan IV.`)}">WhatsApp</a>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="5">Aucune inscription correspondante.</td></tr>';
    $('inscriptions-table').querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', async () => {
      const { error } = await sb.from('inscriptions').update({statut:b.dataset.status}).eq('id',b.dataset.id);
      if (error) toast('Mise à jour impossible.',true); else { await audit('update_status','inscriptions',b.dataset.id,{status:b.dataset.status}); toast('Statut mis à jour.'); loadFormationsAndInscriptions(); }
    }));
    renderPayments(rows);
  }
  $('inscription-search').addEventListener('input', () => loadFormationsAndInscriptions());
  $('inscription-status').addEventListener('change', () => loadFormationsAndInscriptions());
  async function loadPayments() {
    const { data, error } = await sb.from('inscriptions').select('*').order('created_at',{ascending:false}).limit(2000);
    if (error) return $('payments-table').innerHTML = '<tr><td colspan="6">Lecture impossible.</td></tr>';
    renderPayments(data || []);
  }
  function renderPayments(rows) {
    if (!$('payments-table')) return;
    $('payments-table').innerHTML = rows.map(x => `<tr><td>${esc(x.nom_complet)}<br><small>${esc(x.formation_nom)}</small></td><td>${esc(x.moyen_paiement || '')}</td><td>${money(x.montant_envoye)}</td><td>${x.montant_confirme == null ? '—' : money(x.montant_confirme)}</td><td>${statusPill(x.statut)}</td><td><div class="table-actions"><button class="mini-btn" data-capture="${esc(x.capture_path || '')}">Voir capture</button><button class="mini-btn" data-pay-status="confirme" data-id="${esc(x.id)}">Confirmer</button><button class="mini-btn danger" data-pay-status="refuse" data-id="${esc(x.id)}">Refuser</button></div></td></tr>`).join('') || '<tr><td colspan="6">Aucun paiement.</td></tr>';
    $('payments-table').querySelectorAll('[data-pay-status]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm(`Confirmer l’action : ${b.dataset.payStatus} ? Vérifiez d’abord le paiement auprès du trésorier.`)) return;
      const { error } = await sb.from('inscriptions').update({ statut: b.dataset.payStatus }).eq('id', b.dataset.id);
      if (error) return toast('Mise à jour du paiement impossible.', true);
      await audit('payment_status','inscriptions',b.dataset.id,{status:b.dataset.payStatus}); toast('Statut du paiement mis à jour.'); loadPayments();
    }));
    $('payments-table').querySelectorAll('[data-capture]').forEach(b => b.addEventListener('click', async () => {
      if (!b.dataset.capture) return toast('Aucun justificatif enregistré.',true);
      const { data,error } = await sb.storage.from('captures_paiements').createSignedUrl(b.dataset.capture,120);
      if (error || !data?.signedUrl) return toast('Impossible d’ouvrir le justificatif.',true);
      window.open(data.signedUrl,'_blank','noopener');
    }));
  }

  async function loadTdrAdmin() {
    const list = $('tdr-list');
    list.innerHTML = '<p class="muted">Chargement des TDR…</p>';
    const { data, error } = await sb.from('tdr_dossiers')
      .select('id, region, titre, district, groupe, description, fichier_path, statut, commentaire_division, cree_le')
      .order('cree_le', { ascending: false })
      .limit(500);
    if (error) {
      list.innerHTML = '<p class="muted">Impossible de charger les TDR. Vérifiez que la migration Supabase a été exécutée.</p>';
      return;
    }
    if (!data?.length) {
      list.innerHTML = '<p class="muted">Aucun TDR n’a encore été envoyé.</p>';
      return;
    }
    list.innerHTML = data.map(dossier => `<article class="data-card tdr-card" data-tdr-card="${esc(dossier.id)}">
      <div class="tdr-content">
        <h4>${esc(dossier.titre)} ${tdrStatusPill(dossier.statut)}</h4>
        <p>${esc(dossier.region)} · District : ${esc(dossier.district)}${dossier.groupe ? ` · Groupe : ${esc(dossier.groupe)}` : ''}</p>
        ${dossier.description ? `<p>${esc(dossier.description)}</p>` : ''}
        <p class="tdr-date">Envoyé le ${esc(date(dossier.cree_le))}</p>
        <div class="tdr-decision">
          <label>Décision
            <select data-tdr-status>
              <option value="en_attente" ${dossier.statut === 'en_attente' ? 'selected' : ''}>En attente</option>
              <option value="valide" ${dossier.statut === 'valide' ? 'selected' : ''}>Valider</option>
              <option value="refuse" ${dossier.statut === 'refuse' ? 'selected' : ''}>Refuser</option>
              <option value="corrections_demandees" ${dossier.statut === 'corrections_demandees' ? 'selected' : ''}>Demander des corrections</option>
            </select>
          </label>
          <label>Commentaire à la région
            <textarea data-tdr-comment maxlength="1200" rows="2" placeholder="Obligatoire en cas de refus ou de corrections">${esc(dossier.commentaire_division || '')}</textarea>
          </label>
        </div>
      </div>
      <div class="table-actions tdr-actions">
        <button class="mini-btn" type="button" data-tdr-open>Ouvrir le PDF</button>
        <button class="btn primary" type="button" data-tdr-save>Enregistrer la décision</button>
      </div>
    </article>`).join('');
    list.querySelectorAll('[data-tdr-open]').forEach(button => button.addEventListener('click', async () => {
      const card = button.closest('[data-tdr-card]');
      const dossier = data.find(item => item.id === card.dataset.tdrCard);
      if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i.test(dossier.fichier_path || '')) {
        return toast('Chemin du document invalide.', true);
      }
      const { data: signedFile, error: signedError } = await sb.storage.from(TDR_BUCKET).createSignedUrl(dossier.fichier_path, 120);
      if (signedError || !signedFile?.signedUrl) return toast('Impossible d’ouvrir le document TDR.', true);
      const link = document.createElement('a');
      link.href = signedFile.signedUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    }));
    list.querySelectorAll('[data-tdr-save]').forEach(button => button.addEventListener('click', async () => {
      const card = button.closest('[data-tdr-card]');
      const dossierId = card.dataset.tdrCard;
      const statut = card.querySelector('[data-tdr-status]').value;
      const commentaire = card.querySelector('[data-tdr-comment]').value.trim();
      if (['refuse', 'corrections_demandees'].includes(statut) && commentaire.length < 5) {
        return toast('Ajoutez un commentaire d’au moins 5 caractères pour expliquer le refus ou les corrections.', true);
      }
      if (commentaire && commentaire.length < 5) return toast('Un commentaire doit contenir au moins 5 caractères.', true);
      const { data: userData, error: userError } = await sb.auth.getUser();
      if (userError || !userData?.user) return toast('Session expirée. Reconnectez-vous.', true);
      button.disabled = true;
      const { error: updateError } = await sb.from('tdr_dossiers').update({
        statut,
        commentaire_division: commentaire || null,
        traite_le: statut === 'en_attente' ? null : new Date().toISOString(),
        traite_par: statut === 'en_attente' ? null : userData.user.id
      }).eq('id', dossierId);
      button.disabled = false;
      if (updateError) return toast('Impossible d’enregistrer la décision sur ce TDR.', true);
      await audit('update_tdr_status', 'tdr_dossiers', dossierId, { statut });
      toast('Décision enregistrée. La région la verra dans son espace.');
      loadTdrAdmin();
    }));
  }

  // Members
  $('member-form').addEventListener('submit', async e => {
    e.preventDefault();
    const authId = formValue('member-auth-id');
    if (authId && !/^[0-9a-f-]{36}$/i.test(authId)) return toast('UUID Auth invalide.', true);
    const row = {auth_user_id:authId||null,full_name:formValue('member-name'),phone:formValue('member-phone')||null,email:formValue('member-email')||null,region:formValue('member-region')||null,district:formValue('member-district')||null,group_name:formValue('member-group')||null,status:$('member-status').value};
    const {data,error} = await sb.from('members').insert(row).select().single();
    if(error) return toast('Impossible d’enregistrer le membre.',true);
    e.target.reset(); await audit('create','members',data.id,{full_name:row.full_name}); toast('Membre enregistré.'); loadMembers();
  });
  async function loadMembers() {
    const {data,error}=await sb.from('members').select('*').order('full_name').limit(1000);
    if(error) return $('members-table').innerHTML='<tr><td colspan="5">Lecture impossible.</td></tr>';
    membersCache=data||[]; renderMembers();
  }
  function renderMembers(){
    const term=($('member-search').value||'').toLowerCase(); const rows=membersCache.filter(x=>`${x.full_name} ${x.phone||''} ${x.group_name||''}`.toLowerCase().includes(term));
    $('members-table').innerHTML=rows.map(x=>`<tr><td><strong>${esc(x.full_name)}</strong><br><small>${esc(x.email||'')}</small></td><td>${esc(x.phone||'—')}</td><td>${esc(x.group_name||'—')}</td><td>${statusPill(x.status)}</td><td><button class="mini-btn danger" data-member-delete="${esc(x.id)}">Supprimer</button></td></tr>`).join('')||'<tr><td colspan="5">Aucun membre.</td></tr>';
    $('members-table').querySelectorAll('[data-member-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer ce membre ?'))return;const {error}=await sb.from('members').delete().eq('id',b.dataset.memberDelete);if(error)toast('Suppression impossible.',true);else{await audit('delete','members',b.dataset.memberDelete);toast('Membre supprimé.');loadMembers();}}));
  }
  $('member-search').addEventListener('input',renderMembers);

  // Attendance
  $('session-form').addEventListener('submit',async e=>{e.preventDefault();const row={title:formValue('session-title'),starts_at:new Date($('session-date').value).toISOString(),location:formValue('session-location')||null};const {data,error}=await sb.from('attendance_sessions').insert(row).select().single();if(error)return toast('Création de séance impossible.',true);e.target.reset();await audit('create','attendance_sessions',data.id,{title:row.title});toast('Séance créée.');loadAttendance();});
  $('attendance-form').addEventListener('submit',async e=>{e.preventDefault();const row={session_id:$('attendance-session').value,participant_name:formValue('attendance-name'),status:$('attendance-status').value,note:formValue('attendance-note')||null};const {error}=await sb.from('attendance_records').insert(row);if(error)return toast('Présence non enregistrée. Vérifiez que ce participant n’est pas déjà inscrit à cette séance.',true);e.target.reset();await audit('create','attendance_records',null,row);toast('Présence enregistrée.');loadAttendance();});
  async function loadAttendance(){
    const [s,r]=await Promise.all([sb.from('attendance_sessions').select('*').order('starts_at',{ascending:false}).limit(100),sb.from('attendance_records').select('*,attendance_sessions(title,starts_at)').order('created_at',{ascending:false}).limit(200)]);
    sessionsCache=s.data||[]; $('attendance-session').innerHTML=sessionsCache.map(x=>`<option value="${esc(x.id)}">${esc(x.title)} — ${date(x.starts_at)}</option>`).join('')||'<option value="">Aucune séance</option>';
    $('attendance-list').innerHTML=r.error?'<p class="muted">Lecture impossible.</p>':(r.data||[]).map(x=>`<div class="data-card"><div><h4>${esc(x.participant_name)}</h4><p>${esc(x.attendance_sessions?.title||'Séance')} · ${date(x.created_at)} · ${esc(x.note||'')}</p></div>${statusPill(x.status)}</div>`).join('')||'<p class="muted">Aucune présence enregistrée.</p>';
  }

  // Certificates
  $('certificate-date').value=new Date().toISOString().slice(0,10);
  $('certificate-form').addEventListener('submit',async e=>{e.preventDefault();const row={recipient_name:formValue('certificate-name'),course_title:formValue('certificate-course'),issued_at:$('certificate-date').value,signer_name:formValue('certificate-signer')||null};const {data,error}=await sb.from('certificates').insert(row).select().single();if(error)return toast('Impossible de créer le certificat.',true);await audit('issue','certificates',data.id,{recipient_name:row.recipient_name});e.target.reset();$('certificate-date').value=new Date().toISOString().slice(0,10);toast('Certificat créé.');loadCertificates();printCertificate(data);});
  async function loadCertificates(){const {data,error}=await sb.from('certificates').select('*').order('issued_at',{ascending:false}).limit(500);$('certificates-table').innerHTML=error?'<tr><td colspan="5">Lecture impossible.</td></tr>':(data||[]).map(x=>`<tr><td>${esc(x.certificate_number)}</td><td>${esc(x.recipient_name)}</td><td>${esc(x.course_title)}</td><td>${date(x.issued_at)}</td><td><button class="mini-btn" data-print-cert="${esc(x.id)}">Imprimer</button></td></tr>`).join('')||'<tr><td colspan="5">Aucun certificat.</td></tr>'; $('certificates-table').querySelectorAll('[data-print-cert]').forEach(b=>b.addEventListener('click',async()=>{const {data,error}=await sb.from('certificates').select('*').eq('id',b.dataset.printCert).single();if(error)return toast('Certificat introuvable.',true);printCertificate(data);}));}
  function printCertificate(x){
    const verify=`${location.origin}/verify-certificate.html?code=${encodeURIComponent(x.verification_code)}`;
    $('certificate-print').innerHTML=`<div class="certificate-sheet"><p class="eyebrow">ASSOCIATION DES ÉCLAIREURS ET ÉCLAIREUSES ÉVANGÉLIQUES DE CÔTE D’IVOIRE</p><h1>Certificat de participation</h1><p>La Division Abidjan IV certifie que</p><div class="recipient">${esc(x.recipient_name)}</div><p>a pris part à la formation</p><h2>${esc(x.course_title)}</h2><p>Délivré le ${new Date(x.issued_at).toLocaleDateString('fr-FR')}</p><p>Signataire : ${esc(x.signer_name||'Responsable habilité')}</p><p class="cert-number">Référence : ${esc(x.certificate_number)} · Vérification : ${esc(x.verification_code)}</p><div id="certificate-qr" class="qr"></div></div>`;
    $('certificate-print').classList.remove('hidden'); if(window.QRCode)new QRCode($('certificate-qr'),{text:verify,width:90,height:90}); window.print(); setTimeout(()=>$('certificate-print').classList.add('hidden'),500);
  }

  // News
  $('news-form').addEventListener('submit',async e=>{e.preventDefault();const row={title:formValue('news-title'),excerpt:formValue('news-excerpt')||null,content:formValue('news-content'),status:$('news-status').value,published_at:$('news-status').value==='published'?new Date().toISOString():null};const {data,error}=await sb.from('news').insert(row).select().single();if(error)return toast('Publication impossible.',true);e.target.reset();await audit('create','news',data.id,{title:row.title});toast('Actualité enregistrée.');loadNews();});
  async function loadNews(){const {data,error}=await sb.from('news').select('*').order('created_at',{ascending:false}).limit(200);$('news-list').innerHTML=error?'<p class="muted">Lecture impossible.</p>':(data||[]).map(x=>`<div class="data-card"><div><h4>${esc(x.title)} ${statusPill(x.status)}</h4><p>${esc(x.excerpt||'')} · ${date(x.created_at)}</p></div><button class="mini-btn danger" data-news-delete="${esc(x.id)}">Supprimer</button></div>`).join('')||'<p class="muted">Aucune actualité.</p>'; $('news-list').querySelectorAll('[data-news-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer cette actualité ?'))return;const {error}=await sb.from('news').delete().eq('id',b.dataset.newsDelete);if(error)toast('Suppression impossible.',true);else{await audit('delete','news',b.dataset.newsDelete);loadNews();}}));}

  // Events
  $('event-form').addEventListener('submit',async e=>{e.preventDefault();const start=new Date($('event-start').value);const end=$('event-end').value?new Date($('event-end').value):null;if(end&&end<start)return toast('La fin doit être après le début.',true);const row={title:formValue('event-title'),location:formValue('event-location')||null,starts_at:start.toISOString(),ends_at:end?end.toISOString():null,visibility:$('event-visibility').value,description:formValue('event-description')||null};const {data,error}=await sb.from('events').insert(row).select().single();if(error)return toast('Événement non enregistré.',true);e.target.reset();await audit('create','events',data.id,{title:row.title});toast('Événement ajouté.');loadEvents();});
  async function loadEvents(){const {data,error}=await sb.from('events').select('*').order('starts_at',{ascending:true}).limit(300);$('events-list').innerHTML=error?'<p class="muted">Lecture impossible.</p>':(data||[]).map(x=>`<div class="data-card"><div><h4>${esc(x.title)} ${statusPill(x.visibility)}</h4><p>${date(x.starts_at)} · ${esc(x.location||'Lieu à préciser')}</p><p>${esc(x.description||'')}</p></div><button class="mini-btn danger" data-event-delete="${esc(x.id)}">Supprimer</button></div>`).join('')||'<p class="muted">Aucun événement.</p>'; $('events-list').querySelectorAll('[data-event-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer cet événement ?'))return;const {error}=await sb.from('events').delete().eq('id',b.dataset.eventDelete);if(error)toast('Suppression impossible.',true);else{await audit('delete','events',b.dataset.eventDelete);loadEvents();}}));}

  // Documents
  $('document-form').addEventListener('submit',async e=>{e.preventDefault();const file=$('document-file').files[0];if(!file)return toast('Choisissez un fichier.',true);if(file.size>15*1024*1024)return toast('Fichier limité à 15 Mo.',true);const safeName=file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g,'_').slice(-100);const path=`${currentUser.id}/${Date.now()}_${crypto.randomUUID()}_${safeName}`;const upload=await sb.storage.from(DOCUMENT_BUCKET).upload(path,file,{upsert:false,contentType:file.type||'application/octet-stream'});if(upload.error)return toast('Téléversement impossible. Vérifiez le bucket et les droits.',true);const row={title:formValue('document-title'),category:formValue('document-category')||null,visibility:$('document-visibility').value,description:formValue('document-description')||null,file_path:path,file_name:file.name,mime_type:file.type||'application/octet-stream',file_size:file.size};const {data,error}=await sb.from('documents').insert(row).select().single();if(error){await sb.storage.from(DOCUMENT_BUCKET).remove([path]);return toast('Métadonnées non enregistrées.',true);}e.target.reset();await audit('upload','documents',data.id,{title:row.title});toast('Document ajouté.');loadDocuments();});
  async function loadDocuments(){const {data,error}=await sb.from('documents').select('*').order('created_at',{ascending:false}).limit(300);$('documents-list').innerHTML=error?'<p class="muted">Lecture impossible.</p>':(data||[]).map(x=>`<div class="data-card"><div><h4>${esc(x.title)} ${statusPill(x.visibility)}</h4><p>${esc(x.category||'Sans catégorie')} · ${esc(x.file_name||'Fichier')} · ${Math.ceil((x.file_size||0)/1024)} Ko</p><p>${esc(x.description||'')}</p></div><div class="table-actions"><button class="mini-btn" data-doc-open="${esc(x.id)}">Ouvrir</button><button class="mini-btn danger" data-doc-delete="${esc(x.id)}" data-path="${esc(x.file_path)}">Supprimer</button></div></div>`).join('')||'<p class="muted">Aucun document.</p>'; $('documents-list').querySelectorAll('[data-doc-open]').forEach(b=>b.addEventListener('click',async()=>{const x=(data||[]).find(d=>d.id===b.dataset.docOpen);const {data:link,error}=await sb.storage.from(DOCUMENT_BUCKET).createSignedUrl(x.file_path,180);if(error||!link?.signedUrl)return toast('Lien temporaire indisponible.',true);window.open(link.signedUrl,'_blank','noopener');})); $('documents-list').querySelectorAll('[data-doc-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer ce document ?'))return;const {error}=await sb.from('documents').delete().eq('id',b.dataset.docDelete);if(error)return toast('Suppression impossible.',true);await sb.storage.from(DOCUMENT_BUCKET).remove([b.dataset.path]);await audit('delete','documents',b.dataset.docDelete);loadDocuments();}));}

  // Ideas
  async function loadIdeas(){const {data,error}=await sb.from('recommandations').select('*').order('created_at',{ascending:false}).limit(2000);$('ideas-list').innerHTML=error?'<p class="muted">Lecture impossible. Vérifiez les permissions de lecture.</p>':(data||[]).map(x=>`<article class="data-card"><div><h4>${esc(x.nom||'Anonyme')} · ${date(x.created_at)}</h4><p>${esc([x.groupe,x.district].filter(Boolean).join(' · '))}</p><p><b>Fréquence :</b> ${esc(x.rencontres_frequence)} · <b>Écoute :</b> ${esc(x.ecoute_groupe)}</p><p><b>Formations :</b> ${esc((x.formations_interet||[]).join(', '))}</p><p><b>Difficultés :</b> ${esc((x.difficultes||[]).join(', '))}</p><p><b>Idée :</b> ${esc(x.idee_projet)}</p><p><b>Message :</b> ${esc(x.message_responsables||'—')}</p></div><button class="mini-btn danger" data-idea-delete="${esc(x.id)}">Supprimer</button></article>`).join('')||'<p class="muted">Aucune recommandation.</p>'; $('ideas-list').querySelectorAll('[data-idea-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer cette recommandation ?'))return;const {error}=await sb.from('recommandations').delete().eq('id',b.dataset.ideaDelete);if(error)toast('Suppression impossible.',true);else{await audit('delete','recommandations',b.dataset.ideaDelete);loadIdeas();}}));}

  // Roles
  $('role-form').addEventListener('submit',async e=>{e.preventDefault();const user_id=formValue('role-user-id');const role=$('role-name').value;if(!/^[0-9a-f-]{36}$/i.test(user_id))return toast('UUID utilisateur invalide.',true);const {error}=await sb.from('division_roles').upsert({user_id,role,assigned_by:currentUser.id},{onConflict:'user_id,role'});if(error)return toast('Attribution impossible. Vérifiez que l’utilisateur existe.',true);await audit('assign_role','division_roles',user_id,{role});toast('Rôle attribué.');loadRoles();});
  async function loadRoles(){const {data,error}=await sb.from('division_roles').select('*').order('created_at',{ascending:false}).limit(500);$('roles-list').innerHTML=error?'<p class="muted">Lecture impossible.</p>':(data||[]).map(x=>`<div class="data-card"><div><h4>${esc(roleLabels[x.role]||x.role)}</h4><p>Utilisateur : ${esc(x.user_id)}</p><p>Attribué le ${date(x.created_at)}</p></div><button class="mini-btn danger" data-role-delete="${esc(x.user_id)}" data-role="${esc(x.role)}">Retirer</button></div>`).join('')||'<p class="muted">Aucun rôle.</p>'; $('roles-list').querySelectorAll('[data-role-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Retirer ce rôle ?'))return;const {error}=await sb.from('division_roles').delete().eq('user_id',b.dataset.roleDelete).eq('role',b.dataset.role);if(error)toast('Retrait impossible.',true);else{await audit('revoke_role','division_roles',b.dataset.roleDelete,{role:b.dataset.role});loadRoles();}}));}

  // Audit
  async function loadAudit(){const {data,error}=await sb.from('audit_logs').select('*').order('created_at',{ascending:false}).limit(300);$('audit-table').innerHTML=error?'<tr><td colspan="5">Lecture impossible.</td></tr>':(data||[]).map(x=>`<tr><td>${date(x.created_at)}</td><td>${esc(x.actor_id||'—')}</td><td>${esc(x.action)}</td><td>${esc(x.entity)} · ${esc(x.record_id||'')}</td><td>${esc(JSON.stringify(x.details||{}))}</td></tr>`).join('')||'<tr><td colspan="5">Aucune activité enregistrée.</td></tr>';}

  // Start from current Supabase session. The auth state callback handles later changes.
  sb.auth.getSession().then(({data}) => updateSession(data.session));
})();
