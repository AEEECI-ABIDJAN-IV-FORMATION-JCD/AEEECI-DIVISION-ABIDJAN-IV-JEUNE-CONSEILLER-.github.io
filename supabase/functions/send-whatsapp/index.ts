import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Authentication required' }, 401);

  const authClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: authData, error: authError } = await authClient.auth.getUser();
  if (authError || !authData.user) return json({ error: 'Invalid session' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roles, error: roleError } = await admin.from('division_roles').select('role').eq('user_id', authData.user.id);
  const permitted = (roles || []).some((r) => ['super_admin', 'administrator', 'secretary', 'treasurer', 'training_manager'].includes(r.role));
  if (roleError || !permitted) return json({ error: 'Forbidden' }, 403);

  const accessToken = Deno.env.get('WHATSAPP_TOKEN');
  const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  const apiVersion = Deno.env.get('WHATSAPP_API_VERSION') || 'v21.0';
  const templateName = Deno.env.get('WHATSAPP_TEMPLATE_NAME');
  const templateLanguage = Deno.env.get('WHATSAPP_TEMPLATE_LANGUAGE') || 'fr';
  if (!accessToken || !phoneNumberId || !templateName) {
    return json({ error: 'Configure WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and an approved WHATSAPP_TEMPLATE_NAME.' }, 503);
  }

  let limit = 15;
  try { const body = await req.json(); limit = Math.max(1, Math.min(Number(body?.limit) || 15, 30)); } catch { /* default limit */ }

  const { data: pending, error: listError } = await admin.from('notifications_queue')
    .select('id,recipient_phone,message,notification_type,attempts')
    .eq('status', 'pending').lte('scheduled_at', new Date().toISOString())
    .order('created_at', { ascending: true }).limit(limit);
  if (listError) return json({ error: 'Could not read notification queue' }, 500);

  let sent = 0;
  let failed = 0;
  for (const item of pending || []) {
    // Claim each row atomically to reduce duplicate sends during concurrent invocations.
    const { data: claimed, error: claimError } = await admin.from('notifications_queue')
      .update({ status: 'processing', attempts: Number(item.attempts || 0) + 1 })
      .eq('id', item.id).eq('status', 'pending').select('id').maybeSingle();
    if (claimError || !claimed) continue;

    const phone = String(item.recipient_phone || '').replace(/\D/g, '');
    try {
      if (phone.length < 8 || phone.length > 15) throw new Error('Invalid recipient phone number');
      const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: phone,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: [{ type: 'body', parameters: [{ type: 'text', text: String(item.message).slice(0, 1024) }] }],
          },
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message || `WhatsApp API error ${response.status}`);
      await admin.from('notifications_queue').update({
        status: 'sent', sent_at: new Date().toISOString(),
        provider_message_id: result?.messages?.[0]?.id || null, last_error: null,
      }).eq('id', item.id);
      sent++;
    } catch (error) {
      await admin.from('notifications_queue').update({
        status: 'failed', last_error: String(error).slice(0, 1000),
      }).eq('id', item.id);
      failed++;
    }
  }
  return json({ sent, failed, examined: pending?.length || 0 });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
