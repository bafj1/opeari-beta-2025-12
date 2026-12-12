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
         <h3 style="color: #1e6b4e; margin: 0 0 8px 0; font-family: 'Comfortaa', 'Trebuchet MS', 'Segoe UI', sans-serif; font-size: 19px; font-weight: 700;">${es ? 'Las buenas peras conocen a buenas peras.' : 'Good pears know good pears.'}</h3>
         <p style="color: #48735e; font-size: 14px; line-height: 1.7; margin: 0;">${es
           ? 'Gracias por recomendar ya a una persona cuidadora: nos ayuda a construir la comunidad.'
           : 'Thank you for already recommending a caregiver — it helps us build the village.'}</p>
      </div>`
      : `<div style="margin: 28px 0 0 0;">
         <h3 style="color: #1e6b4e; margin: 0 0 8px 0; font-family: 'Comfortaa', 'Trebuchet MS', 'Segoe UI', sans-serif; font-size: 19px; font-weight: 700;">${es ? 'Las buenas peras conocen a buenas peras.' : 'Good pears know good pears.'}</h3>
         <p style="color: #48735e; font-size: 14px; line-height: 1.7; margin: 0 0 14px 0;">${es
           ? '¿Conoces a una persona cuidadora maravillosa? Con su permiso, ayuda a que su buen trabajo llegue a otra familia local. Las recomendaciones siempre son bienvenidas, incluso antes de que seas miembro.'
           : 'Know a wonderful caregiver? With their permission, help their good work reach another local family. Referrals are always welcome, even before you become a member.'}</p>
         <a href="https://opeari.com/refer-a-caretaker" style="display: inline-block; padding: 12px 24px; background: #fffaf5; color: #1e6b4e; border: 2px solid #1e6b4e; text-decoration: none; border-radius: 999px; font-size: 14px; font-weight: 700;">${es ? 'Recomendar a una persona cuidadora' : 'Refer a caregiver'}</a>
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

    // Parent hierarchy (2026-12-11, GPT feedback via Breada):
    // the family feels heard first. Reassurance and what Opeari is
    // doing for them lead; next steps acknowledge the needs they
    // shared; "Good pears" is a lighter optional note below with a
    // secondary outline button. No temporary-password or sign-in
    // mechanics (approval email only), and no guaranteed
    // acceptance, introduction, availability, or timing.
    // Spanish twin pending native review.
    const para = 'color: #2f3e34; font-size: 16px; line-height: 1.7; margin: 0 0 18px 0;';
    const comfortaa = "font-family: 'Comfortaa', 'Trebuchet MS', 'Segoe UI', sans-serif;";
    const parentBody = es
      ? `<p style="${comfortaa} color: #1e6b4e; font-size: 20px; margin: 0 0 18px 0; font-weight: 700;">¡Hola${safeFirstName ? `, ${safeFirstName}` : ''}!</p>
      <p style="${para}">Nos alegra mucho que nos hayas encontrado. Encontrar un cuidado infantil maravilloso no debería depender de la suerte, de buscar sin parar ni de conocer a la persona indicada.</p>
      <p style="${para}">Opeari es una comunidad privada de cuidado infantil basada en recomendaciones, construida alrededor de relaciones locales y recomendaciones de familias reales.</p>
      <div style="background: #e5f5f0; border: 1px solid #8bd7c7; border-radius: 20px; padding: 22px; margin: 26px 0 4px 0;">
        <h3 style="${comfortaa} color: #1e6b4e; margin: 0 0 12px 0; font-size: 19px; font-weight: 700;">¿Qué sigue?</h3>
        <p style="${para}">Revisaremos personalmente tu solicitud y las necesidades de cuidado infantil que compartiste. A medida que crezca nuestra red local, te escribiremos sobre los próximos pasos y posibles presentaciones.</p>
        <p style="${para}">${alreadyReferred ? 'Ya nos contaste sobre una persona cuidadora que quieres mucho: si tienes una sesión de cuidado próxima, nos encantaría saber de ti mientras damos la bienvenida a nuestras primeras familias fundadoras.' : '¿Ya tienes una persona cuidadora que quieres mucho y una sesión de cuidado próxima? Nos encantaría saber de ti mientras damos la bienvenida a nuestras primeras familias fundadoras.'}</p>
        <p style="${para}">Si tus necesidades de cuidado infantil cambian, solo responde a este correo.</p>
        <p style="color: #48735e; font-size: 13px; line-height: 1.65; margin: 0;">Estamos creciendo con cuidado, y las presentaciones dependerán de la disponibilidad de las personas cuidadoras y de nuestro proceso de revisión personal.</p>
      </div>
      ${referralBlock}
      <p style="${para} margin-top: 30px;">Toda familia necesita una comunidad.<br>Nos alegra que estés construyendo la tuya con nosotros.</p>
      <p style="${para} margin-bottom: 0;">Con cariño,<br><span style="${comfortaa} color: #1e6b4e; font-weight: 700;">El equipo de Opeari 🍐</span></p>`
      : `<p style="${comfortaa} color: #1e6b4e; font-size: 20px; margin: 0 0 18px 0; font-weight: 700;">Hey ${safeFirstName || 'Neighbor'}!</p>
      <p style="${para}">We’re so glad you found us. Finding wonderful childcare shouldn’t come down to luck, endless scrolling or knowing the right person.</p>
      <p style="${para}">Opeari is a private, referral-based childcare community built around local relationships and recommendations from real families.</p>
      <div style="background: #e5f5f0; border: 1px solid #8bd7c7; border-radius: 20px; padding: 22px; margin: 26px 0 4px 0;">
        <h3 style="${comfortaa} color: #1e6b4e; margin: 0 0 12px 0; font-size: 19px; font-weight: 700;">What happens next?</h3>
        <p style="${para}">We’ll personally review your request and the childcare needs you’ve shared. As our local network grows, we’ll be in touch about next steps and potential introductions.</p>
        <p style="${para}">${alreadyReferred ? 'You’ve already told us about a caregiver you love — if you have an upcoming care session, we’d love to hear from you as we welcome our first founding families.' : 'Already have a caregiver you love and an upcoming care session? We’d love to hear from you as we welcome our first founding families.'}</p>
        <p style="${para}">If your childcare needs change, simply reply to this email.</p>
        <p style="color: #48735e; font-size: 13px; line-height: 1.65; margin: 0;">We’re growing thoughtfully, and introductions will depend on caregiver availability and our personal review process.</p>
      </div>
      ${referralBlock}
      <p style="${para} margin-top: 30px;">Every family needs a village.<br>We’re so glad you’re building yours with us.</p>
      <p style="${para} margin-bottom: 0;">Warmly,<br><span style="${comfortaa} color: #1e6b4e; font-weight: 700;">The Opeari Team 🍐</span></p>`;
    const parentHtml = `<!DOCTYPE html>
<html lang="${es ? 'es' : 'en'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <style>
    :root { color-scheme: light; }
    @import url('https://fonts.googleapis.com/css2?family=Comfortaa:wght@600;700&family=Inter:wght@400;600;700&display=swap');
    @media only screen and (max-width: 480px) {
      .opeari-outer { padding: 20px 10px !important; }
      .opeari-body { padding: 24px 22px 30px !important; }
      .opeari-hero { padding: 24px 18px 4px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #f3ede3; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <div class="opeari-outer" style="max-width: 600px; margin: 0 auto; padding: 36px 16px; background: #f3ede3;">
    <div style="background: #fffaf5; border: 1px solid #f8c3b3; border-radius: 28px; overflow: hidden;">
      <div style="height: 8px; background: #8bd7c7; font-size: 0; line-height: 0;">&nbsp;</div>
      <div class="opeari-hero" style="padding: 28px 32px 4px 32px; text-align: center;">
        <img src="https://opeari.com/email/opeari-waving.gif" alt="${es ? 'La pera de Opeari' : 'The Opeari pear'}" width="180" height="170" style="display: block; margin: 0 auto 8px auto; width: 180px; height: 170px; max-width: 100%; border: 0;">
        <h1 style="${comfortaa} color: #1e6b4e; font-size: 30px; line-height: 1.25; margin: 0 0 8px 0; font-weight: 700;">${es ? '¡Ya estás en la lista!' : 'You’re on the list!'}</h1>
        <p style="color: #48735e; font-size: 16px; margin: 0;">${es ? 'Tu comunidad empieza aquí.' : 'Your village starts here.'}</p>
      </div>
      <div class="opeari-body" style="padding: 28px 34px 34px 34px;">
        ${parentBody}
      </div>
      <div style="height: 10px; background: #8bd7c7; border-top: 3px solid #f8c3b3; font-size: 0; line-height: 0;">&nbsp;</div>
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
