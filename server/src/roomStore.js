/**
 * PeerTunnel: Bounded Ephemeral 2-Peer Room Store
 *
 * Guarantees:
 * - Cryptographically random UUID v4 Room IDs
 * - Strict 2-Peer Cap (1 Sender + 1 Receiver; 3rd peer blocked with ROOM_FULL)
 * - Bounded Max Active Rooms (prevents memory OOM DoS)
 * - 10-minute automatic TTL eviction
 */

const crypto = require('crypto');

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class RoomStore {
  constructor(options = {}) {
    this.rooms = new Map();
    this.maxRooms = options.maxRooms || Number(process.env.MAX_ROOMS) || 5000;
    this.roomTtlMs = options.roomTtlMs || 10 * 60 * 1000; // 10 minutes
    this.onExpire = typeof options.onExpire === 'function' ? options.onExpire : null;

    this.sweeperInterval = setInterval(() => this.sweepExpired(), 60 * 1000);
    if (this.sweeperInterval.unref) this.sweeperInterval.unref();
  }

  isValidRoomId(roomId) {
    return typeof roomId === 'string' && UUID_V4_REGEX.test(roomId);
  }

  createRoom(senderSocket) {
    if (this.rooms.size >= this.maxRooms) {
      this.sweepExpired();
    }
    if (this.rooms.size >= this.maxRooms) {
      return { ok: false, code: "CAPACITY_REACHED", message: "Server room capacity reached. Try again shortly." };
    }

    const roomId = crypto.randomUUID();
    const now = Date.now();
    this.rooms.set(roomId, {
      id: roomId,
      sender: senderSocket,
      receiver: null,
      createdAt: now,
      expiresAt: now + this.roomTtlMs
    });

    return { ok: true, roomId, expiresAt: now + this.roomTtlMs };
  }

  joinRoom(roomId, receiverSocket) {
    if (!this.isValidRoomId(roomId)) {
      return { ok: false, code: "INVALID_ROOM_ID", message: "Invalid tunnel room ID." };
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, code: "ROOM_NOT_FOUND", message: "Tunnel room does not exist or sender disconnected." };
    }

    if (Date.now() >= room.expiresAt) {
      this.closeRoom(roomId);
      if (this.onExpire) {
        this.onExpire(room);
      }
      return { ok: false, code: "ROOM_EXPIRED", message: "Tunnel room has expired." };
    }

    if (room.receiver !== null) {
      return { ok: false, code: "ROOM_FULL", message: "This tunnel already has 2 active peers." };
    }

    room.receiver = receiverSocket;
    return { ok: true, room };
  }

  getPeer(roomId, socket) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    if (room.sender === socket) return room.receiver;
    if (room.receiver === socket) return room.sender;
    return null;
  }

  leaveRoom(roomId, socket) {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    if (room.sender === socket) {
      const receiver = room.receiver;
      this.rooms.delete(roomId);
      return { role: 'sender', peerToNotify: receiver };
    }

    if (room.receiver === socket) {
      room.receiver = null;
      return { role: 'receiver', peerToNotify: room.sender };
    }

    return null;
  }

  closeRoom(roomId) {
    this.rooms.delete(roomId);
  }

  sweepExpired() {
    const now = Date.now();
    for (const [roomId, room] of this.rooms.entries()) {
      if (now >= room.expiresAt) {
        this.rooms.delete(roomId);
        if (this.onExpire) {
          this.onExpire(room);
        }
      }
    }
  }

  stop() {
    if (this.sweeperInterval) {
      clearInterval(this.sweeperInterval);
      this.sweeperInterval = null;
    }
    this.rooms.clear();
  }
}

module.exports = RoomStore;
