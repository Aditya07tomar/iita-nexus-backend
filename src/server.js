const express = require('express');
const http = require('node:http');
const cors = require('cors');
const dotenv = require('dotenv');
// Multer is optional — only needed for file upload routes
let multer;
try { multer = require('multer'); } catch (e) { multer = null; }

// Load environment variables FIRST, before any module reads process.env
dotenv.config();

const db = require('./config/db');
const { uploadDir } = require('./config/uploadStorage');

const authRoutes = require('./routes/authRoutes');
const placementRoutes = require('./routes/placementRoutes');
const messRoutes = require('./routes/messRoutes');
const aiRoutes = require('./routes/aiRoutes');
const busRoutes = require('./routes/busRoutes');
const announcementRoutes = require('./routes/announcementRoutes');
const materialRoutes = require('./routes/materialRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const adminRoutes = require('./routes/adminRoutes');
const lostFoundRoutes = require('./routes/lostFoundRoutes');
const marketplaceRoutes = require('./routes/marketplaceRoutes');
const eventRoutes = require('./routes/eventRoutes');
const feedbackRoutes = require('./routes/feedbackRoutes');
const bookmarkRoutes = require('./routes/bookmarkRoutes');
const chatRoutes = require('./routes/chatRoutes');
const attachChatSocket = require('./services/chatSocket');

const app = express();

// ──── CORS Configuration ────
// Allow localhost during development, Vercel in production
const allowedOrigins = [
    ...(!process.env.RENDER && process.env.NODE_ENV !== 'production' ? [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:5174',
        'http://localhost:3000'
    ] : []),
    'https://campusflowiiita.vercel.app',
    'https://iita-nexus-frontend.vercel.app',
    process.env.FRONTEND_URL
].filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (mobile apps, Postman, curl)
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(null, false);
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

// Parse JSON request bodies
app.use(express.json());

// Serve uploaded files as static assets (for download links)
app.use('/uploads/study-materials', express.static(uploadDir, { setHeaders: (res) => {
    res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('X-Content-Type-Options', 'nosniff');
} }));

// ──── Health Check ────
app.get('/', (req, res) => {
    res.json({ message: 'CampusFlow API is active and running.' });
});

app.get('/health/ready', async (req, res) => {
    try {
        await db.query('SELECT 1 FROM users LIMIT 1');
        await db.query('SELECT application_url FROM placements LIMIT 1');
        await db.query('SELECT material_id FROM study_material_files LIMIT 1');
        await db.query('SELECT material_id FROM study_material_file_chunks LIMIT 1');
        await db.query('SELECT id FROM listing_chat_messages LIMIT 1');
        res.json({ status: 'ready' });
    } catch (error) {
        console.error('Database readiness check failed:', error.code);
        res.status(503).json({ status: 'unavailable' });
    }
});

// Remove internal error details from API responses.
app.use('/api', (req, res, next) => {
    const sendJson = res.json.bind(res);
    res.json = (body) => {
        if (res.statusCode >= 500 && body?.error) {
            console.error('API request failed:', req.method, req.path, body.error);
            const { error, ...publicBody } = body;
            return sendJson(publicBody);
        }
        return sendJson(body);
    };
    next();
});

// ──── Route Mounting ────
app.use('/api/auth', authRoutes);
app.use('/api/placements', placementRoutes);
app.use('/api/mess', messRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/bus', busRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/materials', materialRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/lost-found', lostFoundRoutes);
app.use('/api/marketplace', marketplaceRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/bookmarks', bookmarkRoutes);
app.use('/api/chat', chatRoutes);

// ──── Global Error Handler ────
app.use((err, req, res, next) => {
    // Handle multer file-size / file-type errors
    if (multer && err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ message: 'File too large. Maximum size is 50 MB.' });
        }
        return res.status(400).json({ message: err.message });
    }

    // Handle custom file validation errors from multerConfig
    if (err.message && err.message.includes('Invalid file type')) {
        return res.status(400).json({ message: err.message });
    }

    console.error('Server Error:', err.stack);
    res.status(500).json({ message: 'Something went wrong!' });
});

// ──── Start Server ────
const PORT = process.env.PORT || 5050;
app.createHttpServer = () => {
    const server = http.createServer(app);
    app.locals.publishChat = attachChatSocket(server, allowedOrigins);
    return server;
};

if (require.main === module) app.createHttpServer().listen(PORT, () => {
    console.log(`>>> CampusFlow Server running on port ${PORT}`);
    console.log(`>>> Allowed origins: ${allowedOrigins.join(', ')}`);
});

module.exports = app;
