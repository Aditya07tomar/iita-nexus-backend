const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validPassword = (value) =>
    typeof value === 'string' && value.length >= 6 && Buffer.byteLength(value) <= 72;
const hashToken = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function sendResetEmail(message) {
    if (!process.env.RESEND_API_KEY) {
        return nodemailer.createTransport(process.env.SMTP_URL, {
            connectionTimeout: 8000,
            greetingTimeout: 5000,
            socketTimeout: 10000
        }).sendMail(message);
    }

    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw Object.assign(new Error('Email provider rejected the message'), { code: response.status });
}

exports.register = async (req, res) => {
    const { name, email, password, roll_no } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
        typeof email !== 'string' || email.length > 150 || !emailPattern.test(email) ||
        !validPassword(password) ||
        (roll_no != null && (typeof roll_no !== 'string' || roll_no.length > 50))) {
        return res.status(400).json({ message: 'Enter a valid name, email, roll number and password (6 characters minimum, 72 bytes maximum).' });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        await db.execute(
            'INSERT INTO users (name, email, password, roll_no, role_id) VALUES (?, ?, ?, ?, 1)',
            [name.trim(), email, hashedPassword, roll_no || null]
        );
        res.status(201).json({ message: 'User registered successfully' });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: 'User already exists' });
        }
        console.error('Registration failed:', error.code);
        res.status(500).json({ message: 'Registration is temporarily unavailable' });
    }
};

exports.login = async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ message: 'Invalid credentials' });
    }

    try {
        const [[user]] = await db.execute('SELECT * FROM users WHERE email = ?', [email]);
        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(400).json({ message: 'Invalid credentials' });
        }

        const token = jwt.sign({ id: user.id, role: user.role_id }, process.env.JWT_SECRET, { expiresIn: '1d' });
        res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role_id } });
    } catch (error) {
        console.error('Login failed:', error.code);
        res.status(500).json({ message: 'Sign-in is temporarily unavailable' });
    }
};

exports.forgotPassword = async (req, res) => {
    const { email } = req.body ?? {};
    if (typeof email !== 'string' || email.length > 150 || !emailPattern.test(email)) {
        return res.status(400).json({ message: 'Enter a valid email address' });
    }

    const { RESEND_API_KEY, EMAIL_FROM, SMTP_URL, SMTP_FROM, FRONTEND_URL } = process.env;
    const sender = EMAIL_FROM || SMTP_FROM;
    if ((!RESEND_API_KEY && !SMTP_URL) || !sender || !FRONTEND_URL) {
        return res.status(503).json({ message: 'Password reset is temporarily unavailable' });
    }

    try {
        const [[user]] = await db.execute('SELECT id FROM users WHERE email = ?', [email]);
        if (user) {
            const token = crypto.randomBytes(32).toString('hex');
            const resetUrl = new URL('/reset-password', FRONTEND_URL);
            resetUrl.searchParams.set('token', token);
            await db.execute(
                'INSERT INTO password_reset_tokens (user_id, token, expires_at) VALUES (?, ?, NOW() + INTERVAL 15 MINUTE)',
                [user.id, hashToken(token)]
            );
            try {
                await sendResetEmail({
                    from: sender,
                    to: email,
                    subject: 'Reset your CampusFlow password',
                    text: `Reset your CampusFlow password within 15 minutes: ${resetUrl.href}`
                });
            } catch (error) {
                await db.execute('DELETE FROM password_reset_tokens WHERE token = ?', [hashToken(token)]);
                console.error('Could not deliver password reset email:', error.code);
            }
        }
        res.json({ message: 'If this email is registered, a reset link has been sent.' });
    } catch (error) {
        console.error('Could not request password reset:', error.code);
        res.status(500).json({ message: 'Password reset is temporarily unavailable' });
    }
};

exports.resetPassword = async (req, res) => {
    const { token, newPassword } = req.body ?? {};
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !validPassword(newPassword)) {
        return res.status(400).json({ message: 'A valid reset link and password are required' });
    }

    let connection;
    try {
        const [[record]] = await db.execute(
            'SELECT user_id FROM password_reset_tokens WHERE token = ? AND used = 0 AND expires_at > NOW()',
            [hashToken(token)]
        );
        if (!record) return res.status(400).json({ message: 'Invalid or expired reset link' });

        const hashedPassword = await bcrypt.hash(newPassword, 10);
        connection = await db.getConnection();
        await connection.beginTransaction();
        await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [record.user_id]);
        const [claimed] = await connection.execute(
            'UPDATE password_reset_tokens SET used = 1 WHERE token = ? AND used = 0 AND expires_at > NOW()',
            [hashToken(token)]
        );
        if (!claimed.affectedRows) {
            await connection.rollback();
            return res.status(400).json({ message: 'Invalid or expired reset link' });
        }

        await connection.execute('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, record.user_id]);
        await connection.execute('UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0', [record.user_id]);
        await connection.commit();
        res.json({ message: 'Password has been reset successfully. You can now login.' });
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('Could not reset password:', error.code);
        res.status(500).json({ message: 'Password reset is temporarily unavailable' });
    } finally {
        connection?.release();
    }
};
