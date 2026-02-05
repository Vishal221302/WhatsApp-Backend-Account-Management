const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const ClientManager = require('./services/ClientManager');
const sessionRoutes = require('./routes/sessionRoutes');
const authRoutes = require('./routes/authRoutes');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

io.on('connection', (socket) => {
    socket.emit('me', socket.id);

    socket.on('disconnect', () => {
        socket.broadcast.emit("callEnded");
    });

    socket.on("callUser", (data) => {
        console.log(`[Signaling] callUser from ${socket.id} to ALL (Broadcast)`);
        // Broadcast to all clients for now since we don't have a map of WhatsAppID -> SocketID
        // This allows any connected dashboard to pick up the call
        socket.broadcast.emit("callUser", {
            signal: data.signalData,
            from: data.from,
            name: data.name
        });
    });

    socket.on("answerCall", (data) => {
        console.log(`[Signaling] answerCall from ${socket.id} to ${data.to}`);
        io.to(data.to).emit("callAccepted", data.signal);
    });

    // Handle ICE candidates
    socket.on("ice-candidate", (data) => {
        console.log(`[Signaling] ice-candidate from ${socket.id} to ${data.to}`);
        io.to(data.to).emit("ice-candidate", data.candidate);
    });

    socket.on("endCall", (data) => {
        console.log(`[Signaling] endCall from ${socket.id} to ${data.to}`);
        io.to(data.to).emit("callEnded");
    });
});

app.use(cors());
app.use(express.json());

// Initialize Client Manager
const clientManager = new ClientManager(io);
clientManager.restoreSessions();

// Middleware to inject clientManager
app.use((req, res, next) => {
    req.clientManager = clientManager;
    next();
});

app.use('/api/sessions', sessionRoutes);
app.use('/api/auth', authRoutes);

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
