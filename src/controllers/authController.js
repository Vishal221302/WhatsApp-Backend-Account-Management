const jwt = require('jsonwebtoken');

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = '123456';
const JWT_SECRET = 'your_super_secret_jwt_key_123'; // In prod, use .env

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
            const token = jwt.sign({ role: 'admin' }, JWT_SECRET, { expiresIn: '24h' });
            return res.status(200).json({ token, success: true });
        } else {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
};
