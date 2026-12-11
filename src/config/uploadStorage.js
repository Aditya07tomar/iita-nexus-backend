const fs = require('fs');
const path = require('path');

const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads/study-materials');
fs.mkdirSync(uploadDir, { recursive: true });

module.exports = { uploadDir };
