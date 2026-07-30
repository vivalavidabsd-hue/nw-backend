const mailSender = require('../utils/mailSender');

exports.contactUs = async (req, res) => {
    try {
        const { firstname, lastname, email, phoneNo, message } = req.body;

        // Validation
        if (!firstname || !email || !phoneNo || !message) {
            return res.status(400).json({
                success: false,
                message: 'All fields are required'
            });
        }

        // Send email to admin
        const adminEmail = 'temp.ebsd@gmail.com';
        const subject = `New Contact Form Submission from ${firstname} ${lastname || ''}`;
        const body = `
            <h2>New Contact Form Submission</h2>
            <p><strong>Name:</strong> ${firstname} ${lastname || ''}</p>
            <p><strong>Email:</strong> ${email}</p>
            <p><strong>Phone:</strong> ${phoneNo}</p>
            <p><strong>Message:</strong></p>
            <p>${message}</p>
        `;

        await mailSender(adminEmail, subject, body);

        // Send confirmation email to user
        const userSubject = 'Thank you for contacting Northern Warriors Academy';
        const userBody = `
            <h2>Thank you for reaching out!</h2>
            <p>Dear ${firstname},</p>
            <p>We have received your message and will get back to you shortly.</p>
            <p>Here's a copy of your message:</p>
            <p><em>${message}</em></p>
            <br/>
            <p>Best regards,</p>
            <p>Northern Warriors Academy</p>
            <p>Shivpura, Ram Nagar, Pathankot, Punjab – 145001</p>
            <p>Phone: +91 8264760810 / +91 9501837657</p>
        `;

        await mailSender(email, userSubject, userBody);

        res.status(200).json({
            success: true,
            message: 'Message sent successfully'
        });
    }
    catch (error) {
        console.log('Error while sending contact form - ', error);
        res.status(500).json({
            success: false,
            message: 'Error while sending message',
            error: error.message
        });
    }
}
