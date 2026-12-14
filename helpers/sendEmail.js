const nodemailer = require('nodemailer');

/**
 * Send an email using HTTPS Email APIs (Brevo or Resend) when configured
 * — required on Render Free Tier where outbound SMTP ports 25/465/587 are blocked —
 * falling back to Nodemailer Gmail SMTP for local development.
 */
async function sendVerificationEmail(email, otp) {
    const subject = 'Verify your Regalia account';
    const text = `Your OTP is ${otp}`;
    const html = `
        <div style="font-family: Arial, sans-serif; padding: 20px; background: #0d0d0d; color: #f5f0eb; border-radius: 8px;">
            <h2 style="color: #c9a96e; margin-top: 0;">Regalia Account Verification</h2>
            <p>Use the verification code below to complete your request:</p>
            <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #e8c98a; margin: 18px 0;">${otp}</div>
            <p style="font-size: 12px; color: #9c948c;">If you did not request this code, you can safely ignore this email.</p>
        </div>
    `;

    const senderEmail = process.env.EMAIL_FROM || process.env.NODEMAILER_EMAIL;

    // 1. Brevo HTTP API (port 443 — works on Render Free Tier with a verified Gmail sender)
    if (process.env.BREVO_API_KEY) {
        try {
            const response = await fetch('https://api.brevo.com/v3/smtp/email', {
                method: 'POST',
                headers: {
                    'api-key': process.env.BREVO_API_KEY,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify({
                    sender: { name: 'Regalia', email: senderEmail },
                    to: [{ email }],
                    subject,
                    textContent: text,
                    htmlContent: html,
                }),
            });

            if (!response.ok) {
                const errBody = await response.text();
                console.error('Brevo API email failed:', response.status, errBody);
                return false;
            }
            return true;
        } catch (error) {
            console.error('Brevo API request error:', error);
            return false;
        }
    }

    // 2. Resend HTTP API (port 443 — works on Render Free Tier with a verified domain)
    if (process.env.RESEND_API_KEY) {
        try {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from: process.env.EMAIL_FROM || 'Regalia <onboarding@resend.dev>',
                    to: [email],
                    subject,
                    text,
                    html,
                }),
            });

            if (!response.ok) {
                const errBody = await response.text();
                console.error('Resend API email failed:', response.status, errBody);
                return false;
            }
            return true;
        } catch (error) {
            console.error('Resend API request error:', error);
            return false;
        }
    }

    // 3. Nodemailer Gmail SMTP fallback (local dev / paid hosting where SMTP ports are open)
    try {
        if (!process.env.NODEMAILER_EMAIL || !process.env.NODEMAILER_PASSWORD) {
            console.error('Email config missing: set BREVO_API_KEY, RESEND_API_KEY, or NODEMAILER_EMAIL/NODEMAILER_PASSWORD');
            return false;
        }

        const transporter = nodemailer.createTransport({
            service: 'gmail',
            port: 587,
            secure: false,
            requireTLS: true,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 15000,
            auth: {
                user: process.env.NODEMAILER_EMAIL,
                pass: process.env.NODEMAILER_PASSWORD,
            },
        });

        const info = await transporter.sendMail({
            from: senderEmail,
            to: email,
            subject,
            text,
            html,
        });

        return info.accepted.length > 0;
    } catch (error) {
        console.error('Error sending email via SMTP:', error);
        return false;
    }
}

module.exports = { sendVerificationEmail };
