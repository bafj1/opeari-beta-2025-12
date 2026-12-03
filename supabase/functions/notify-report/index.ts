// SUPERSEDED (Round 7, 2026-12-02): the live notify path is the Netlify
// function `notify-report` (/.netlify/functions/notify-report), which
// PostsPage calls and which re-reads the stored report before emailing
// the operator. This edge function is invoked by no client; the
// placeholder dashboard link and emoji subject it carried are removed.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { Resend } from 'npm:resend'

const resend = new Resend(Deno.env.get('RESEND_API_KEY'))

serve(async (req) => {
    try {
        const { reason, description, reporterName, itemType } = await req.json()

        await resend.emails.send({
            from: 'Opeari Support <support@opeari.com>',
            to: 'breada@opeari.com',
            subject: `New Content Report: ${reason}`,
            html: `
        <h2>New Content Report</h2>
        <p><strong>Type:</strong> ${itemType}</p>
        <p><strong>Reason:</strong> ${reason}</p>
        <p><strong>Reporter:</strong> ${reporterName}</p>
        ${description ? `<p><strong>Details:</strong> ${description}</p>` : ''}
        <p><a href="https://opeari.com/admin-waitlist">Review in the operator queue</a></p>
      `
        })

        return new Response(JSON.stringify({ success: true }), {
            headers: { 'Content-Type': 'application/json' }
        })
    } catch (error) {
        return new Response(JSON.stringify({ error: error.message }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        })
    }
})
