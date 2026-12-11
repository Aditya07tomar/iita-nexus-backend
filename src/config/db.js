const mysql = require('mysql2');

const ca = process.env.DB_SSL_CA?.replace(/\\n/g, '\n');
const useTls = process.env.DB_SSL === 'true' || ca || process.env.DB_HOST?.endsWith('.aivencloud.com');

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT || 3306,
    socketPath: process.env.DB_SOCKET, // Added socket support for skip-networking mode
    ssl: useTls ? { ca, rejectUnauthorized: true, verifyIdentity: true } : undefined,
    dateStrings: ['DATE'],
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = pool.promise();
