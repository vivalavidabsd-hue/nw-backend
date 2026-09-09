const mongoose = require("mongoose");

const instructorMeetingSchema = new mongoose.Schema({
  // Unique room ID — format: nw-instructor-{timestamp}-{random}
  roomId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  // Meeting title (optional, user-provided)
  title: {
    type: String,
    trim: true,
    default: "",
  },
  // Creator (instructor who created the meeting)
  creator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  // Meeting type — "meeting" uses Mirotalk P2P, "broadcast" uses Mirotalk BRO
  type: {
    type: String,
    enum: ["meeting", "broadcast"],
    default: "meeting",
  },
  // Invited instructors (only these users see the meeting)
  invitedUsers: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  // Meeting status
  status: {
    type: String,
    enum: ["waiting", "live", "ended"],
    default: "waiting",
  },
  // Participants who joined (ref User)
  participants: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  ],
  // Timestamps
  createdAt: {
    type: Date,
    default: Date.now,
  },
  startedAt: {
    type: Date,
  },
  endedAt: {
    type: Date,
  },
}, { timestamps: true });

module.exports = mongoose.model("InstructorMeeting", instructorMeetingSchema);
