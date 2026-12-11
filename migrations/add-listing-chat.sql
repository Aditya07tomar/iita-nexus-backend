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
