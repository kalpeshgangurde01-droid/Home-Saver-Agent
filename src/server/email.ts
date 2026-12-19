export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Sends email via Resend when RESEND_API_KEY is configured.
 * Falls back cleanly to console logging when missing (per requirements).
 */
export async function sendEmail(payload: EmailPayload): Promise<{ sent: boolean; mode: 'resend' | 'console' }> {
  const apiKey = process.env['RESEND_API_KEY'];
  const from = process.env['RESEND_FROM'] || 'Home Saver Agent <reminders@homesaver.local>';

  if (!apiKey) {
    console.log('\n[Home Saver Email — RESEND_API_KEY not set, logged instead]');
    console.log(`To: ${payload.to}`);
    console.log(`Subject: ${payload.subject}`);
    console.log(payload.text);
    console.log('---');
    return { sent: true, mode: 'console' };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.error('Resend API error:', response.status, errBody);
      return { sent: false, mode: 'resend' };
    }
    return { sent: true, mode: 'resend' };
  } catch (error) {
    console.error('Failed to send email via Resend:', error);
    return { sent: false, mode: 'resend' };
  }
}
