const db = require('../config/db');
const path = require('path');
const fs = require('fs');
const { uploadDir } = require('../config/uploadStorage');

/**
 * GET /api/materials
 * Fetch all study materials with uploader name.
 * Supports optional query filters: ?semester=3&subject=DSA&search=sorting
 */
exports.getAllMaterials = async (req, res) => {
    try {
        const { semester, subject, search, category } = req.query;

        let query = `
            SELECT m.*, u.name AS uploader_name 
            FROM study_materials m 
            JOIN users u ON m.uploaded_by = u.id
        `;
        const conditions = [];
        const params = [];

        if (semester) {
            conditions.push('m.semester = ?');
            params.push(semester);
        }

        if (subject) {
            conditions.push('m.subject = ?');
            params.push(subject);
        }

        if (search) {
            conditions.push('(m.title LIKE ? OR m.subject LIKE ? OR m.description LIKE ?)');
            const searchTerm = `%${search}%`;
            params.push(searchTerm, searchTerm, searchTerm);
        }

        if (category) {
            conditions.push('m.category = ?');
            params.push(category);
        }

        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        query += ' ORDER BY m.created_at DESC';

        const [materials] = await db.execute(query, params);
        res.json(materials);
    } catch (error) {
        console.error('Get Materials Error:', error.message);
        res.status(500).json({ message: 'Failed to fetch materials', error: error.message });
    }
};

/**
 * GET /api/materials/:id
 * Fetch a single material by ID with uploader info.
 */
exports.getMaterialById = async (req, res) => {
    try {
        const [rows] = await db.execute(
            `SELECT m.*, u.name AS uploader_name 
             FROM study_materials m 
             JOIN users u ON m.uploaded_by = u.id 
             WHERE m.id = ?`,
            [req.params.id]
        );

        if (rows.length === 0) {
            return res.status(404).json({ message: 'Material not found' });
        }

        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ message: 'Failed to fetch material', error: error.message });
    }
};

/**
 * POST /api/materials/upload
 * Upload a new study material. Requires authentication.
 * File is handled by multer middleware before this runs.
 */
exports.uploadMaterial = async (req, res) => {
    try {
        // Multer attaches the file info to req.file
        if (!req.file) {
            return res.status(400).json({ message: 'No file uploaded' });
        }

        const { title, description, semester, subject, category } = req.body;

        // Basic validation
        if (!title || !semester || !subject) {
            // Clean up the uploaded file if validation fails
            fs.unlinkSync(req.file.path);
            return res.status(400).json({ message: 'Title, semester, and subject are required' });
        }

        const userId = req.user.id;

        const query = `INSERT INTO study_materials
            (title, description, semester, subject, category, file_name, file_path, file_size, uploaded_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
        const values = [title, description || '', semester, subject, category || 'Notes',
            req.file.originalname, req.file.filename, req.file.size, userId];

        if (process.env.UPLOAD_STORAGE === 'database' || (process.env.RENDER && !process.env.UPLOAD_DIR)) {
            await storeDatabaseMaterial(req.file, query, values);
        } else {
            await db.execute(query, values);
        }

        res.status(201).json({ message: 'Material uploaded successfully' });
    } catch (error) {
        // Clean up file if database insert fails
        if (req.file) {
            fs.unlink(req.file.path, () => {});
        }
        if (error.code === 'ER_NET_PACKET_TOO_LARGE') {
            return res.status(413).json({ message: 'This file exceeds the database upload limit.' });
        }
        console.error('Upload Error:', error.message);
        res.status(500).json({ message: 'Upload failed', error: error.message });
    }
};

async function storeDatabaseMaterial(file, query, values) {
    const connection = await db.getConnection();
    try {
        const [[{ packetSize }]] = await connection.query('SELECT @@max_allowed_packet AS packetSize');
        const chunkSize = Math.min(4 * 1024 * 1024, Number(packetSize) - 1024);
        if (chunkSize <= 0) throw new Error('Database packet limit is too small for upload storage');
        const contents = await fs.promises.readFile(file.path);
        await connection.beginTransaction();
        const [created] = await connection.execute(query, values);
        for (let offset = 0; offset < contents.length || offset === 0; offset += chunkSize) {
            await connection.execute(
                'INSERT INTO study_material_file_chunks (material_id, chunk_index, contents) VALUES (?, ?, ?)',
                [created.insertId, offset / chunkSize, contents.subarray(offset, offset + chunkSize)]
            );
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
    await fs.promises.unlink(file.path).catch(error => console.error('Could not remove temporary upload:', error.code));
}

/**
 * DELETE /api/materials/:id
 * Delete a material. Only the uploader or an admin (role_id 2) can delete.
 */
exports.deleteMaterial = async (req, res) => {
    try {
        const materialId = req.params.id;
        const userId = req.user.id;
        const userRole = req.user.role;

        // Fetch the material to check ownership and get file path
        const [rows] = await db.execute('SELECT * FROM study_materials WHERE id = ?', [materialId]);

        if (rows.length === 0) {
            return res.status(404).json({ message: 'Material not found' });
        }

        const material = rows[0];

        // Authorization: only uploader or admin can delete
        if (material.uploaded_by !== userId && userRole !== 2) {
            return res.status(403).json({ message: 'Not authorized to delete this material' });
        }

        await db.execute('DELETE FROM study_materials WHERE id = ?', [materialId]);
        const filePath = path.join(uploadDir, path.basename(material.file_path));
        await fs.promises.unlink(filePath).catch((error) => {
            if (error.code !== 'ENOENT') console.error('Could not remove material file:', error.code);
        });

        res.json({ message: 'Material deleted successfully' });
    } catch (error) {
        console.error('Delete Error:', error.message);
        res.status(500).json({ message: 'Delete failed', error: error.message });
    }
};

/**
 * GET /api/materials/download/:id
 * Download a material file and increment the download count.
 */
exports.downloadMaterial = async (req, res) => {
    try {
        const materialId = req.params.id;

        const [rows] = await db.execute('SELECT * FROM study_materials WHERE id = ?', [materialId]);

        if (rows.length === 0) {
            return res.status(404).json({ message: 'Material not found' });
        }

        const material = rows[0];
        const filePath = path.join(uploadDir, path.basename(material.file_path));

        const [chunks] = await db.execute(
            'SELECT contents FROM study_material_file_chunks WHERE material_id = ? ORDER BY chunk_index', [materialId]
        );
        const [[legacy]] = chunks.length ? [[]] : await db.execute('SELECT contents FROM study_material_files WHERE material_id = ?', [materialId]);
        if (chunks.length || legacy) {
            res.attachment(material.file_name);
            res.set('X-Content-Type-Options', 'nosniff');
            await db.execute('UPDATE study_materials SET download_count = download_count + 1 WHERE id = ?', [materialId]);
            return res.send(legacy?.contents ?? Buffer.concat(chunks.map(chunk => chunk.contents)));
        }

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ message: 'File not found on server' });
        }

        // Increment download count
        await db.execute(
            'UPDATE study_materials SET download_count = download_count + 1 WHERE id = ?',
            [materialId]
        );

        // Send the file with original filename
        res.download(filePath, material.file_name);
    } catch (error) {
        console.error('Download Error:', error.message);
        res.status(500).json({ message: 'Download failed', error: error.message });
    }
};
