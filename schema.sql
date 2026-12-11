-- ══════════════════════════════════════════
-- CampusFlow — MySQL Database Schema
-- Select the target database before importing this schema.
-- Usage: mysql [connection options] campusflow < schema.sql
-- ══════════════════════════════════════════

-- ──── Roles Table ────
CREATE TABLE IF NOT EXISTS roles (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL UNIQUE
);

-- Seed default roles
INSERT IGNORE INTO roles (id, name) VALUES
    (1, 'student'),
    (2, 'admin');

-- ──── Users Table ────
CREATE TABLE IF NOT EXISTS users (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    roll_no VARCHAR(50),
    role_id INT DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id) REFERENCES roles(id)
);

-- ──── Mess Menu Table ────
CREATE TABLE IF NOT EXISTS mess_menu (
    id INT PRIMARY KEY AUTO_INCREMENT,
    day_of_week VARCHAR(20) NOT NULL UNIQUE,
    breakfast TEXT,
    lunch TEXT,
    dinner TEXT
);

INSERT IGNORE INTO mess_menu (day_of_week) VALUES
    ('Monday'), ('Tuesday'), ('Wednesday'), ('Thursday'), ('Friday'), ('Saturday'), ('Sunday');


-- ──── Placements Table ────
CREATE TABLE IF NOT EXISTS placements (
    id INT PRIMARY KEY AUTO_INCREMENT,
    company_name VARCHAR(150) NOT NULL,
    role VARCHAR(100) NOT NULL,
    salary VARCHAR(50),
    deadline DATE,
    location VARCHAR(100),
    application_url VARCHAR(2048),
    status VARCHAR(20) DEFAULT 'Open',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_placements_deadline (deadline)
);


-- ──── Bus Schedule Table ────
CREATE TABLE IF NOT EXISTS bus_schedule (
    id INT PRIMARY KEY AUTO_INCREMENT,
    route_name VARCHAR(100) NOT NULL,
    departure_time TIME NOT NULL,
    arrival_time TIME,
    bus_number VARCHAR(20),
    KEY idx_bus_departure (departure_time)
);


-- ──── Announcements Table ────
CREATE TABLE IF NOT EXISTS announcements (
    id INT PRIMARY KEY AUTO_INCREMENT,
    title VARCHAR(200) NOT NULL,
    content TEXT NOT NULL,
    tag VARCHAR(50),
    created_by INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- ──── Chat History Table (for AI conversations) ────
CREATE TABLE IF NOT EXISTS chat_history (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    KEY idx_chat_user (user_id)
);

-- ──── Study Materials Table ────
CREATE TABLE IF NOT EXISTS study_materials (
    id INT PRIMARY KEY AUTO_INCREMENT,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    semester INT NOT NULL,
    subject VARCHAR(100) NOT NULL,
    category VARCHAR(50) DEFAULT 'Notes',
    file_name VARCHAR(255) NOT NULL,
    file_path VARCHAR(255) NOT NULL,
    file_size BIGINT DEFAULT 0,
    uploaded_by INT NOT NULL,
    download_count INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_materials_semester (semester),
    KEY idx_materials_subject (subject),
    KEY idx_materials_category (category),
    KEY idx_materials_uploader (uploaded_by)
);

-- ──── Persistent Study Material Files ────
CREATE TABLE IF NOT EXISTS study_material_files (
    material_id INT PRIMARY KEY,
    contents LONGBLOB NOT NULL,
    FOREIGN KEY (material_id) REFERENCES study_materials(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS study_material_file_chunks (
    material_id INT NOT NULL,
    chunk_index INT NOT NULL,
    contents MEDIUMBLOB NOT NULL,
    PRIMARY KEY (material_id, chunk_index),
    FOREIGN KEY (material_id) REFERENCES study_materials(id) ON DELETE CASCADE
);

-- ──── Password Reset Tokens Table ────
CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    token VARCHAR(255) NOT NULL,
    expires_at DATETIME NOT NULL,
    used TINYINT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_reset_token (token)
);

-- ──── Notifications Table ────
CREATE TABLE IF NOT EXISTS notifications (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    read_status TINYINT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_notifications_user (user_id),
    KEY idx_notifications_read (read_status)
);

-- ──── Bus Locations Table (Live Tracking) ────
CREATE TABLE IF NOT EXISTS bus_locations (
    id INT PRIMARY KEY AUTO_INCREMENT,
    bus_id INT NOT NULL,
    latitude DECIMAL(10, 8),
    longitude DECIMAL(11, 8),
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (bus_id) REFERENCES bus_schedule(id) ON DELETE CASCADE
);

-- ──── Bookmarks Table (Placement Tracker + Resource Bookmarks) ────
CREATE TABLE IF NOT EXISTS bookmarks (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    item_type VARCHAR(50) NOT NULL,
    item_id INT NOT NULL,
    status VARCHAR(50) DEFAULT 'Saved',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE KEY unique_bookmark (user_id, item_type, item_id),
    KEY idx_bookmarks_user (user_id)
);

-- ──── Feedback Table ────
CREATE TABLE IF NOT EXISTS feedback (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    category VARCHAR(50) NOT NULL,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    rating INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ──── Lost & Found Table ────
CREATE TABLE IF NOT EXISTS lost_found (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    type ENUM('lost', 'found') NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    location VARCHAR(200),
    contact VARCHAR(100),
    status ENUM('open', 'claimed', 'closed') DEFAULT 'open',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_lost_found_status (status)
);

-- ──── Campus Events Table ────
CREATE TABLE IF NOT EXISTS events (
    id INT PRIMARY KEY AUTO_INCREMENT,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    event_date DATETIME NOT NULL,
    location VARCHAR(200),
    organizer VARCHAR(100),
    category VARCHAR(50),
    created_by INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    KEY idx_events_date (event_date)
);

-- ──── Marketplace Listings Table ────
CREATE TABLE IF NOT EXISTS marketplace (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    price DECIMAL(10, 2),
    category VARCHAR(50),
    contact VARCHAR(100),
    status ENUM('available', 'sold') DEFAULT 'available',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    KEY idx_marketplace_status (status)
);

-- Listing conversations and messages
CREATE TABLE IF NOT EXISTS listing_chat_threads (
    id INT PRIMARY KEY AUTO_INCREMENT,
    listing_type ENUM('lost_found', 'marketplace') NOT NULL,
    listing_id INT NOT NULL,
    listing_title VARCHAR(200) NOT NULL,
    owner_id INT NOT NULL,
    inquirer_id INT NOT NULL,
    last_message_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY unique_listing_chat (listing_type, listing_id, inquirer_id),
    KEY idx_listing_chat_owner (owner_id, last_message_at, id),
    KEY idx_listing_chat_inquirer (inquirer_id, last_message_at, id),
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (inquirer_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS listing_chat_messages (
    id INT PRIMARY KEY AUTO_INCREMENT,
    thread_id INT NOT NULL,
    sender_id INT NOT NULL,
    client_id CHAR(36) NOT NULL,
    body VARCHAR(2000) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    read_at DATETIME(6),
    UNIQUE KEY unique_chat_send (thread_id, sender_id, client_id),
    KEY idx_chat_message_timeline (thread_id, created_at, id),
    KEY idx_chat_message_unread (thread_id, read_at, sender_id),
    FOREIGN KEY (thread_id) REFERENCES listing_chat_threads(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
);
