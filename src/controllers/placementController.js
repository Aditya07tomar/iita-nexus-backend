const db = require('../config/db');
const { broadcastNotification } = require('./notificationController');

function parsePlacement(body) {
    const { company_name, role, salary, deadline, location, application_url, status = 'Open' } = body ?? {};
    if (typeof company_name !== 'string' || !company_name.trim() ||
        typeof role !== 'string' || !role.trim() || !['Open', 'Closed'].includes(status)) return null;

    let applicationUrl = null;
    if (application_url) {
        if (typeof application_url !== 'string' || application_url.length > 2048) return null;
        try {
            const url = new URL(application_url);
            if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
            applicationUrl = url.href;
        } catch {
            return null;
        }
    }
    return [company_name.trim(), role.trim(), salary || null, deadline || null, location || null, applicationUrl, status];
}

exports.parsePlacement = parsePlacement;

// Ensure 'exports.getAllPlacements' is exactly like this
exports.getAllPlacements = async (req, res) => {
    try {
        // Automatically close placements whose deadline has passed
        await db.execute("UPDATE placements SET status = 'Closed' WHERE status = 'Open' AND deadline < CURDATE()");
        
        const [rows] = await db.execute('SELECT * FROM placements ORDER BY deadline ASC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ message: "Error retrieving data", error: error.message });
    }
};

// Ensure 'exports.createPlacement' is exactly like this
exports.createPlacement = async (req, res) => {
    const values = parsePlacement(req.body);
    if (!values) return res.status(400).json({ message: 'Enter a company, role, valid status and optional HTTP(S) application URL.' });
    try {
        await db.execute(
            'INSERT INTO placements (company_name, role, salary, deadline, location, application_url, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
            values
        );
        const [company, role] = values;
        await broadcastNotification('🎯 New Placement Drive', `${company} is hiring for ${role}.`);
        res.status(201).json({ message: "Placement added" });
    } catch (error) {
        res.status(500).json({ message: "Failed to create", error: error.message });
    }
};
