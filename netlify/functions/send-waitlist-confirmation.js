import { Resend } from 'resend'; // Converted to CJS
import { createClient } from '@supabase/supabase-js';

const resendApiKey = process.env.RESEND_API_KEY
const resend = new Resend(resendApiKey)

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

// Helper: Clean strings
const clean = (str) => (str ? str.trim() : '');

// Admin-copy labels (2026-12-09): the stored waitlist values behind
// the two new rows in the operator notification — when the signup
// needs care, and (for social signups) which platform. Plain words
// the operator can read at a glance; the stored row stays the truth.
const LOOKING_FOR_LABELS = {
  asap: 'ASAP',
  '1-3months': 'In 1–3 months',
  '3-6months': 'In 3–6 months',
  exploring: 'Just exploring'
};
const lookingForLabel = (value) => {
  const v = clean(value);
  if (!v) return 'Not specified';
  return LOOKING_FOR_LABELS[v] || v;
};

// The Platform row exists only for social signups. Two storage
// shapes are read: rows today store 'social_media' in hear_about_us
// with the platform in hear_about_us_detail; the in-flight source
// split stores the platform in hear_about_us itself. Read both —
// a null result means: omit the row.
const SOURCE_PLATFORM_LABELS = {
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook'
};
const DETAIL_PLATFORM_LABELS = {
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  nextdoor: 'Nextdoor',
  other: 'Other'
};
// Connection step (#119) reader: the operator copy is the only
// place this renders — never the signup's own confirmation.
// The named person is free text from a public form, so it is
// HTML-escaped here. needs_personal_review wins if it ever
// disagrees with the type; null is "not recorded", because a
// skipped step and a garnish-retry drop look identical.
const escapeHtml = (str) => String(str)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const connectionLabelFor = (row) => {
  if (!row) return 'Not recorded';
  if (row.needs_personal_review || row.connection_type === 'no_connection_yet') {
    return 'Needs personal review — no connection stated on that form';
  }
  if (row.connection_type === 'known_by_member') {
    const name = clean(row.connection_person_name);
    return name
      ? `Named ${escapeHtml(name)} as a connection (stated only; this field alone is not a verified referral)`
      : 'Stated a connection, no name given (stated only)';
  }
  if (row.connection_type === 'referring_caretaker') {
    return 'Referring a caretaker (stated intent; a referral record exists only if name + contact were given and stored)';
  }
  if (row.connection_type) return escapeHtml(row.connection_type);
  return 'Not recorded';
};

const platformLabelFor = (source, detail) => {
  const s = clean(source);
  if (SOURCE_PLATFORM_LABELS[s]) return SOURCE_PLATFORM_LABELS[s];
  if (s === 'social_media') {
    const d = clean(detail);
    if (!d) return 'Not specified';
    return DETAIL_PLATFORM_LABELS[d] || d;
  }
  return null;
};

export const handler = async (event) => {
  // 1. Handle OPTIONS
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: 'Method not allowed'
    };
  }

  try {
    const data = JSON.parse(event.body);

    // Extract fields
    const email = clean(data.email);
    const firstName = clean(data.firstName);
    const lastName = clean(data.lastName);
    const zipCode = clean(data.zipCode);
    const userType = clean(data.userType);
    // Fix pass: travel interest rides along for the admin copy —
    // the demand-by-ZIP signal. Display only; the row is truth.
    const travelInterest = data.travelInterest === true;
    const travelZip = clean(data.travelZip);

    // Position handling: allow 0, handle undefined
    let position = data.position;
    if (position === undefined || position === null) {
      position = 'Unknown'; // Frontend didn't send it
    }

    // Build #9: the language the person chose on the waitlist form —
    // the confirmation renders in it. The admin email stays English.
    const language = clean(data.language);
    const es = language === 'es';

    const referralSource = clean(data.referralSource);
    // Source detail (2026-12-08): the Facebook group name or the
    // Other free text, when the signup gave one — the admin copy
    // is where Breada reads attribution, so it rides along here.
    const referralDetail = clean(data.referralDetail);
    const referralName = clean(data.referralName);
    const childcareChallenge = clean(data.childcareChallenge);

    if (!email) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ ok: false, error: 'Email is required' })
      };
    }

    // Fix pass gate (Round 5 B-F3): this endpoint used to mail ANY
    // caller-supplied address — branded spam to arbitrary inboxes,
    // plus an admin-copy flood. Now the send must be claimed
    // against a real waitlist row: same email, created in the last
    // 30 minutes, and never confirmed before. The claim is the
    // update itself (confirmation_emailed_at), so a replay, a
    // stale row, or an address that never signed up gets nothing —
    // no user email, no admin copy. Fails closed on any error.
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
      console.error('send-waitlist-confirmation: missing Supabase env vars; refusing to send.');
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ ok: false, emailSent: false, error: 'Configuration error' })
      };
    }
    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const claimSince = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: claimed, error: claimError } = await supabase
      .from('waitlist')
      .update({ confirmation_emailed_at: new Date().toISOString() })
      .eq('email', email.toLowerCase())
      .is('confirmation_emailed_at', null)
      .gte('created_at', claimSince)
      .select('id');
    if (claimError) {
      console.error('send-waitlist-confirmation: claim failed; refusing to send:', claimError);
      return {
        statusCode: 503,
        headers,
        body: JSON.stringify({ ok: false, emailSent: false, error: 'Confirmation unavailable' })
      };
    }
    if (!claimed || claimed.length === 0) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ ok: false, emailSent: false, error: 'No recent waitlist signup for that email' })
      };
    }

    // Admin-copy detail (2026-12-09): when this signup needs care,
    // and which platform brought them, read from the claimed row
    // itself — the row is truth, not the caller's payload.
    // Best-effort and display-only: any failure leaves the defaults
    // below and both emails still send; the claim gate is untouched.
    let needsCareLabel = 'Not specified';
    let signupSource = referralSource;
    let signupDetail = '';
    try {
      const { data: signupRow, error: signupRowError } = await supabase
        .from('waitlist')
        .select('looking_for, hear_about_us, hear_about_us_detail')
        .eq('id', claimed[0].id)
        .single();
      if (!signupRowError && signupRow) {
        needsCareLabel = lookingForLabel(signupRow.looking_for);
        signupSource = clean(signupRow.hear_about_us) || referralSource;
        signupDetail = clean(signupRow.hear_about_us_detail);
      }
    } catch (e) {
      console.error('send-waitlist-confirmation: signup detail read failed (admin copy only):', e);
    }
    const platformLabel = platformLabelFor(signupSource, signupDetail);

    // #119 connection fields, read from the claimed row in their
    // OWN best-effort query: a database without migration
    // 20261208040000 loses only this row, never the #123 detail
    // above and never either email. Row truth, not the payload —
    // the caller cannot inject a connection claim into the
    // operator copy.
    let connectionLabel = 'Not recorded';
    try {
      const { data: connRow, error: connError } = await supabase
        .from('waitlist')
        .select('connection_type, connection_person_name, needs_personal_review')
        .eq('id', claimed[0].id)
        .single();
      if (!connError && connRow) connectionLabel = connectionLabelFor(connRow);
    } catch (e) {
      console.error('send-waitlist-confirmation: connection read failed (admin copy only):', e);
    }

    const SENDER_EMAIL = 'Opeari Support <support@opeari.com>';
    const ADMIN_EMAIL = 'breada@opeari.com';

    const results = {};

    // 1. Send RICH User Confirmation
    try {
      const userEmail = await resend.emails.send({
        from: SENDER_EMAIL,
        replyTo: 'breada@opeari.com',
        to: email,
        subject: es ? "Ya estás en la lista de espera de Opeari" : "You're on the Opeari waitlist",
        html: es ? `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: #f8fdf8; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #e8f4ec 0%, #d4e8dc 100%); padding: 40px 30px; text-align: center; border-radius: 16px 16px 0 0; border: 2px solid #8bd7c7; border-bottom: none;">
      <h1 style="color: #1e6b4e; margin: 0; font-size: 28px; font-weight: 700;">Te damos la bienvenida a Opeari</h1>
      <p style="color: #5a8a72; font-size: 16px; margin: 10px 0 0 0;">Gracias por pedir tu invitación.</p>
    </div>
    <div style="background: white; padding: 40px 30px; border-left: 2px solid #8bd7c7; border-right: 2px solid #8bd7c7;">
      <p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">${firstName ? `Hola, ${firstName}:` : 'Hola:'}</p>
      <p style="color: #2d3748; font-size: 16px; line-height: 1.7; margin: 0 0 24px 0;">
        Gracias por pedir tu invitación. Opeari ayuda a las familias a coordinar el cuidado con niñeras que ya conocen y en las que confían: el plan, las novedades y el resumen, todo en un solo lugar.
      </p>
      <div style="background: #f0faf4; padding: 20px 24px; border-radius: 12px; text-align: center; margin: 24px 0; border: 1px solid #d4e8dc;">
        <div style="color: #1e6b4e; font-size: 17px; font-weight: 700;">
          Guardamos tu solicitud.
        </div>
      </div>
      <div style="background: #f8fdf8; border: 2px solid #d4e8dc; border-radius: 12px; padding: 24px; margin: 24px 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 16px 0; font-size: 16px; font-weight: 600;">¿Qué sigue?</h3>
         <ul style="color: #48735e; font-size: 15px; line-height: 1.8; margin: 0; padding-left: 20px;">
           <li>Revisamos cada solicitud en persona antes de aprobarla</li>
           <li>Cuando tu cuenta sea aprobada, este correo recibirá un mensaje de bienvenida con una contraseña temporal y el enlace para entrar</li>
           <li>Entra, cambia tu contraseña en Ajustes, y listo.</li>
         </ul>
      </div>
    </div>
    <div style="background: #f0faf4; padding: 30px; text-align: center; border-radius: 0 0 16px 16px; border: 2px solid #8bd7c7; border-top: none;">
      <p style="color: #1e6b4e; font-size: 16px; margin: 0; font-weight: 600;">Te damos la bienvenida a la comunidad</p>
      <p style="color: #5a8a72; font-size: 14px; margin: 8px 0 0 0;">El equipo de Opeari</p>
    </div>
  </div>
</body>
</html>` : `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: #f8fdf8; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    
    <!-- Header -->
    <div style="background: linear-gradient(135deg, #e8f4ec 0%, #d4e8dc 100%); padding: 40px 30px; text-align: center; border-radius: 16px 16px 0 0; border: 2px solid #8bd7c7; border-bottom: none;">
      <h1 style="color: #1e6b4e; margin: 0; font-size: 28px; font-weight: 700;">Welcome to Opeari!</h1>
      <p style="color: #5a8a72; font-size: 16px; margin: 10px 0 0 0;">Thanks for requesting an invite.</p>
    </div>
    
    <!-- Body -->
    <div style="background: white; padding: 40px 30px; border-left: 2px solid #8bd7c7; border-right: 2px solid #8bd7c7;">
      <p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">Hey ${firstName || 'Neighbor'}!</p>
      
      <p style="color: #2d3748; font-size: 16px; line-height: 1.7; margin: 0 0 24px 0;">
        Thanks for requesting an invite. Opeari helps families coordinate care with sitters they already know and trust — the plan, the updates, and the summary, all in one place.
      </p>
      
      <div style="background: #f0faf4; padding: 20px 24px; border-radius: 12px; text-align: center; margin: 24px 0; border: 1px solid #d4e8dc;">
        <div style="color: #1e6b4e; font-size: 17px; font-weight: 700;">
          We&rsquo;ve saved your request.
        </div>
      </div>
      
    
      <!-- Next Steps -->
      <div style="background: #f8fdf8; border: 2px solid #d4e8dc; border-radius: 12px; padding: 24px; margin: 24px 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 16px 0; font-size: 16px; font-weight: 600;">What happens next?</h3>
         <ul style="color: #48735e; font-size: 15px; line-height: 1.8; margin: 0; padding-left: 20px;">
           <li>We review every request personally</li>
           <li>When you're approved, this email address gets a welcome email with a temporary password and a sign-in link</li>
           <li>Sign in, change your password in Settings, and you're in.</li>
         </ul>
      </div>
    </div>
    
    <!-- Footer -->
    <div style="background: #f0faf4; padding: 30px; text-align: center; border-radius: 0 0 16px 16px; border: 2px solid #8bd7c7; border-top: none;">
      <p style="color: #1e6b4e; font-size: 16px; margin: 0; font-weight: 600;">Welcome to the village!</p>
      <p style="color: #5a8a72; font-size: 14px; margin: 8px 0 0 0;">The Opeari Team</p>
    </div>
    
  </div>
</body>
</html>
          `
      });
      results.userEmail = userEmail;
    } catch (e) {
      console.error('Failed to send user email:', e);
      results.userEmailError = e.message;
    }

    // 2. Send Admin Notification
    try {
      const adminEmail = await resend.emails.send({
        from: SENDER_EMAIL,
        to: ADMIN_EMAIL,
        subject: `New Waitlist: ${firstName} (${email})`,
        html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
              <div style="background: #1e6b4e; color: white; padding: 20px; text-align: center;">
                <h1 style="margin: 0;">New Waitlist Signup</h1>
              </div>
              <div style="background: white; padding: 30px; border: 1px solid #ddd;">
                <h2 style="color: #1e6b4e; margin-top: 0;">User Details</h2>
                <table style="width: 100%; border-collapse: collapse;">
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Name:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${firstName} ${lastName}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Email:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${email}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Zip Code:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${zipCode || 'Not provided'}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Type:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${userType || 'Not provided'}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Position:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">#${position}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Needs care:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${needsCareLabel}</td></tr>
                  ${platformLabel ? `<tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Platform:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${platformLabel}</td></tr>` : ''}
                   <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Intent/Challenge:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${childcareChallenge || 'Not provided'}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Referral:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${referralSource || 'None'} ${referralName ? `(${referralName})` : ''} ${referralDetail ? `— ${referralDetail}` : ''}</td></tr>
                  <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Connection:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">${connectionLabel}</td></tr>
                  ${travelInterest ? `<tr><td style="padding: 8px 0; border-bottom: 1px solid #eee;"><strong>Travel:</strong></td><td style="padding: 8px 0; border-bottom: 1px solid #eee;">Would use Opeari while traveling — ZIP ${travelZip || 'not given'}</td></tr>` : ''}
                </table>
                <p style="margin-top: 20px;">
                    <a href="https://supabase.com/dashboard/project/ycrxnejxvdghseygrnve/editor/28596" style="display: inline-block; padding: 10px 20px; background: #1e6b4e; color: white; text-decoration: none; border-radius: 4px;">View in Supabase</a>
                </p>
              </div>
            </div>
          `
      });
      results.adminEmail = adminEmail;
    } catch (e) {
      console.error('Failed to send admin email:', e);
      results.adminEmailError = e.message;
    }

    // Return Success
    const anySuccess = results.userEmail?.data || results.adminEmail?.data;
    const errors = [results.userEmailError, results.adminEmailError].filter(Boolean);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        ok: !!anySuccess,
        // Return 'emailSent' (for legacy frontend check) AND 'message'
        emailSent: !!results.userEmail?.data,
        message: anySuccess ? 'Emails processed' : 'Failed to send emails',
        error: errors.length > 0 ? errors.join('; ') : undefined // Flatten errors to string for frontend logs
      })
    };

  } catch (err) {
    console.error('Function Error:', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        ok: false,
        emailSent: false,
        error: err.message
      })
    };
  }
};
