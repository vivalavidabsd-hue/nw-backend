const nodemailer = require('nodemailer');
const fs = require('fs');

const mailSender = async (email, title, body) => {
    try {
        const transporter = nodemailer.createTransport({
            host: process.env.MAIL_HOST,
            auth: {
                user: process.env.MAIL_USER,
                pass: process.env.MAIL_PASS
            }
        });

        const info = await transporter.sendMail({
            from: 'Northern Warriors',
            to: email,
            subject: title,
            html: body
        });

        return info;
    }
    catch (error) {
        console.log('Error while sending mail (mailSender) - ', email);
        console.log('Mail error details:', error.message);
        fs.appendFileSync('/tmp/mail_errors.log', `${new Date().toISOString()} - ${email} - ${error.message}\n`);
    }
}

module.exports = mailSender;