(() => {
  const URL='https://bmscifiyotdwzlodppon.supabase.co';
  const KEY='sb_publishable_GxnMdaCFGDJ-ZukpZlA-LQ_wcMymEkE';
  const sb=window.supabase.createClient(URL,KEY);
  const $=id=>document.getElementById(id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=v=>v?new Date(v).toLocaleString('fr-FR'):'Date à préciser';
  async function load(){
    const [n,e,d]=await Promise.all([
      sb.from('news').select('id,title,excerpt,content,published_at').eq('status','published').order('published_at',{ascending:false}).limit(30),
      sb.from('events').select('id,title,description,location,starts_at,ends_at').eq('visibility','public').gte('starts_at',new Date(Date.now()-86400000).toISOString()).order('starts_at').limit(30),
      sb.from('documents').select('id,title,description,category,file_path,file_name').eq('visibility','public').order('created_at',{ascending:false}).limit(50)
    ]);
    $('public-news').innerHTML=n.error?'<p class="empty">Les actualités ne sont pas disponibles.</p>':(n.data||[]).map(x=>`<article class="card"><p class="meta">${date(x.published_at)}</p><h3>${esc(x.title)}</h3><p>${esc(x.excerpt||x.content)}</p></article>`).join('')||'<p class="empty">Aucune actualité publiée.</p>';
    $('public-events').innerHTML=e.error?'<p class="empty">Le calendrier n’est pas disponible.</p>':(e.data||[]).map(x=>`<article class="card"><p class="meta">${date(x.starts_at)}</p><h3>${esc(x.title)}</h3><p>${esc(x.description||'')}</p><p class="meta">Lieu : ${esc(x.location||'À préciser')}</p></article>`).join('')||'<p class="empty">Aucune activité publique à venir.</p>';
    $('public-documents').innerHTML=d.error?'<p class="empty">Les documents ne sont pas disponibles.</p>':(d.data||[]).map(x=>`<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.description||x.category||'Document officiel')}</p><button class="btn" data-doc="${esc(x.id)}">Consulter le document</button></article>`).join('')||'<p class="empty">Aucun document public.</p>';
    $('public-documents').querySelectorAll('[data-doc]').forEach(b=>b.addEventListener('click',async()=>{const x=(d.data||[]).find(y=>y.id===b.dataset.doc);const {data,error}=await sb.storage.from('division-documents').createSignedUrl(x.file_path,180);if(error||!data?.signedUrl)return alert('Document temporairement indisponible.');window.open(data.signedUrl,'_blank','noopener');}));
  }
  load();
})();
