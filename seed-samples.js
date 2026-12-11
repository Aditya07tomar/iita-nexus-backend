require('dotenv').config();

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('./src/config/db');

const sampleName = 'CampusFlow Sample Account';
const sampleEmail = 'campusflow-sample@example.invalid';

async function addSample(connection, table, row, key) {
    const keyColumns = Object.keys(key);
    const [existing] = await connection.query(
        'SELECT id FROM ?? WHERE ' + keyColumns.map(() => '?? = ?').join(' AND '),
        [table, ...keyColumns.flatMap(column => [column, key[column]])]
    );
    if (existing.length) return existing[0].id;

    const [created] = await connection.query('INSERT INTO ?? SET ?', [table, row]);
    return created.insertId;
}

async function seedSamples(connection, adminEmail) {
    const demoId = await addSample(connection, 'users', {
        name: sampleName,
        email: sampleEmail,
        password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10),
        role_id: 1
    }, { email: sampleEmail, name: sampleName });

    const [[dates]] = await connection.query(`
        SELECT DATE_FORMAT(CURRENT_DATE + INTERVAL 21 DAY, '%Y-%m-%d') AS deadline,
               DATE_FORMAT(CURRENT_DATE + INTERVAL 10 DAY, '%Y-%m-%d 16:30:00') AS eventDate
    `);
    const menus = [
        ['Monday', 'Poha and tea', 'Dal, rice and salad', 'Paneer and roti'],
        ['Tuesday', 'Idli and sambar', 'Rajma and rice', 'Mixed vegetables and roti'],
        ['Wednesday', 'Paratha and curd', 'Vegetable pulao', 'Chana masala and rice'],
        ['Thursday', 'Upma and tea', 'Kadhi and rice', 'Dal tadka and roti'],
        ['Friday', 'Dosa and chutney', 'Chole and rice', 'Vegetable noodles'],
        ['Saturday', 'Puri and potato curry', 'Vegetable biryani', 'Palak paneer and roti'],
        ['Sunday', 'Sandwich and fruit', 'Dal, rice and vegetables', 'Mixed vegetable curry']
    ];
    for (const [day, breakfast, lunch, dinner] of menus) {
        await connection.execute(`
            UPDATE mess_menu
            SET breakfast = COALESCE(NULLIF(breakfast, ''), ?),
                lunch = COALESCE(NULLIF(lunch, ''), ?),
                dinner = COALESCE(NULLIF(dinner, ''), ?)
            WHERE day_of_week = ?
        `, [`Sample: ${breakfast}`, `Sample: ${lunch}`, `Sample: ${dinner}`, day]);
    }

    const placementId = await addSample(connection, 'placements', {
        company_name: 'Sample: Campus Demo Labs', role: 'Software Engineering Intern',
        salary: 'Illustrative stipend', deadline: dates.deadline, location: 'Remote', status: 'Open'
    }, { company_name: 'Sample: Campus Demo Labs', role: 'Software Engineering Intern' });

    await addSample(connection, 'placements', {
        company_name: 'Sample: Example Research Studio', role: 'Data Analyst Intern',
        deadline: dates.deadline, location: 'Campus', status: 'Closed'
    }, { company_name: 'Sample: Example Research Studio', role: 'Data Analyst Intern' });

    for (const [bus_number, departure_time, arrival_time] of [
        ['DEMO-01', '09:00:00', '09:30:00'],
        ['DEMO-02', '15:00:00', '15:30:00'],
        ['DEMO-03', '20:30:00', '21:00:00']
    ]) {
        await addSample(connection, 'bus_schedule', {
            route_name: 'Sample: Campus Gate to City Centre', bus_number, departure_time, arrival_time
        }, { bus_number, route_name: 'Sample: Campus Gate to City Centre' });
    }

    await addSample(connection, 'announcements', {
        title: 'Sample: Welcome to CampusFlow',
        content: 'This example shows how campus announcements appear. It is for demonstration only.',
        tag: 'Sample', created_by: demoId
    }, { title: 'Sample: Welcome to CampusFlow' });

    await addSample(connection, 'events', {
        title: 'Sample: Campus Coding Workshop', description: 'A demonstration event with no registration.',
        event_date: dates.eventDate, location: 'Example seminar room', organizer: 'Sample Coding Club',
        category: 'workshop', created_by: demoId
    }, { title: 'Sample: Campus Coding Workshop' });

    await addSample(connection, 'feedback', {
        user_id: demoId, category: 'Library', title: 'Sample: Library hours',
        message: 'Example suggestion: keep the reading room open later during exam week.', rating: 4
    }, { user_id: demoId, title: 'Sample: Library hours' });

    for (const [type, title, status] of [
        ['lost', 'Sample: Blue water bottle', 'open'],
        ['found', 'Sample: Black notebook', 'claimed']
    ]) {
        await addSample(connection, 'lost_found', {
            user_id: demoId, type, title, description: 'Example listing. No real item or contact.',
            location: 'Example common area', status
        }, { user_id: demoId, title });
    }

    await addSample(connection, 'marketplace', {
        user_id: demoId, title: 'Sample: Used algorithms textbook', description: 'Example listing. No item is for sale.',
        price: 350, category: 'Books', status: 'available'
    }, { user_id: demoId, title: 'Sample: Used algorithms textbook' });

    if (adminEmail) {
        const [[admin]] = await connection.execute('SELECT id FROM users WHERE email = ? AND role_id = 2', [adminEmail]);
        if (!admin) throw new Error('The selected sample recipient must already be an administrator.');

        await addSample(connection, 'notifications', {
            user_id: admin.id, title: 'Sample: CampusFlow welcome', message: 'An example notification for your admin account.'
        }, { user_id: admin.id, title: 'Sample: CampusFlow welcome' });

        await addSample(connection, 'bookmarks', {
            user_id: admin.id, item_type: 'placement', item_id: placementId, status: 'Saved'
        }, { user_id: admin.id, item_type: 'placement', item_id: placementId });

        await addSample(connection, 'chat_history', {
            user_id: admin.id, question: 'Sample: How can I find the weekly mess menu?',
            answer: 'Sample answer: Open Mess Menu in the CampusFlow sidebar to see each day’s meals.'
        }, { user_id: admin.id, question: 'Sample: How can I find the weekly mess menu?' });
    }
}

async function main() {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        await seedSamples(connection, process.env.SAMPLE_ADMIN_EMAIL);
        await connection.commit();
        console.log('CampusFlow sample data is ready.');
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

main().catch(error => {
    console.error('Sample data setup failed:', error.code || error.message);
    process.exitCode = 1;
}).finally(() => db.end());
