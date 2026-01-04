const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
    res.status(200).send('OK');
});

let users = {}; // {socketId: userDetails}
let waitingUsers = {
    anyone: [],
    male: [],
    female: [],
    trans: []
};

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    // 1. Join/Register
    socket.on('join', (userDetails) => {
        const id = uuidv4();
        users[socket.id] = {
            ...userDetails,
            id,
            socketId: socket.id,
            status: 'online',
            currentChatPartner: null
        };
        socket.emit('joined', users[socket.id]);
        io.emit('userListUpdate', Object.values(users));
    });

    // 2. Random Matchmaking
    socket.on('startRandomChat', (genderPreference) => {
        const currentUser = users[socket.id];
        if (!currentUser) return;

        // Disconnect from existing chat if any
        if (currentUser.currentChatPartner) {
            disconnectFromPartner(socket.id);
        }

        const pool = waitingUsers[genderPreference] || waitingUsers.anyone;

        // Find a match
        let matchIndex = -1;
        if (genderPreference === 'anyone') {
            matchIndex = pool.findIndex(sid => sid !== socket.id);
        } else {
            // If looking for specific gender, we need to match their preference too or just any of that gender
            matchIndex = pool.findIndex(sid => sid !== socket.id);
        }

        if (matchIndex !== -1) {
            const partnerSocketId = pool.splice(matchIndex, 1)[0];
            const partnerUser = users[partnerSocketId];

            if (partnerUser) {
                currentUser.currentChatPartner = partnerSocketId;
                partnerUser.currentChatPartner = socket.id;

                socket.emit('chatStarted', partnerUser);
                io.to(partnerSocketId).emit('chatStarted', currentUser);
            }
        } else {
            if (!pool.includes(socket.id)) {
                pool.push(socket.id);
            }
            socket.emit('waitingForMatch');
        }
    });

    // 3. Private Messaging
    socket.on('sendMessage', ({ toId, message }) => {
        const fromUser = users[socket.id];
        if (fromUser) {
            io.to(toId).emit('receiveMessage', {
                from: socket.id,
                fromName: fromUser.name,
                message,
                timestamp: new Date()
            });
        }
    });

    // 4. Manual Personal Chat
    socket.on('startPersonalChat', (targetSocketId) => {
        const currentUser = users[socket.id];
        const targetUser = users[targetSocketId];
        if (currentUser && targetUser) {
            socket.emit('personalChatReady', targetUser);
        }
    });

    // Disconnect handler
    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        disconnectFromPartner(socket.id);

        // Remove from waiting queues
        Object.keys(waitingUsers).forEach(key => {
            waitingUsers[key] = waitingUsers[key].filter(sid => sid !== socket.id);
        });

        if (users[socket.id]) {
            const user = users[socket.id];
            user.status = 'offline';
            io.emit('userListUpdate', Object.values(users));
            // Optional: Keep in list for a while or remove
            delete users[socket.id];
        }
    });

    function disconnectFromPartner(socketId) {
        const user = users[socketId];
        if (user && user.currentChatPartner) {
            const partnerId = user.currentChatPartner;
            const partnerUser = users[partnerId];
            if (partnerUser) {
                partnerUser.currentChatPartner = null;
                io.to(partnerId).emit('partnerDisconnected');
            }
            user.currentChatPartner = null;
        }
    }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
