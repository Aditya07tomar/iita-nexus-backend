const { WebSocket, WebSocketServer } = require('ws');
const { verifyAccessToken } = require('../middleware/authMiddleware');

function attachChatSocket(server, allowedOrigins) {
    const socketsByUser = new Map();
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

    function send(socket, serialized) {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 64 * 1024) {
            socket.terminate();
            return;
        }
        socket.send(serialized, error => { if (error) socket.terminate(); });
    }

    server.on('upgrade', (request, connection, head) => {
        if (request.url !== '/ws/chat' || !allowedOrigins.includes(request.headers.origin)) {
            connection.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
            return;
        }
        if (sockets.clients.size >= 256) {
            connection.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
            return;
        }
        sockets.handleUpgrade(request, connection, head, socket => sockets.emit('connection', socket));
    });

    sockets.on('connection', socket => {
        socket.isAlive = true;
        socket.on('error', () => socket.terminate());
        socket.on('pong', () => { socket.isAlive = true; });
        const authTimer = setTimeout(() => socket.close(4001, 'Authentication required'), 5000);
        let sessions;
        let userId;

        socket.on('close', () => {
            clearTimeout(authTimer);
            if (!sessions) return;
            sessions.delete(socket);
            if (!sessions.size) socketsByUser.delete(userId);
        });

        socket.on('message', (data, isBinary) => {
            if (sessions || isBinary) return socket.close(1008, 'Unexpected frame');
            try {
                const frame = JSON.parse(data.toString());
                if (frame.type !== 'auth' || typeof frame.token !== 'string') throw new Error('Invalid auth frame');
                const user = verifyAccessToken(frame.token);
                if (!Number.isFinite(user.exp)) throw new Error('Missing expiration');
                userId = user.id;
                const active = socketsByUser.get(userId) ?? new Set();
                if (active.size >= 8) return socket.close(1013, 'Too many chat connections');
                sessions = active;
                sessions.add(socket);
                socketsByUser.set(userId, sessions);
                socket.expiration = user.exp * 1000;
                clearTimeout(authTimer);
                send(socket, JSON.stringify({ type: 'chat.ready' }));
            } catch {
                socket.close(4001, 'Invalid or expired session');
            }
        });
    });

    const heartbeat = setInterval(() => {
        for (const socket of sockets.clients) {
            if (!socket.isAlive) {
                socket.terminate();
            } else if (socket.expiration <= Date.now()) {
                socket.close(4001, 'Session expired');
            } else if (socket.readyState === WebSocket.OPEN) {
                socket.isAlive = false;
                socket.ping();
            }
        }
    }, 25000);
    heartbeat.unref();
    server.on('close', () => {
        clearInterval(heartbeat);
        sockets.close();
    });

    return function publishChat(userIds, event) {
        const serialized = JSON.stringify(event);
        for (const userId of userIds) {
            for (const socket of socketsByUser.get(userId) ?? []) {
                if (socket.expiration > Date.now()) send(socket, serialized);
            }
        }
    };
}

module.exports = attachChatSocket;
