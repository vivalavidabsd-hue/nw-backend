const InstructorMeeting = require("../models/InstructorMeeting");
const User = require("../models/user");
const crypto = require("crypto");

// Mirotalk hosts
const MIROTALK_P2P = process.env.MIROTALK_HOST || "https://127.0.0.1:3100";
const MIROTALK_BRO = process.env.MIROTALK_BRO_HOST || "https://127.0.0.1:3016";

function getMirotalkHost(type) {
  return type === "broadcast" ? MIROTALK_BRO : MIROTALK_P2P;
}

// Create a new instructor meeting
exports.createMeeting = async (req, res) => {
  try {
    const { title, type, invitedUsers } = req.body;
    const userId = req.user.id;

    // Generate unique room ID
    const roomId = `nw-instructor-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

    // Validate invitedUsers — must be instructor IDs
    let validInvites = [];
    if (invitedUsers && invitedUsers.length > 0) {
      const instructors = await User.find({
        _id: { $in: invitedUsers },
        accountType: "Instructor",
      }).select("_id");
      validInvites = instructors.map((i) => i._id);
    }

    const meeting = await InstructorMeeting.create({
      roomId,
      title: title || `Meeting with ${req.user.email}`,
      creator: userId,
      type: type === "broadcast" ? "broadcast" : "meeting",
      invitedUsers: validInvites,
      status: "waiting",
    });

    const mirotalkHost = getMirotalkHost(meeting.type);
    const mirotalkUrl = `${mirotalkHost}/join?room=${roomId}`;

    res.status(201).json({
      success: true,
      data: {
        meeting,
        mirotalkUrl,
        roomId,
      },
    });
  } catch (error) {
    console.error("Create meeting error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create meeting",
      error: error.message,
    });
  }
};

// List my meetings (created by me or invited to)
exports.getMyMeetings = async (req, res) => {
  try {
    const userId = req.user.id;

    const meetings = await InstructorMeeting.find({
      $or: [
        { creator: userId },
        { invitedUsers: userId },
      ],
      status: { $ne: "ended" }, // exclude ended by default
    })
      .populate("creator", "firstName lastName email image")
      .populate("invitedUsers", "firstName lastName email image")
      .populate("participants", "firstName lastName email image")
      .sort({ createdAt: -1 })
      .limit(50);

    // Also fetch recent ended meetings (last 24h)
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const endedMeetings = await InstructorMeeting.find({
      $or: [
        { creator: userId },
        { invitedUsers: userId },
      ],
      status: "ended",
      endedAt: { $gte: since },
    })
      .populate("creator", "firstName lastName email image")
      .populate("invitedUsers", "firstName lastName email image")
      .populate("participants", "firstName lastName email image")
      .sort({ endedAt: -1 })
      .limit(20);

    res.status(200).json({
      success: true,
      data: {
        active: meetings,
        ended: endedMeetings,
      },
    });
  } catch (error) {
    console.error("Get meetings error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch meetings",
      error: error.message,
    });
  }
};

// Join a meeting (add user to participants)
exports.joinMeeting = async (req, res) => {
  try {
    const { roomId } = req.body;
    const userId = req.user.id;

    const meeting = await InstructorMeeting.findOne({ roomId });
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: "Meeting not found",
      });
    }

    if (meeting.status === "ended") {
      return res.status(400).json({
        success: false,
        message: "This meeting has ended",
      });
    }

    // Check if user is creator or invited
    const isCreator = meeting.creator.toString() === userId;
    const isInvited = meeting.invitedUsers.some((id) => id.toString() === userId);
    if (!isCreator && !isInvited) {
      return res.status(403).json({
        success: false,
        message: "You are not invited to this meeting",
      });
    }

    // Add participant if not already in
    if (!meeting.participants.includes(userId)) {
      meeting.participants.push(userId);
    }

    // Update status to live if first participant joining
    if (meeting.status === "waiting") {
      meeting.status = "live";
      meeting.startedAt = new Date();
    }

    await meeting.save();

    const mirotalkHost = getMirotalkHost(meeting.type);
    const mirotalkUrl = `${mirotalkHost}/join?room=${roomId}`;

    res.status(200).json({
      success: true,
      data: {
        meeting,
        mirotalkUrl,
      },
    });
  } catch (error) {
    console.error("Join meeting error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to join meeting",
      error: error.message,
    });
  }
};

// End a meeting (creator only)
exports.endMeeting = async (req, res) => {
  try {
    const { roomId } = req.body;
    const userId = req.user.id;

    const meeting = await InstructorMeeting.findOne({ roomId });
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: "Meeting not found",
      });
    }

    if (meeting.creator.toString() !== userId) {
      return res.status(403).json({
        success: false,
        message: "Only the creator can end this meeting",
      });
    }

    meeting.status = "ended";
    meeting.endedAt = new Date();
    await meeting.save();

    res.status(200).json({
      success: true,
      data: meeting,
    });
  } catch (error) {
    console.error("End meeting error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to end meeting",
      error: error.message,
    });
  }
};

// Delete a meeting (creator only, only if waiting)
exports.deleteMeeting = async (req, res) => {
  try {
    const { meetingId } = req.params;
    const userId = req.user.id;

    const meeting = await InstructorMeeting.findOne({ _id: meetingId, creator: userId });
    if (!meeting) {
      return res.status(404).json({
        success: false,
        message: "Meeting not found or you are not the creator",
      });
    }

    if (meeting.status === "live") {
      return res.status(400).json({
        success: false,
        message: "Cannot delete a live meeting. End it first.",
      });
    }

    await InstructorMeeting.findByIdAndDelete(meetingId);

    res.status(200).json({
      success: true,
      message: "Meeting deleted",
    });
  } catch (error) {
    console.error("Delete meeting error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete meeting",
      error: error.message,
    });
  }
};

// Get all instructors (for the participant picker)
exports.getAllInstructors = async (req, res) => {
  try {
    const instructors = await User.find({ accountType: "Instructor" })
      .select("firstName lastName email image")
      .sort({ firstName: 1 });

    res.status(200).json({
      success: true,
      data: instructors,
    });
  } catch (error) {
    console.error("Get instructors error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch instructors",
      error: error.message,
    });
  }
};
