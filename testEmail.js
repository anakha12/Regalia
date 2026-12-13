
require('dotenv').config();
const nodemailer = require('nodemailer');

async function testEmail() {
    try {
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.NODEMAILER_EMAIL,
                pass: process.env.NODEMAILER_PASSWORD
            }
        });

        // Step 1: Check SMTP authentication
        await transporter.verify();

        console.log(' Gmail SMTP connection successful!');

        // Step 2: Send a test email
        const info = await transporter.sendMail({
            from: process.env.NODEMAILER_EMAIL,
            to: 'YOUR_TEST_EMAIL@gmail.com',
            subject: 'Nodemailer Test',
            text: 'Congratulations! Nodemailer is working correctly.'
        });

        console.log('Email sent successfully!');
        console.log('Message ID:', info.messageId);
        console.log('Accepted:', info.accepted);

    } catch (error) {
        console.error('Nodemailer test failed:', error);
    }
}

testEmail();
