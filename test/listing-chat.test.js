const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const WebSocket = require('ws');

test('listing chats are private, persistent, retry-safe and delivered live', { timeout: 60000 }, async () => {
    assert.match(process.env.DB_NAME ?? '', /_test$/, 'Use a disposable database ending in _test.');
    process.env.JWT_SECRET = randomUUID();
    const app = require('../src/server');
    const db = require('../src/config/db');
    const server = app.createHttpServer();
    const sockets = [];
    const users = [];
    const origin = 'http://localhost:5173';

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;

    async function api(path, { token, body, method = body ? 'POST' : 'GET', status = 200 } = {}) {
        const headers = { Origin: origin };
        if (token) headers.Authorization = 'Bearer ' + token;
        if (body) headers['Content-Type'] = 'application/json';
        const response = await fetch(base + '/api' + path, {
            method, headers, body: body ? JSON.stringify(body) : undefined
        });
        const data = response.status === 204 ? null : await response.json();
        assert.equal(response.status, status, method + ' ' + path + ' ' + (data?.message ?? ''));
        return data;
    }

    async function account() {
        const input = { name: 'Listing chat test', email: randomUUID() + '@example.test', password: randomUUID() };
        await api('/auth/register', { body: input, status: 201 });
        const result = await api('/auth/login', { body: input });
        users.push(result.user.id);
        return result;
    }

    function socket(token, wsOrigin = origin) {
        const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws/chat', { origin: wsOrigin });
        sockets.push(ws);
        const events = [];
        ws.on('error', () => {});
        ws.on('message', data => events.push(JSON.parse(data)));
        ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
        return { ws, events };
    }

    async function event(session, predicate) {
        const end = Date.now() + 4500;
        while (Date.now() < end) {
            const match = session.events.find(predicate);
            if (match) return match;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.fail('Expected WebSocket event');
    }

    try {
        const owner = await account();
        const inquirer = await account();
        const stranger = await account();
        const [listing] = await db.execute('INSERT INTO marketplace (user_id, title, price) VALUES (?, ?, ?)',
            [owner.user.id, 'Chat test listing', 20]);
        const [found] = await db.execute('INSERT INTO lost_found (user_id, title, type) VALUES (?, ?, ?)',
            [owner.user.id, 'Chat test lost item', 'lost']);

        const invalid = socket('invalid');
        assert.equal((await once(invalid.ws, 'close'))[0], 4001);
        const foreign = socket(owner.token, 'https://invalid.example');
        assert.equal((await once(foreign.ws, 'error'))[0].message, 'Unexpected server response: 403');
        const ownerSocket = socket(owner.token);
        const inquirerSocket = socket(inquirer.token);
        const strangerSocket = socket(stranger.token);
        await Promise.all([ownerSocket, inquirerSocket, strangerSocket].map(s => event(s, e => e.type === 'chat.ready')));

        const first = { body: 'Is this still available?', clientId: randomUUID(), listingId: listing.insertId, listingType: 'marketplace' };
        await api('/chat/inquiries', { body: first, status: 401 });
        await api('/chat/inquiries', { body: first, token: owner.token, status: 400 });
        const [initial, retried] = await Promise.all([
            api('/chat/inquiries', { body: first, token: inquirer.token }),
            api('/chat/inquiries', { body: first, token: inquirer.token })
        ]);
        const threadId = initial.thread_id;
        assert.equal(initial.id, retried.id);
        const match = entry => entry.type === 'chat.message' && entry.message.id === initial.id;
        await Promise.all([event(ownerSocket, match), event(inquirerSocket, match)]);
        assert.equal(strangerSocket.events.some(match), false);

        const url = '/chat/threads/' + threadId;
        assert.equal((await api('/chat/threads', { token: stranger.token })).threads.length, 0);
        await api(url + '/messages', { token: stranger.token, status: 404 });
        await api(url + '/messages', { token: stranger.token, body: { body: 'No', clientId: randomUUID() }, status: 404 });
        await api(url + '/read', { token: stranger.token, method: 'PUT', body: { ids: [initial.id] }, status: 404 });
        await api('/chat/inquiries', { token: inquirer.token, body: { ...first, body: 'Changed body' }, status: 409 });
        assert.equal((await api('/chat/listing-thread?type=marketplace&id=' + listing.insertId, { token: inquirer.token })).threadId, threadId);
        assert.equal((await api(url + '/messages', { token: owner.token })).messages.length, 1);
        assert.equal((await api('/chat/unread', { token: owner.token })).count, 1);
        await api(url + '/read', { token: owner.token, method: 'PUT', body: { ids: [initial.id] }, status: 204 });
        await event(ownerSocket, e => e.type === 'chat.read');
        assert.equal((await api('/chat/unread', { token: owner.token })).count, 0);

        ownerSocket.ws.close();
        await once(ownerSocket.ws, 'close');
        const reply = await api(url + '/messages', { token: owner.token, body: { body: 'Yes, still available.', clientId: randomUUID() } });
        assert.ok((await api(url + '/messages', { token: owner.token })).messages.some(message => message.id === reply.id));
        const older = await api(url + '/messages?before=' + reply.id, { token: owner.token });
        assert.deepEqual(older.messages.map(message => message.id), [initial.id]);
        await db.execute("UPDATE marketplace SET status = 'sold' WHERE id = ?", [listing.insertId]);
        await api('/chat/inquiries', { token: stranger.token, body: { ...first, clientId: randomUUID() }, status: 409 });
        await api(url + '/messages', { token: owner.token, body: { body: 'Thanks!', clientId: randomUUID() } });

        const other = await api('/chat/inquiries', { token: inquirer.token,
            body: { ...first, listingId: found.insertId, listingType: 'lost_found', clientId: randomUUID() } });
        assert.notEqual(other.thread_id, threadId);
        assert.equal((await api('/chat/threads', { token: owner.token })).threads.length, 2);
    } finally {
        sockets.forEach(ws => ws.terminate());
        try {
            if (users.length) await db.query('DELETE FROM users WHERE id IN (?)', [users]);
        } finally {
            await new Promise(resolve => server.close(resolve));
            await db.end();
        }
    }
});
