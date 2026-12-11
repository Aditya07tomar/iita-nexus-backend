const express = require('express');
const db = require('../config/db');
const { protect } = require('../middleware/authMiddleware');

const router = express.Router();
router.use(protect);

const listings = new Map([
    ['lost_found', { table: 'lost_found', openStatus: 'open' }],
    ['marketplace', { table: 'marketplace', openStatus: 'available' }]
]);
const messageFields = 'id, thread_id, sender_id, client_id, body, created_at, read_at';
const sendWindows = new Map();
const cleanWindows = setInterval(() => {
    const now = Date.now();
    for (const [id, window] of sendWindows) if (window.expires <= now) sendWindows.delete(id);
}, 60000);
cleanWindows.unref();

function limitSends(req, res, next) {
    const now = Date.now();
    let window = sendWindows.get(req.user.id);
    if (!window || window.expires <= now) {
        window = { count: 0, expires: now + 60000 };
        sendWindows.set(req.user.id, window);
    }
    if (++window.count > 40) {
        res.set('Retry-After', String(Math.ceil((window.expires - now) / 1000)));
        return res.status(429).json({ message: 'You are sending messages too quickly. Try again in a moment.' });
    }
    next();
}

function positiveId(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null;
    const number = Number(value);
    return Number.isInteger(number) && number > 0 && number <= 2147483647 ? number : null;
}

function error(status, message) {
    return Object.assign(new Error(message), { status });
}

function route(handler) {
    return async (req, res, next) => {
        try {
            await handler(req, res);
        } catch (err) {
            if (err.status) return res.status(err.status).json({ message: err.message });
            next(err);
        }
    };
}

function messageInput(payload) {
    const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
    const clientId = payload?.clientId;
    if (!body || body.length > 2000 || typeof clientId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(clientId)) {
        throw error(400, 'Enter a message of up to 2,000 characters.');
    }
    return { body, clientId };
}

async function ownThread(database, id, userId, lock = false) {
    const [[thread]] = await database.execute(
        'SELECT * FROM listing_chat_threads WHERE id = ? AND (owner_id = ? OR inquirer_id = ?)' +
            (lock ? ' FOR UPDATE' : ''),
        [id, userId, userId]
    );
    if (!thread) throw error(404, 'Conversation not found.');
    return thread;
}

async function inquire(database, type, listingId, userId) {
    const listing = listings.get(type);
    if (!listing || !listingId) throw error(400, 'Choose a valid listing.');
    const key = [type, listingId, userId];
    const query = 'SELECT * FROM listing_chat_threads WHERE listing_type = ? AND listing_id = ? AND inquirer_id = ?';
    const [[existing]] = await database.execute(query, key);
    if (existing) return ownThread(database, existing.id, userId, true);

    const [[post]] = await database.execute(
        `SELECT title, user_id, status FROM ${listing.table} WHERE id = ? FOR UPDATE`,
        [listingId]
    );
    if (!post) throw error(404, 'Listing not found.');
    if (post.user_id === userId) throw error(400, 'You cannot start a chat with yourself.');
    if (post.status !== listing.openStatus) throw error(409, 'This listing is no longer open to new inquiries.');

    await database.execute(
        'INSERT INTO listing_chat_threads (listing_type, listing_id, inquirer_id, owner_id, listing_title) ' +
        'VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id',
        [...key, post.user_id, post.title]
    );
    const [[thread]] = await database.execute(query + ' FOR UPDATE', key);
    return thread;
}

async function sendMessage(req, res, getThread) {
    const { body, clientId } = messageInput(req.body);
    const userId = req.user.id;
    const connection = await db.getConnection();
    let thread;
    let message;
    try {
        await connection.beginTransaction();
        thread = await getThread(connection);
        await connection.execute(
            'INSERT INTO listing_chat_messages (thread_id, sender_id, client_id, body) VALUES (?, ?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE id = id',
            [thread.id, userId, clientId, body]
        );
        const [[{ sent_at: sentAt, ...stored }]] = await connection.execute(
            `SELECT ${messageFields}, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') AS sent_at
             FROM listing_chat_messages WHERE thread_id = ? AND sender_id = ? AND client_id = ? FOR UPDATE`,
            [thread.id, userId, clientId]
        );
        message = stored;
        if (message.body !== body) throw error(409, 'That send ID is already associated with a different message.');

        await connection.execute(
            'UPDATE listing_chat_threads SET last_message_at = GREATEST(last_message_at, CAST(? AS DATETIME(6))) WHERE id = ?',
            [sentAt, thread.id]
        );
        await connection.commit();
    } catch (err) {
        await connection.rollback();
        throw err;
    } finally {
        connection.release();
    }

    req.app.locals.publishChat?.([thread.owner_id, thread.inquirer_id], { type: 'chat.message', message });
    res.json(message);
}

router.get('/threads', route(async (req, res) => {
    const id = req.user.id;
    const offset = req.query.offset === undefined ? 0 : positiveId(req.query.offset);
    if (offset === null) throw error(400, 'Invalid page offset.');

    const [rows] = await db.query(`
        SELECT t.id, t.listing_type, t.listing_id, t.listing_title, t.last_message_at,
            other.name AS other_name,
            (SELECT m.body FROM listing_chat_messages m WHERE m.thread_id = t.id
             ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_message,
            EXISTS (SELECT 1 FROM listing_chat_messages m WHERE m.thread_id = t.id
                    AND m.sender_id <> ? AND m.read_at IS NULL) AS unread
        FROM listing_chat_threads t
        JOIN users other ON other.id = CASE WHEN t.owner_id = ? THEN t.inquirer_id ELSE t.owner_id END
        WHERE t.owner_id = ? OR t.inquirer_id = ?
        ORDER BY t.last_message_at DESC, t.id DESC
        LIMIT 31 OFFSET ?
    `, [id, id, id, id, offset]);
    res.json({ threads: rows.slice(0, 30), hasMore: rows.length > 30 });
}));

router.get('/unread', route(async (req, res) => {
    const userId = req.user.id;
    const [[{ count }]] = await db.execute(`
        SELECT COUNT(*) AS count FROM listing_chat_threads t
        WHERE (t.owner_id = ? OR t.inquirer_id = ?) AND EXISTS (
            SELECT 1 FROM listing_chat_messages m
            WHERE m.thread_id = t.id AND m.sender_id <> ? AND m.read_at IS NULL
        )
    `, [userId, userId, userId]);
    res.json({ count: Number(count) });
}));

router.get('/listing-thread', route(async (req, res) => {
    const id = positiveId(req.query.id);
    if (!id || !listings.has(req.query.type)) throw error(400, 'Choose a valid listing.');
    const [[thread]] = await db.execute(
        'SELECT id FROM listing_chat_threads WHERE listing_type = ? AND listing_id = ? AND inquirer_id = ?',
        [req.query.type, id, req.user.id]
    );
    res.json({ threadId: thread?.id ?? null });
}));

router.post('/inquiries', limitSends, route((req, res) =>
    sendMessage(req, res, connection => inquire(connection, req.body?.listingType, positiveId(req.body?.listingId), req.user.id))
));

router.get('/threads/:id/messages', route(async (req, res) => {
    const thread = await ownThread(db, positiveId(req.params.id), req.user.id);
    const { before } = req.query;
    const values = [thread.id];
    let older = '';
    if (before !== undefined) {
        const anchor = positiveId(before);
        if (!anchor) throw error(400, 'Invalid message cursor.');
        const [[row]] = await db.execute('SELECT id FROM listing_chat_messages WHERE thread_id = ? AND id = ?', [thread.id, anchor]);
        if (!row) throw error(404, 'Message cursor not found.');
        older = 'AND (m.created_at, m.id) < (SELECT created_at, id FROM listing_chat_messages WHERE id = ?)';
        values.push(anchor);
    }
    const [rows] = await db.execute(`
        SELECT ${messageFields} FROM listing_chat_messages m
        WHERE m.thread_id = ? ${older}
        ORDER BY m.created_at DESC, m.id DESC LIMIT 41
    `, values);
    res.json({ messages: rows.slice(0, 40).reverse(), hasMore: rows.length > 40 });
}));

router.post('/threads/:id/messages', limitSends, route((req, res) =>
    sendMessage(req, res, connection => ownThread(connection, positiveId(req.params.id), req.user.id, true))
));

router.put('/threads/:id/read', route(async (req, res) => {
    const thread = await ownThread(db, positiveId(req.params.id), req.user.id);
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 || ids.some(id => !positiveId(id))) {
        throw error(400, 'Choose up to 100 messages to mark as read.');
    }
    const [updated] = await db.query(
        'UPDATE listing_chat_messages SET read_at = CURRENT_TIMESTAMP(6) ' +
        'WHERE thread_id = ? AND sender_id <> ? AND read_at IS NULL AND id IN (?)',
        [thread.id, req.user.id, ids.map(Number)]
    );
    if (updated.affectedRows) {
        req.app.locals.publishChat?.([req.user.id], { type: 'chat.read', threadId: thread.id, ids: ids.map(Number) });
    }
    res.status(204).end();
}));

module.exports = router;
