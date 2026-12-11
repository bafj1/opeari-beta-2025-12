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
// Names come from a public form; never interpolate them raw into
// the confirmation HTML.
const escapeEmailHtml = (str) => String(str)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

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
    // Parent confirmation (2026-12-10): role comes
    // from the claimed row, not the caller, so the family version
    // and its one referral ask can never be aimed by a payload.
    let signupRole = '';
    try {
      const { data: signupRow, error: signupRowError } = await supabase
        .from('waitlist')
        .select('looking_for, hear_about_us, hear_about_us_detail, role')
        .eq('id', claimed[0].id)
        .single();
      if (!signupRowError && signupRow) {
        needsCareLabel = lookingForLabel(signupRow.looking_for);
        signupSource = clean(signupRow.hear_about_us) || referralSource;
        signupDetail = clean(signupRow.hear_about_us_detail);
        signupRole = clean(signupRow.role);
      }
    } catch (e) {
      console.error('send-waitlist-confirmation: signup detail read failed (defaults kept):', e);
    }
    const platformLabel = platformLabelFor(signupSource, signupDetail);

    const isParent = signupRole === 'family' || signupRole === 'both';
    // Thanks vs ask is decided by a stored, live referral record,
    // never by connection_type alone (verifier, 2026-12-10): a
    // ticked "I'd love to recommend" box is only stated intent
    // until a name + reachable contact are stored, while the
    // referral-first opt-in row and a garnish-retry signup carry
    // no connection_type at all despite a real referral. So every
    // parent row is checked; expired records do not count.
    // Best-effort: a failed read leaves the ask in place.
    let alreadyReferred = false;
    if (isParent) {
      try {
        const { count, error: referralError } = await supabase
          .from('pending_referrals')
          .select('id', { count: 'exact', head: true })
          .eq('referrer_email', email.toLowerCase())
          .in('status', ['pending', 'attached', 'converted']);
        if (!referralError && count > 0) alreadyReferred = true;
      } catch (e) {
        console.error('send-waitlist-confirmation: referral read failed (ask kept):', e);
      }
    }

    // Breada (2026-12-10): the member confirmation comes from
    // hello@, replies go to the monitored support@ mailbox — never
    // a personal address. The operator copy below keeps support@
    // as its sender; its recipient is internal only.
    const USER_SENDER_EMAIL = 'Opeari <hello@opeari.com>';
    const SENDER_EMAIL = 'Opeari Support <support@opeari.com>';
    const ADMIN_EMAIL = 'breada@opeari.com';

    // Family/both get the parent version: warm opening, what
    // happens next, then a small optional referral note. It re-asks nothing the
    // form just collected (timeline, care interests, village
    // step). Caregivers — and any row whose role could not be
    // read — keep the previous confirmation unchanged.
    // Spanish parent strings are new and pending native review.
    const safeFirstName = escapeEmailHtml(firstName);
    // Breada (2026-12-10, on seeing the render): "isn't the whole
    // point for parents to find caregivers?" Yes. Their goal leads,
    // what happens next comes before any ask, and the referral is a
    // small optional note at the end — never homework, never a
    // condition, and no availability or timeline is promised.
    const referralBlock = !isParent ? '' : alreadyReferred
      ? `<div style="margin: 28px 0 0 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 8px 0; font-size: 15px; font-weight: 600;">${es ? 'Las buenas peras conocen a buenas peras.' : 'Good pears know good pears.'}</h3>
         <p style="color: #48735e; font-size: 14px; line-height: 1.7; margin: 0;">${es
           ? 'Gracias por recomendar ya a una persona cuidadora: nos ayuda a construir la comunidad.'
           : 'Thank you for already recommending a caregiver — it helps us build the village.'}</p>
      </div>`
      : `<div style="margin: 28px 0 0 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 8px 0; font-size: 15px; font-weight: 600;">${es ? 'Las buenas peras conocen a buenas peras.' : 'Good pears know good pears.'}</h3>
         <p style="color: #48735e; font-size: 14px; line-height: 1.7; margin: 0 0 14px 0;">${es
           ? '¿Conoces a una persona cuidadora maravillosa? Con su permiso, ayuda a que su buen trabajo llegue a otra familia local. No necesitas ser un miembro aprobado para hacer una recomendación.'
           : 'Know a wonderful caregiver? With their permission, help their good work reach another local family. You don’t need to be an approved member to make a referral.'}</p>
         <a href="https://opeari.com/refer-a-caretaker" style="display: inline-block; padding: 9px 18px; background: #fffaf5; color: #1e6b4e; border: 1px solid #8bd7c7; text-decoration: none; border-radius: 999px; font-size: 14px; font-weight: 700;">${es ? 'Recomendar a una persona cuidadora' : 'Refer a caregiver'}</a>
      </div>`;
    // Approval mechanics (temporary password, sign-in) belong in
    // the approval email, not the parent confirmation below.
    // Caregivers/unknown rows keep their previous next steps.
    const nextStepsBody = es
        ? `<ul style="color: #48735e; font-size: 15px; line-height: 1.8; margin: 0; padding-left: 20px;">
           <li>Revisamos cada solicitud en persona antes de aprobarla</li>
           <li>Cuando tu cuenta sea aprobada, este correo recibirá un mensaje de bienvenida con una contraseña temporal y el enlace para entrar</li>
           <li>Entra, cambia tu contraseña en Ajustes, y listo.</li>
         </ul>`
        : `<ul style="color: #48735e; font-size: 15px; line-height: 1.8; margin: 0; padding-left: 20px;">
           <li>We review every request personally</li>
           <li>When you're approved, this email address gets a welcome email with a temporary password and a sign-in link</li>
           <li>Sign in, change your password in Settings, and you're in.</li>
         </ul>`;

    // Parent copy approved by Breada 2026-12-10 ("ship the email
    // as is"). No waitlist number, no extra asks. The conditional
    // referralBlock above swaps in thanks when a live referral is
    // already stored. Spanish twin pending native review.
    const para = 'color: #2d3748; font-size: 16px; line-height: 1.7; margin: 0 0 18px 0;';
    const parentBody = es
      ? `<p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">¡Hola${safeFirstName ? `, ${safeFirstName}` : ''}!</p>
      <p style="${para}">¡Muchas gracias por unirte a la lista de espera de Opeari! Nos emociona mucho estar construyendo nuestra comunidad fundadora de familias y personas cuidadoras de South Bay.</p>
      <p style="${para}">Encontrar un cuidado infantil maravilloso no debería depender de la suerte, de buscar sin parar ni de conocer a la persona adecuada. Estamos construyendo una manera diferente de encontrar cuidado, basada en las relaciones locales y las recomendaciones personales.</p>
      <p style="${para} font-weight: 700; color: #1e6b4e;">¡Ya estás oficialmente en la lista de espera!</p>
      <p style="${para}">Recibimos tu solicitud y las preferencias de cuidado infantil que compartiste.</p>
      <h3 style="color: #1e6b4e; margin: 24px 0 12px 0; font-size: 16px; font-weight: 600;">¿Qué sigue?</h3>
      <p style="${para}">Estamos revisando cada solicitud en persona y seleccionando con cuidado a nuestras familias y personas cuidadoras fundadoras. Estamos empezando poco a poco, así que todavía no podemos prometer tiempos ni una conexión.</p>
      <p style="${para}">Si ya tienes una persona cuidadora que conoces y quieres mucho, ¡nos encantaría saber de ti! Estamos invitando primero a un grupo pequeño de familias fundadoras a probar Opeari con las personas cuidadoras que ya tienen.</p>
      <p style="${para}">Si buscas hacer nuevas conexiones de cuidado infantil, te mantendremos al tanto a medida que crezca nuestra red local.</p>
      <p style="${para}">Mientras tanto, si tus necesidades de cuidado infantil cambian o quieres contarnos un poco más sobre tu familia, solo responde a este correo. ¡Nos encantaría saber de ti!</p>
      ${referralBlock}
      <p style="${para} margin-top: 28px;">Toda familia necesita una comunidad. Nos alegra mucho que estés construyendo la tuya con nosotros.</p>
      <p style="${para}">Con cariño,<br>El equipo de Opeari</p>`
      : `<p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">Hey ${safeFirstName || 'Neighbor'}!</p>
      <p style="${para}">Thank you so much for joining the Opeari waitlist! We’re so excited to be building our founding community of South Bay families and caregivers.</p>
      <p style="${para}">Finding wonderful childcare shouldn’t come down to luck, endless scrolling or knowing the right person. We’re building a different way to find care, rooted in local relationships and personal recommendations.</p>
      <p style="${para} font-weight: 700; color: #1e6b4e;">You’re officially on the waitlist!</p>
      <p style="${para}">We’ve received your request and the childcare preferences you’ve shared.</p>
      <h3 style="color: #1e6b4e; margin: 24px 0 12px 0; font-size: 16px; font-weight: 600;">What happens next?</h3>
      <p style="${para}">We’re personally reviewing each request and thoughtfully selecting our founding families and caregivers. We’re starting small, so we can’t promise timing or a match yet.</p>
      <p style="${para}">If you already have a caregiver you know and love, we’d love to hear from you! We’re inviting a small group of founding families to experience Opeari with their existing caregivers first.</p>
      <p style="${para}">If you’re looking to make new childcare connections, we’ll keep you updated as our local network grows.</p>
      <p style="${para}">In the meantime, if your childcare needs change or you’d like to tell us a little more about your family, simply reply to this email. We’d love to hear from you!</p>
      ${referralBlock}
      <p style="${para} margin-top: 28px;">Every family needs a village. We’re so glad you’re building yours with us.</p>
      <p style="${para}">Warmly,<br>The Opeari Team</p>`;
    const parentHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: #fffaf5; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: #1e6b4e; padding: 28px 30px; text-align: center; border-radius: 16px 16px 0 0;">
      <div style="color: #fffaf5; font-size: 28px; font-weight: 700;">Opeari</div>
    </div>
    <div style="background: white; padding: 40px 30px; border-left: 2px solid #8bd7c7; border-right: 2px solid #8bd7c7; border-bottom: 2px solid #8bd7c7; border-radius: 0 0 16px 16px;">
      ${parentBody}
    </div>
  </div>
</body>
</html>`;

    const results = {};

    // 1. Send RICH User Confirmation
    try {
      const userEmail = await resend.emails.send({
        from: USER_SENDER_EMAIL,
        replyTo: 'support@opeari.com',
        to: email,
        subject: isParent
          ? (es ? "¡Ya estás en la lista! Tu comunidad empieza aquí." : "You’re on the list! Your village starts here.")
          : (es ? "Ya estás en la lista de espera de Opeari" : "You're on the Opeari waitlist"),
        html: isParent ? parentHtml : es ? `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: #f8fdf8; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #e8f4ec 0%, #d4e8dc 100%); padding: 40px 30px; text-align: center; border-radius: 16px 16px 0 0; border: 2px solid #8bd7c7; border-bottom: none;">
      <h1 style="color: #1e6b4e; margin: 0; font-size: 28px; font-weight: 700;">${isParent ? 'Ya estás en la lista.' : 'Te damos la bienvenida a Opeari'}</h1>
      <p style="color: #5a8a72; font-size: 16px; margin: 10px 0 0 0;">${isParent ? 'Estamos trabajando para ayudarte a encontrar cuidado local de confianza.' : 'Gracias por pedir tu invitación.'}</p>
    </div>
    <div style="background: white; padding: 40px 30px; border-left: 2px solid #8bd7c7; border-right: 2px solid #8bd7c7;">
      <p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">${safeFirstName ? `Hola, ${safeFirstName}:` : 'Hola:'}</p>
      <p style="color: #2d3748; font-size: 16px; line-height: 1.7; margin: 0 0 24px 0;">
        Gracias por pedir tu invitación. Opeari ayuda a las familias a coordinar el cuidado con niñeras que ya conocen y en las que confían: el plan, las novedades y el resumen, todo en un solo lugar.
      </p>
      <div style="background: #f0faf4; padding: 20px 24px; border-radius: 12px; text-align: center; margin: 24px 0; border: 1px solid #d4e8dc;">
        <div style="color: #1e6b4e; font-size: 17px; font-weight: 700;">
          ${isParent ? 'Guardamos tu solicitud y las preferencias que compartiste.' : 'Guardamos tu solicitud.'}
        </div>
      </div>
      <div style="background: #f8fdf8; border: 2px solid #d4e8dc; border-radius: 12px; padding: 24px; margin: 24px 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 16px 0; font-size: 16px; font-weight: 600;">¿Qué sigue?</h3>
         ${nextStepsBody}
      </div>
      ${referralBlock}
    </div>
    <div style="background: #f0faf4; padding: 30px; text-align: center; border-radius: 0 0 16px 16px; border: 2px solid #8bd7c7; border-top: none;">
      <p style="color: #1e6b4e; font-size: 16px; margin: 0; font-weight: 600;">${isParent ? 'Gracias por ser parte de nuestra comunidad en crecimiento.' : 'Te damos la bienvenida a la comunidad'}</p>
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
      <h1 style="color: #1e6b4e; margin: 0; font-size: 28px; font-weight: 700;">${isParent ? "You're on the list!" : 'Welcome to Opeari!'}</h1>
      <p style="color: #5a8a72; font-size: 16px; margin: 10px 0 0 0;">${isParent ? "We're working to help you find trusted local care." : 'Thanks for requesting an invite.'}</p>
    </div>
    
    <!-- Body -->
    <div style="background: white; padding: 40px 30px; border-left: 2px solid #8bd7c7; border-right: 2px solid #8bd7c7;">
      <p style="color: #1e6b4e; font-size: 18px; margin: 0 0 20px 0; font-weight: 600;">Hey ${safeFirstName || 'Neighbor'}!</p>
      
      <p style="color: #2d3748; font-size: 16px; line-height: 1.7; margin: 0 0 24px 0;">
        Thanks for requesting an invite. Opeari helps families coordinate care with sitters they already know and trust — the plan, the updates, and the summary, all in one place.
      </p>
      
      <div style="background: #f0faf4; padding: 20px 24px; border-radius: 12px; text-align: center; margin: 24px 0; border: 1px solid #d4e8dc;">
        <div style="color: #1e6b4e; font-size: 17px; font-weight: 700;">
          ${isParent ? 'We&rsquo;ve saved your request and the preferences you shared.' : 'We&rsquo;ve saved your request.'}
        </div>
      </div>
      
    
      <!-- Next Steps -->
      <div style="background: #f8fdf8; border: 2px solid #d4e8dc; border-radius: 12px; padding: 24px; margin: 24px 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 16px 0; font-size: 16px; font-weight: 600;">What happens next?</h3>
         ${nextStepsBody}
      </div>
      ${referralBlock}
    </div>
    
    <!-- Footer -->
    <div style="background: #f0faf4; padding: 30px; text-align: center; border-radius: 0 0 16px 16px; border: 2px solid #8bd7c7; border-top: none;">
      <p style="color: #1e6b4e; font-size: 16px; margin: 0; font-weight: 600;">${isParent ? 'Thank you for being part of our growing village.' : 'Welcome to the village!'}</p>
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
