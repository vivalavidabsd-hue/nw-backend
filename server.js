require('dotenv').config(); // 👈 must be first
const express = require('express')
const http = require('http');
const WebSocket = require('ws');
const { Server } = require('socket.io');
const { ExpressPeerServer } = require('peer');
const app = express();

// packages
const fileUpload = require('express-fileupload');
const cookieParser = require('cookie-parser');
const cors = require('cors');

// connection to DB and cloudinary
const { connectDB } = require('./config/database');
const { cloudinaryConnect } = require('./config/cloudinary');

// routes
const userRoutes = require('./routes/user');
const profileRoutes = require('./routes/profile');
const paymentRoutes = require('./routes/payments');
const courseRoutes = require('./routes/course');
const referralRoutes = require('./routes/referral');
const withdrawalRoutes = require('./routes/withdrawal');
const liveSessionRoutes = require('./routes/liveSession');
const attendanceRoutes = require('./routes/attendance');
const performanceRoutes = require('./routes/performance');
const notificationsRoutes = require('./routes/notifications');
const installmentRoutes = require('./routes/installment');
const adminRoutes = require('./routes/admin');
const holidayRoutes = require('./routes/holidays');
const calendarRoutes = require('./routes/calendar');
const instructorMeetingRoutes = require('./routes/instructorMeeting');


// middleware 
app.use(express.json()); // to parse json body
app.use(cookieParser());
app.use(
    cors({
        // origin: 'http://localhost:5173', // frontend link
        origin: "*",
        credentials: true
    })
);
app.use(
    fileUpload({
        useTempFiles: true,
        tempFileDir: '/tmp'
    })
)


const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

// --- NW NVR WebSocket Proxy ---
const NVR_STREAMER = process.env.NVR_STREAMER_URL || 'ws://127.0.0.1:8090/ws';
const wss = new WebSocket.Server({ noServer: true });

server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname === '/nvr-ws') {
        wss.handleUpgrade(request, socket, head, (clientWs) => {
            // Proxy: client <-> streamer
            const streamerWs = new WebSocket(NVR_STREAMER);
            const pendingMessages = [];

            streamerWs.on('open', () => {
                // Flush any buffered messages
                while (pendingMessages.length > 0) {
                    streamerWs.send(pendingMessages.shift());
                }
                // Forward messages from streamer to client
                streamerWs.on('message', (data) => {
                    if (clientWs.readyState === WebSocket.OPEN) {
                        clientWs.send(typeof data === 'string' ? data : data.toString());
                    }
                });
            });

            streamerWs.on('error', (err) => {
                console.error('NVR streamer connection error:', err.message);
                if (clientWs.readyState === WebSocket.OPEN) {
                    clientWs.send(JSON.stringify({ type: 'error', message: 'Streamer unreachable' }));
                    clientWs.close();
                }
            });

            streamerWs.on('close', () => {
                if (clientWs.readyState === WebSocket.OPEN) {
                    clientWs.close();
                }
            });

            // Forward messages from client to streamer
            clientWs.on('message', (data) => {
                if (streamerWs.readyState === WebSocket.OPEN) {
                    streamerWs.send(data);
                } else {
                    pendingMessages.push(data.toString());
                }
            });

            clientWs.on('close', () => {
                if (streamerWs.readyState === WebSocket.OPEN) {
                    streamerWs.close();
                }
            });

            clientWs.on('error', () => {
                if (streamerWs.readyState === WebSocket.OPEN) {
                    streamerWs.close();
                }
            });
        });
    } else {
        socket.destroy();
    }
});
// --- End NVR WebSocket Proxy ---

// --- PeerChat: PeerJS Signaling Server ---
const peerServer = ExpressPeerServer(server, {
    path: '/peerchat',
    allow_discovery: false,
    generateClientId: (id) => id,
    proxied: true,
});
app.use('/peerjs', peerServer);
console.log('[PeerChat] PeerJS server mounted at /peerjs/peerchat');

// --- PeerChat: Socket.io Signaling ---
const io = new Server(server, {
    path: '/peerchat-signal',
    cors: { origin: '*', credentials: true },
    transports: ['websocket', 'polling'],
});
const peerchatNsp = require('./socket/peerchatSignaling')(io);

// --- PeerChat: REST Routes ---
const peerchatRoutes = require('./routes/peerchat');
const { setSignalingRef } = require('./controllers/peerchatController');
setSignalingRef(peerchatNsp);

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server Started on PORT ${PORT} - accessible on all network interfaces`);
});

// connections
connectDB();
cloudinaryConnect();

// mount route
app.use('/api/v1/auth', userRoutes);
app.use('/api/v1/profile', profileRoutes);
app.use('/api/v1/payment', paymentRoutes);
app.use('/api/v1/course', courseRoutes);
app.use('/api/v1/referral', referralRoutes);
app.use('/api/v1/withdrawal', withdrawalRoutes);
app.use('/api/v1/live', liveSessionRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/performance', performanceRoutes);
app.use('/api/v1/notifications', notificationsRoutes);
app.use('/api/v1/installment', installmentRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/holidays', holidayRoutes);
app.use('/api/v1/calendar', calendarRoutes);
app.use('/api/v1/instructor-meetings', instructorMeetingRoutes);
app.use('/api/v1/peerchat', peerchatRoutes);




// Default Route
app.get('/', (req, res) => {
    // console.log('Your server is up and running..!');
    res.send(`<div>
    This is Default Route  
    <p>Everything is OK</p>
    </div>`);
})