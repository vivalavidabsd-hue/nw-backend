const mongoose = require("mongoose");

const liveSessionSchema = new mongoose.Schema({
  // The MiroTalk room ID — format: nw-live-{courseId}-s{slotIndex}
  roomId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  // Course this live session belongs to
  course: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Course",
    required: true,
  },
  // Instructor who started the session
  instructor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  // Slot index (for multi-slot courses)
  slotIndex: {
    type: Number,
    default: 0,
  },
  // Session status
  status: {
    type: String,
    enum: ["live", "ended"],
    default: "live",
  },
  // Participants who joined (ref User)
  participants: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  // Real-time presence: userId -> lastSeenAt (kept fresh by student heartbeats)
  presence: {
    type: Map,
    of: Date,
    default: {},
  },
  // New: Track join/leave times for each participant for attendance calculation
  participantSessions: [
    {
      user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
      },
      joinTime: Date,
      leaveTime: Date,
      totalMinutes: {
        type: Number,
        default: 0
      }
    }
  ],
  // Timestamps
  startedAt: {
    type: Date,
    default: Date.now,
  },
  endedAt: {
    type: Date,
  },
  // New: Session duration in minutes (calculated when ended)
  durationMinutes: {
    type: Number
  }
});

module.exports = mongoose.model("LiveSession", liveSessionSchema);
