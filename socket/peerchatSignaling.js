/**
 * PeerChat WebRTC Signaling Server
 * Relays SDP offers/answers and ICE candidates between peers.
 * Does NOT store or relay messages — purely for connection setup.
 */

// Map<roomId, Set<peerId>>
const rooms = new Map();

// Map<peerId, Set<roomId>>
const peerRooms = new Map();

module.exports = function initPeerChatSignaling(io) {
  const peerchat = io.of('/peerchat-signal');

  peerchat.on('connection', (socket) => {
    let peerId = null;

    socket.on('register', ({ userId, username }) => {
      peerId = userId;
      socket.data.userId = userId;
      socket.data.username = username;
      console.log(`[PeerChat] ${username} (${userId}) connected`);
    });

    socket.on('join-room', ({ roomId }) => {
      if (!peerId || !roomId) return;

      socket.join(roomId);

      if (!rooms.has(roomId)) {
        rooms.set(roomId, new Set());
      }
      rooms.get(roomId).add(peerId);

      if (!peerRooms.has(peerId)) {
        peerRooms.set(peerId, new Set());
      }
      peerRooms.get(peerId).add(roomId);

      // Notify existing peers about the new peer
      const peers = Array.from(rooms.get(roomId));
      socket.to(roomId).emit('peer-joined', {
        peerId,
        username: socket.data.username,
        peers,
      });

      // Tell the new peer about existing peers
      socket.emit('room-peers', {
        roomId,
        peers: peers.filter((p) => p !== peerId),
      });

      console.log(`[PeerChat] ${peerId} joined room ${roomId} (${peers.length} peers)`);
    });

    socket.on('leave-room', ({ roomId }) => {
      if (!peerId || !roomId) return;

      handleLeaveRoom(socket, peerId, roomId);
    });

    socket.on('signal', ({ to, signal }) => {
      if (!peerId) return;

      // Find the target peer's socket and relay the signal
      for (const [, s] of peerchat.sockets) {
        if (s.data.userId === to) {
          s.emit('signal', { from: peerId, signal });
          break;
        }
      }
    });

    socket.on('disconnect', () => {
      if (!peerId) return;

      // Leave all rooms
      const joinedRooms = peerRooms.get(peerId);
      if (joinedRooms) {
        for (const roomId of joinedRooms) {
          handleLeaveRoom(socket, peerId, roomId);
        }
        peerRooms.delete(peerId);
      }

      console.log(`[PeerChat] ${peerId} disconnected`);
    });
  });

  function handleLeaveRoom(socket, pid, roomId) {
    socket.leave(roomId);

    const room = rooms.get(roomId);
    if (room) {
      room.delete(pid);
      if (room.size === 0) {
        rooms.delete(roomId);
      } else {
        // Notify remaining peers
        socket.to(roomId).emit('peer-left', {
          peerId: pid,
          username: socket.data.username,
          peers: Array.from(room),
        });
      }
    }

    const pRooms = peerRooms.get(pid);
    if (pRooms) {
      pRooms.delete(roomId);
      if (pRooms.size === 0) {
        peerRooms.delete(pid);
      }
    }

    console.log(`[PeerChat] ${pid} left room ${roomId}`);
  }

  // Expose for REST endpoint to check online peers
  peerchat.getOnlinePeers = (roomId) => {
    const room = rooms.get(roomId);
    return room ? Array.from(room) : [];
  };

  return peerchat;
};
