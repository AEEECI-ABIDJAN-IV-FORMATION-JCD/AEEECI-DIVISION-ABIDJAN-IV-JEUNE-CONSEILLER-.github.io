(async () => {
  const el = document.getElementById('result');
  const code = new URLSearchParams(location.search).get('code');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  if (!code || !/^[0-9a-f-]{36}$/i.test(code)) { el.textContent = 'Code de vérification absent ou invalide.'; el.className = 'error'; return; }
  const client = window.supabase.createClient('https://bmscifiyotdwzlodppon.supabase.co', 'sb_publishable_GxnMdaCFGDJ-ZukpZlA-LQ_wcMymEkE');
  const { data, error } = await client.rpc('verify_division_certificate', { code });
  if (error || !data?.length) { el.textContent = 'Aucun certificat correspondant à ce code.'; el.className = 'error'; return; }
  const item = data[0];
  const rows = [
    ['Référence', item.certificate_number], ['Bénéficiaire', item.recipient_name],
    ['Formation', item.course_title], ['Date', new Date(item.issued_at).toLocaleDateString('fr-FR')],
    ['Statut', item.status === 'valid' ? 'Valide' : 'Révoqué']
  ];
  el.className = 'result';
  el.innerHTML = rows.map(([label, value]) => `<strong>${esc(label)} :</strong> ${esc(value)}`).join('<br>');
})();
