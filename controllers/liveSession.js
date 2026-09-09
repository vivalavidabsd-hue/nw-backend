const mongoose = require("mongoose");
const LiveSession = require("../models/LiveSession");
const Course = require("../models/course");
const User = require("../models/user");
const { signLiveToken } = require("../utils/liveToken");
const { pushToUsers } = require("../utils/pushNotify");

// MiroTalk config — the host where MiroTalk P2P server is running
const MIROTALK_HOST = process.env.MIROTALK_HOST || "http://localhost:3000";
const NW_FRONTEND_URL = process.env.NW_FRONTEND_URL || "http://localhost:5173";

// Build a signed live-class access token (room-scoped, full-session validity)
const buildToken = ({ room, role, uid }) => signLiveToken({ room, role, uid });

// ============ INSTRUCTOR: Go Live (start a session) ============
exports.goLive = async (req, res) => {
  try {
    const { courseId, slotIndex } = req.body;
    const instructorId = req.user.id;

    if (!courseId) {
      return res.status(400).json({
        success: false,
        message: "Course ID is required",
      });
    }

    // Find the course and verify ownership
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({
        success: false,
        message: "Course not found",
      });
    }

    // Verify the instructor owns this course
    if (course.instructor.toString() !== instructorId) {
      return res.status(403).json({
        success: false,
        message: "You can only go live for your own courses",
      });
    }

    // Allow live courses AND offline/hybrid courses that have been converted
    const conversionInfo = course.onlineConversion || { isConverted: false };
    const isLiveCourse = course.deliveryType === "live";
    const isConvertedOffline = conversionInfo.isConverted && conversionInfo.convertedUntil && new Date(conversionInfo.convertedUntil) > new Date();
    
    if (!isLiveCourse && !isConvertedOffline) {
      return res.status(400).json({
        success: false,
        message: "This course is not a live course and has not been converted to online",
      });
    }

    const sIndex = slotIndex || 0;
    const roomId = `nw-live-${courseId}-s${sIndex}`;

    // Check if a session is already live for this room
    const existing = await LiveSession.findOne({
      roomId,
      status: "live",
    });

    if (existing) {
      // Session already live — return it so instructor can rejoin
      const instructorToken = buildToken({
        room: existing.roomId,
        role: "instructor",
        uid: instructorId,
      });
      return res.status(200).json({
        success: true,
        message: "Session is already live",
        data: {
          roomId: existing.roomId,
          session: existing,
          token: instructorToken,
          mirotalkUrl: `${MIROTALK_HOST}/join?room=${existing.roomId}&nwt=${instructorToken}`,
        },
      });
    }

    // Delete any previous ENDED sessions for this room to avoid unique key conflict
    await LiveSession.deleteMany({ roomId, status: "ended" });

    // Create new live session
    const session = await LiveSession.create({
      roomId,
      course: courseId,
      instructor: instructorId,
      slotIndex: sIndex,
      status: "live",
      participants: [instructorId],
    });

    return res.status(200).json({
      success: true,
      message: "You are now live",
      data: {
        roomId: session.roomId,
        session,
        token: buildToken({
          room: session.roomId,
          role: "instructor",
          uid: instructorId,
        }),
        mirotalkUrl: `${MIROTALK_HOST}/join?room=${session.roomId}`,
      },
    });
  } catch (error) {
    console.error("Error in goLive:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to start live session",
      error: error.message,
    });
  }
};

// ============ INSTRUCTOR: Notify & Go Live Now (ad-hoc, no schedule needed) ============
// Creates (or reuses) a live session for the course immediately, notifies every
// enrolled student via web-push with the join link, and returns an instructor
// token so the presenter can enter the class.
exports.notifyGoLive = async (req, res) => {
  try {
    const { courseId } = req.body;
    const instructorId = req.user.id;

    if (!courseId) {
      return res.status(400).json({
        success: false,
        message: "Course ID is required",
      });
    }

    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({
        success: false,
        message: "Course not found",
      });
    }

    if (course.instructor.toString() !== instructorId) {
      return res.status(403).json({
        success: false,
        message: "You can only go live for your own courses",
      });
    }

    const conversionInfo = course.onlineConversion || { isConverted: false };
    const isLiveCourse = course.deliveryType === "live";
    const isConvertedOffline =
      conversionInfo.isConverted &&
      conversionInfo.convertedUntil &&
      new Date(conversionInfo.convertedUntil) > new Date();

    if (!isLiveCourse && !isConvertedOffline) {
      return res.status(400).json({
        success: false,
        message: "This course is not a live course and has not been converted to online",
      });
    }

    // Reuse an already-running session for this course if one exists, else start a new ad-hoc room
    let session = await LiveSession.findOne({
      course: courseId,
      status: "live",
    });

    let isNew = false;
    if (session) {
      // already live (scheduled or ad-hoc) — notify students again to (re)join
      await LiveSession.updateOne(
        { _id: session._id },
        { $addToSet: { participants: instructorId } }
      );
    } else {
      const roomId = `nw-live-${courseId}-now`;
      await LiveSession.deleteMany({ roomId, status: "ended" });
      session = await LiveSession.create({
        roomId,
        course: courseId,
        instructor: instructorId,
        slotIndex: 0,
        status: "live",
        participants: [instructorId],
      });
      isNew = true;
    }

    const shareUrl = `${NW_FRONTEND_URL}/join-live/${session.roomId}`;

    // Notify every enrolled student via web-push
    let notifyResult = { devices: 0, successful: 0, failed: 0 };
    if (course.studentsEnrolled && course.studentsEnrolled.length) {
      notifyResult = await pushToUsers({
        userIds: course.studentsEnrolled,
        title: `${course.courseName} is live now`,
        body: "Your instructor just started this class — tap to join",
        data: { url: shareUrl },
      });
    }

    const instructorToken = buildToken({
      room: session.roomId,
      role: "instructor",
      uid: instructorId,
    });

    return res.status(200).json({
      success: true,
      message: isNew
        ? "Students notified — share the link or go live now"
        : "Session was already live — students notified again",
      data: {
        roomId: session.roomId,
        session,
        token: instructorToken,
        mirotalkUrl: `${MIROTALK_HOST}/join?room=${session.roomId}`,
        shareUrl,
        isNew,
        notified: notifyResult,
        enrolledCount: course.studentsEnrolled ? course.studentsEnrolled.length : 0,
      },
    });
  } catch (error) {
    console.error("Error in notifyGoLive:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to notify and start the live class",
      error: error.message,
    });
  }
};

// ============ INSTRUCTOR: Convert Offline/Hybrid Course to Online Temporarily ============
exports.convertToOnline = async (req, res) => {
  try {
    const { courseId, days, liveStreamType, liveSchedule } = req.body;
    const instructorId = req.user.id;

    if (!courseId || !days) {
      return res.status(400).json({
        success: false,
        message: "Course ID and days are required",
      });
    }

    if (days < 1 || days > 7) {
      return res.status(400).json({
        success: false,
        message: "Conversion duration must be between 1 and 7 days",
      });
    }

    // Optional target mode for the temporary live session (meeting = P2P, broadcast = BRO)
    const targetMode = ["meeting", "broadcast"].includes(liveStreamType) ? liveStreamType : "meeting";

    // Parse the chosen live schedule (sent as an object or JSON string), same slot
    // format used when creating a live course ({ slots: [{ days, startTime, endTime }] })
    let scheduleData = liveSchedule;
    if (typeof liveSchedule === "string") {
      try {
        scheduleData = JSON.parse(liveSchedule);
      } catch (e) {
        scheduleData = null;
      }
    }
    const rawSlots =
      scheduleData && Array.isArray(scheduleData.slots) ? scheduleData.slots : [];
    const VALID_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    const validSlots = rawSlots
      .filter(
        (s) =>
          s &&
          Array.isArray(s.days) &&
          s.days.length > 0 &&
          typeof s.startTime === "string" &&
          s.startTime &&
          typeof s.endTime === "string" &&
          s.endTime
      )
      .map((s) => ({
        days: s.days.filter((d) => VALID_DAYS.includes(d)),
        startTime: s.startTime,
        endTime: s.endTime,
      }))
      .filter((s) => s.days.length > 0);

    if (validSlots.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please choose at least one day with a start and end time for the live class.",
      });
    }

    // Find the course and verify ownership
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({
        success: false,
        message: "Course not found",
      });
    }

    // Verify the instructor owns this course
    if (course.instructor.toString() !== instructorId) {
      return res.status(403).json({
        success: false,
        message: "You can only convert your own courses",
      });
    }

    // Verify it's an offline or hybrid course
    if (course.courseType !== "offline" && course.courseType !== "hybrid") {
      return res.status(400).json({
        success: false,
        message: "Only offline or hybrid courses can be converted to online",
      });
    }

    // Check if already converted and still valid
    const conversionInfo = course.onlineConversion || { isConverted: false };
    if (conversionInfo.isConverted && conversionInfo.convertedUntil && new Date(conversionInfo.convertedUntil) > new Date()) {
      return res.status(400).json({
        success: false,
        message: "Course is already converted to online. Wait for conversion to expire or revert manually.",
      });
    }

    // Calculate conversion end date
    const convertedUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    // Update course with conversion info
    course.onlineConversion = {
      isConverted: true,
      convertedAt: new Date(),
      convertedUntil: convertedUntil,
      originalCourseType: course.courseType,
    };
    // Pin the stream mode for the duration of the temporary conversion
    course.liveStreamType = targetMode;
    // Persist the chosen temporary live schedule so the course shows on the
    // NW Meetings / NW Broadcast page with its scheduled slots (instructor goes
    // live from there when a slot window opens — NOT started immediately).
    course.liveSchedule = {
      days: [],
      startTime: "",
      endTime: "",
      timezone: (scheduleData && scheduleData.timezone) || "Asia/Kolkata",
      slots: validSlots,
    };
    await course.save();

    return res.status(200).json({
      success: true,
      message: `Course converted to online for ${days} day(s). It has been added to your ${targetMode === "broadcast" ? "NW Broadcast" : "NW Meetings"} page — go live when a scheduled slot opens.`,
      data: {
        course: {
          _id: course._id,
          courseName: course.courseName,
          thumbnail: course.thumbnail,
          courseType: course.courseType,
          deliveryType: course.deliveryType,
          liveStreamType: course.liveStreamType,
          onlineConversion: course.onlineConversion,
          liveSchedule: course.liveSchedule,
        },
        convertedUntil,
        liveStreamType: course.liveStreamType,
      },
    });
  } catch (error) {
    console.error("Error in convertToOnline:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to convert course to online",
      error: error.message,
    });
  }
};

// ============ INSTRUCTOR: End Live Session ============
exports.endLiveSession = async (req, res) => {
  try {
    const { roomId } = req.body;
    const instructorId = req.user.id;

    if (!roomId) {
      return res.status(400).json({
        success: false,
        message: "Room ID is required",
      });
    }

    const session = await LiveSession.findOne({
      roomId,
      status: "live",
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "No active live session found for this room",
      });
    }

    // Verify the instructor owns this session
    if (session.instructor.toString() !== instructorId) {
      return res.status(403).json({
        success: false,
        message: "You can only end your own sessions",
      });
    }

    session.status = "ended";
    session.endedAt = new Date();
    await session.save();

    return res.status(200).json({
      success: true,
      message: "Live session ended",
    });
  } catch (error) {
    console.error("Error in endLiveSession:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to end session",
      error: error.message,
    });
  }
};

// ============ INSTRUCTOR: Get my active live sessions ============
exports.getMyLiveSessions = async (req, res) => {
  try {
    const instructorId = req.user.id;

    const sessions = await LiveSession.find({
      instructor: instructorId,
      status: "live",
    })
      .populate("course", "courseName thumbnail liveStreamType")
      .populate("participants", "firstName lastName image");

    return res.status(200).json({
      success: true,
      data: sessions,
    });
  } catch (error) {
    console.error("Error in getMyLiveSessions:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch live sessions",
      error: error.message,
    });
  }
};

// ============ STUDENT: Join a live session ============
exports.joinLiveSession = async (req, res) => {
  try {
    const { roomId } = req.body;
    const studentId = req.user.id;

    if (!roomId) {
      return res.status(400).json({
        success: false,
        message: "Room ID is required",
      });
    }

    const session = await LiveSession.findOne({
      roomId,
      status: "live",
    }).populate("course", "courseName studentsEnrolled liveStreamType deliveryType");

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "This live session is not active",
      });
    }

    // Verify the student is enrolled in this course
    const isEnrolled = session.course.studentsEnrolled.some(
      (s) => s.toString() === studentId
    );

    if (!isEnrolled) {
      return res.status(403).json({
        success: false,
        message: "You must be enrolled in this course to join the live class",
      });
    }

    // Add student to participants if not already there
    if (!session.participants.some((p) => p.toString() === studentId)) {
      session.participants.push(studentId);
      await session.save();
    }

    return res.status(200).json({
      success: true,
      message: "Joining live session",
      data: {
        roomId: session.roomId,
        token: buildToken({
          room: session.roomId,
          role: "student",
          uid: studentId,
        }),
        mirotalkUrl: `${MIROTALK_HOST}/join?room=${session.roomId}`,
        courseName: session.course.courseName,
        courseId: session.course._id,
        liveStreamType: session.course.liveStreamType || "meeting",
      },
    });
  } catch (error) {
    console.error("Error in joinLiveSession:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to join session",
      error: error.message,
    });
  }
};

// ============ STUDENT: Get active live sessions for enrolled courses ============
exports.getStudentLiveSessions = async (req, res) => {
  try {
    const studentId = req.user.id;

    // Find all courses the student is enrolled in
    const courses = await Course.find({
      studentsEnrolled: studentId,
      deliveryType: "live",
      status: "Published",
    }).select("_id courseName thumbnail instructor liveSchedule liveStreamType");

    const courseIds = courses.map((c) => c._id);

    // Find all active live sessions for those courses
    const sessions = await LiveSession.find({
      course: { $in: courseIds },
      status: "live",
    })
      .populate("course", "courseName thumbnail instructor liveStreamType")
      .populate("instructor", "firstName lastName");

    return res.status(200).json({
      success: true,
      data: sessions,
    });
  } catch (error) {
    console.error("Error in getStudentLiveSessions:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch live sessions",
      error: error.message,
    });
  }
};

// ============ STUDENT: Get enrolled live courses with schedule + live status ============
exports.getStudentLiveCourses = async (req, res) => {
  try {
    const studentId = req.user.id;

    // Find all live courses the student is enrolled in
    const courses = await Course.find({
      studentsEnrolled: studentId,
      deliveryType: { $in: ["live", "both"] },
      status: "Published",
    })
      .select("courseName thumbnail description instructor liveSchedule liveStreamType tags category duration")
      .populate("instructor", "firstName lastName image");

    // Find any currently live sessions for those courses
    const courseIds = courses.map((c) => c._id);
    const activeSessions = await LiveSession.find({
      course: { $in: courseIds },
      status: "live",
    }).select("roomId course instructor slotIndex startedAt participants");

    const activeSessionMap = {};
    activeSessions.forEach((s) => {
      activeSessionMap[s.course.toString()] = {
        roomId: s.roomId,
        startedAt: s.startedAt,
        participantCount: s.participants?.length || 0,
        slotIndex: s.slotIndex,
      };
    });

    // Build enriched course list
    const enrichedCourses = courses.map((course) => {
      const active = activeSessionMap[course._id.toString()];
      return {
        _id: course._id,
        courseName: course.courseName,
        thumbnail: course.thumbnail,
        description: course.description,
        instructor: course.instructor,
        liveSchedule: course.liveSchedule,
        liveStreamType: course.liveStreamType,
        tags: course.tags,
        category: course.category,
        duration: course.duration,
        isLive: !!active,
        liveSession: active || null,
      };
    });

    // Also get recently ended sessions (last 24h) for "past" section
    const pastSessions = await LiveSession.find({
      course: { $in: courseIds },
      status: "ended",
      endedAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    })
      .populate("course", "courseName thumbnail")
      .populate("instructor", "firstName lastName")
      .sort({ endedAt: -1 })
      .limit(20)
      .select("roomId course instructor slotIndex startedAt endedAt durationMinutes participantSessions");

    return res.status(200).json({
      success: true,
      data: {
        courses: enrichedCourses,
        pastSessions: pastSessions.map((s) => ({
          _id: s._id,
          roomId: s.roomId,
          course: s.course,
          instructor: s.instructor,
          slotIndex: s.slotIndex,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          durationMinutes: s.durationMinutes,
          participantCount: s.participantSessions?.length || 0,
        })),
      },
    });
  } catch (error) {
    console.error("Error in getStudentLiveCourses:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch live courses",
      error: error.message,
    });
  }
};

// ============ PUBLIC/STUDENT: Check if a specific room is live ============
exports.checkLiveStatus = async (req, res) => {
  try {
    const { roomId } = req.body;

    if (!roomId) {
      return res.status(400).json({
        success: false,
        message: "Room ID is required",
      });
    }

    const session = await LiveSession.findOne({
      roomId,
      status: "live",
    }).select("roomId startedAt course");

    return res.status(200).json({
      success: true,
      isLive: !!session,
      data: session || null,
    });
  } catch (error) {
    console.error("Error in checkLiveStatus:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to check live status",
      error: error.message,
    });
  }
};

// ============ ANY AUTHENTICATED USER: Check session participants ============
exports.checkSessionStatus = async (req, res) => {
  try {
    const { roomId } = req.params;

    if (!roomId) {
      return res.status(400).json({
        success: false,
        message: "Room ID is required",
      });
    }

    const session = await LiveSession.findOne({
      roomId,
      status: "live",
    }).populate("participants", "firstName lastName email image accountType");

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "No active live session found",
      });
    }

    // Online viewers = enrolled students whose presence heartbeat is fresh.
    // The instructor is seeded into participants but is NOT an enrolled student,
    // so count only userIds with a recent lastSeen that aren't the instructor.
    const ONLINE_WINDOW_MS = 35000; // slightly more than the 10s heartbeat interval
    const now = Date.now();
    const presence = session.presence || {};
    const presenceMap =
      presence instanceof Map ? presence : new Map(Object.entries(presence));
    const onlineIds = [];
    let instructorOnline = false;
    for (const [userId, lastSeen] of presenceMap.entries()) {
      if (userId === session.instructor.toString()) {
        if (now - new Date(lastSeen).getTime() <= ONLINE_WINDOW_MS) {
          instructorOnline = true;
        }
        continue;
      }
      if (now - new Date(lastSeen).getTime() <= ONLINE_WINDOW_MS) {
        onlineIds.push(userId);
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        roomId: session.roomId,
        participants: session.participants,
        participantCount: session.participants.length,
        viewerCount: onlineIds.length,
        onlineIds,
        instructorOnline,
      },
    });
  } catch (error) {
    console.error("Error in checkSessionStatus:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to check session status",
      error: error.message,
    });
  }
};

// ============ INSTRUCTOR: Get my live courses with schedule + live status ============
exports.getInstructorLiveCourses = async (req, res) => {
  try {
    const instructorId = req.user.id;

    // Find all live courses owned by this instructor
    const courses = await Course.find({
      instructor: instructorId,
      deliveryType: { $in: ["live", "both"] },
      status: "Published",
    })
      .select("courseName thumbnail description liveSchedule liveStreamType tags category duration studentsEnrolled")
      .populate("instructor", "firstName lastName image");

    // Find any currently live sessions for those courses
    const courseIds = courses.map((c) => c._id);
    const activeSessions = await LiveSession.find({
      course: { $in: courseIds },
      status: "live",
    }).select("roomId course instructor slotIndex startedAt participants");

    const activeSessionMap = {};
    activeSessions.forEach((s) => {
      activeSessionMap[s.course.toString()] = {
        roomId: s.roomId,
        startedAt: s.startedAt,
        participantCount: s.participants?.length || 0,
        slotIndex: s.slotIndex,
      };
    });

    // Build enriched course list
    const enrichedCourses = courses.map((course) => {
      const active = activeSessionMap[course._id.toString()];
      return {
        _id: course._id,
        courseName: course.courseName,
        thumbnail: course.thumbnail,
        description: course.description,
        instructor: course.instructor,
        liveSchedule: course.liveSchedule,
        liveStreamType: course.liveStreamType,
        tags: course.tags,
        category: course.category,
        duration: course.duration,
        enrolledCount: course.studentsEnrolled?.length || 0,
        isLive: !!active,
        liveSession: active || null,
      };
    });

    // Also get recently ended sessions (last 24h) for "past" section
    const pastSessions = await LiveSession.find({
      course: { $in: courseIds },
      status: "ended",
      endedAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    })
      .populate("course", "courseName thumbnail")
      .sort({ endedAt: -1 })
      .limit(20)
      .select("roomId course instructor slotIndex startedAt endedAt durationMinutes participantSessions");

    return res.status(200).json({
      success: true,
      data: {
        courses: enrichedCourses,
        pastSessions: pastSessions.map((s) => ({
          _id: s._id,
          roomId: s.roomId,
          course: s.course,
          instructor: s.instructor,
          slotIndex: s.slotIndex,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          durationMinutes: s.durationMinutes,
          participantCount: s.participantSessions?.length || 0,
        })),
      },
    });
  } catch (error) {
    console.error("Error in getInstructorLiveCourses:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch instructor live courses",
      error: error.message,
    });
  }
};

// ============ ANY AUTHENTICATED USER: Heartbeat (presence) ============
// Called by the student's live-room page every ~10s while they are watching.
// Keeps `presence[userId]` fresh so checkSessionStatus can count online viewers.
exports.liveHeartbeat = async (req, res) => {
  try {
    const { roomId } = req.body;
    const userId = req.user.id;

    if (!roomId) {
      return res.status(400).json({
        success: false,
        message: "Room ID is required",
      });
    }

    const session = await LiveSession.findOne({ roomId, status: "live" });
    if (!session) {
      return res.status(404).json({
        success: false,
        message: "No active live session found",
      });
    }

    // Only enrolled participants (or the instructor) may register presence
    const isInstructor = session.instructor.toString() === userId;
    const isParticipant = session.participants.some(
      (p) => p.toString() === userId
    );
    if (!isInstructor && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: "You must join the live class before sending presence",
      });
    }

    const path = `presence.${userId}`;
    await LiveSession.updateOne(
      { _id: session._id },
      { $set: { [path]: new Date() } }
    );

    // Occasionally prune stale presence entries so the map stays small
    if (Math.random() < 0.1) {
      const fresh = await LiveSession.findById(session._id).select("presence");
      if (fresh && fresh.presence) {
        const presence =
          fresh.presence instanceof Map
            ? fresh.presence
            : new Map(Object.entries(fresh.presence));
        const stale = {};
        for (const [uid, lastSeen] of presence.entries()) {
          if (Date.now() - new Date(lastSeen).getTime() > 60000) {
            stale[`presence.${uid}`] = "";
          }
        }
        if (Object.keys(stale).length) {
          await LiveSession.updateOne({ _id: session._id }, { $unset: stale });
        }
      }
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Error in liveHeartbeat:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update presence",
      error: error.message,
    });
  }
};
