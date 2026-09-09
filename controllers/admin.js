const User = require("../models/user");
const Course = require("../models/course");
const Enrollment = require("../models/Enrollment");
const RatingAndReview = require("../models/ratingAndReview");
const Attendance = require("../models/attendance");
const LiveSession = require("../models/LiveSession");
const Holiday = require("../models/Holiday");
const StudentRemoval = require("../models/StudentRemoval");

// Same revenue semantics used everywhere else in the platform:
// prefer actual amounts recorded in Enrollment.enrolledCourses[],
// fall back to price × studentsEnrolled when nothing was recorded (online sales).
const computeCourseRevenue = (course, enrolledAmounts) => {
  const explicit = enrolledAmounts.get(course._id.toString());
  if (explicit > 0) return explicit;
  return (course.price || 0) * (course.studentsEnrolled?.length || 0);
};

// ============ 3-month business cycle ("big reset") helpers ============
// The dashboard reports the CURRENT 3-month period. On every period boundary a
// "big reset" occurs and figures start over. Boundaries are anchored 3 months
// apart starting from the first-ever business activity (first enrollment or
// first course) and repeat forever. Returns the active period + countdown so
// the UI can warn instructors to download their report before the reset.
const getBusinessPeriod = async () => {
  const now = new Date();

  const [firstEnrollment, firstCourse] = await Promise.all([
    Enrollment.findOne({}).sort({ createdAt: 1 }).select("createdAt").lean(),
    Course.findOne({}).sort({ createdAt: 1 }).select("createdAt").lean(),
  ]);
  const anchor = firstEnrollment?.createdAt || firstCourse?.createdAt || now;
  const anchorY = anchor.getUTCFullYear();
  const anchorM = anchor.getUTCMonth();

  const nowY = now.getUTCFullYear();
  const nowM = now.getUTCMonth();
  const totalMonths = (nowY - anchorY) * 12 + (nowM - anchorM);
  const steps = Math.max(0, Math.floor(totalMonths / 3));

  const periodStart = new Date(Date.UTC(anchorY, anchorM + steps * 3, 1));
  const nextReset = new Date(Date.UTC(anchorY, anchorM + (steps + 1) * 3, 1));
  const daysLeft = Math.max(
    0,
    Math.ceil((nextReset.getTime() - now.getTime()) / 86400000)
  );
  const periodDays = Math.max(
    1,
    Math.ceil((now.getTime() - periodStart.getTime()) / 86400000) + 1
  );

  const pLabel = (d) =>
    `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(
      d.getUTCDate()
    ).padStart(2, "0")}/${d.getUTCFullYear()}`;

  return {
    start: periodStart,
    end: now,
    nextReset,
    daysLeft,
    periodDays,
    startLabel: pLabel(periodStart),
    endLabel: pLabel(now),
    nextResetLabel: pLabel(nextReset),
  };
};

// Amounts recorded for this course within the current period (from Enrollments)
const periodEnrolledAmount = (courseId, enrollments, periodStart) => {
  let sum = 0;
  for (const en of enrollments) {
    if (!en.createdAt || new Date(en.createdAt) < periodStart) continue;
    for (const ec of en.enrolledCourses || []) {
      if (ec?.courseId?.toString() === courseId.toString()) sum += ec.amount || 0;
    }
  }
  return sum;
};
// ============ Instructor presence calendar helpers ============
// Multi-class-aware calendar for the business dashboard. For each of the last N
// days we return `events` — one entry per class the instructor had that day:
//   present        : physically marked offline/hybrid class (QR / manual)
//   converted-live : an offline/hybrid class was temp-converted and run online
//                    (an ended LiveSession exists AND conversion window covers the day)
//   online-live    : an online live session was actually held that day
//   leave          : an offline/hybrid class was SCHEDULED that day but not marked
//                    and not converted
// A single day can carry several events (e.g. morning offline + evening online).
// calendarCounts are the same events tallied by state.

const CALENDAR_DAYS = 60;
const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const localDateKey = (d) => {
  const date = new Date(d);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

// Weekday names (monday-first as stored) on which this course expects an OFFLINE class.
const offlineCourseWeekdays = (course) => {
  if (!["offline", "hybrid"].includes(course.courseType)) return new Set();
  const days = new Set();
  const slots = course.liveSchedule?.slots?.length ? course.liveSchedule.slots : [];
  for (const slot of slots) for (const d of slot.days || []) days.add(d);
  for (const d of course.liveSchedule?.days || []) days.add(d);
  return days;
};

// Does an onlineConversion window cover this dateKey (YYYY-MM-DD)?
const conversionCovers = (course, dateKey) => {
  const conv = course.onlineConversion;
  if (!conv?.isConverted) return false;
  const from = new Date(conv.convertedAt);
  const until = new Date(conv.convertedUntil);
  const date = new Date(dateKey + "T00:00:00");
  if (Number.isNaN(from.getTime()) || Number.isNaN(until.getTime())) return false;
  return date >= from && date <= until;
};

// Build the list of OFF-CLASSES (one per offline/hybrid course) + ONLINE events.
// holidays: Map<'YYYY-MM-DD', reason>. A holiday date overrides ALL other events
// for that day (per product rule: holiday even if classes were scheduled).
const buildPresenceCalendar = ({ courses, attendanceDocs, liveSessions, holidays = new Map(), days = CALENDAR_DAYS }) => {
  const today = new Date();
  const keys = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    keys.push(localDateKey(d));
  }
  const weekdaysOfKey = (key) => DAY_NAMES[new Date(key + "T00:00:00").getDay()];

  const courseById = new Map();
  for (const c of courses) courseById.set(c._id.toString(), c);

  // Short course label + scheduled offline slot TIME for an offline/hybrid course on a weekday
  const courseLabel = (c) => (c.courseName || "Class").slice(0, 26);
  const offlineSlotTime = (c, weekday) => {
    const slots = c.liveSchedule?.slots?.length ? c.liveSchedule.slots : [];
    const slot = slots.find((s) => (s.days || []).includes(weekday));
    if (slot?.startTime) return String(slot.startTime).slice(0, 5);
    if ((c.liveSchedule?.days || []).includes(weekday) && c.liveSchedule?.startTime)
      return String(c.liveSchedule.startTime).slice(0, 5);
    return "";
  };
  const timeOfLive = (l) => {
    const d = new Date(l.startedAt || l.createdAt);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  // offline/hybrid expected weekdays per courseId
  const offWeekdays = new Map(); // courseId -> Set(weekday)
  for (const c of courses) {
    const wd = offlineCourseWeekdays(c);
    if (wd.size) offWeekdays.set(c._id.toString(), wd);
  }

  // recorded QR / manual / live-auto attendance: dateKey -> array of {courseId,present,method}
  const attendedByKey = new Map();
  for (const at of attendanceDocs) {
    if (!at?.date) continue;
    const key = localDateKey(at.date);
    if (!attendedByKey.has(key)) attendedByKey.set(key, []);
    attendedByKey.get(key).push({
      courseId: at.course?.toString?.() || "",
      present: !!at.instructorAttendance?.present,
      method: at.instructorAttendance?.method,
    });
  }

  // ended live sessions grouped by dateKey (each = one class actually run online)
  const liveByKey = new Map(); // dateKey -> [{courseId, convertedThatDay}]
  for (const l of liveSessions) {
    const d = new Date(l.startedAt || l.createdAt);
    const key = localDateKey(d);
    if (!liveByKey.has(key)) liveByKey.set(key, []);
    const courseId = l.course?.toString?.() || "";
    const course = courseById.get(courseId) || null;
    liveByKey.get(key).push({
      courseId,
      startedAt: l.startedAt || l.createdAt,
      convertedThatDay: course ? conversionCovers(course, key) : false,
    });
  }

  // Which courseIds are offline/hybrid?
  const offlineCourseIds = new Set(
    courses.filter((c) => ["offline", "hybrid"].includes(c.courseType)).map((c) => c._id.toString())
  );

  return keys.map((key) => {
    // Institute holiday overrides every scheduled class that day
    if (holidays.has(key)) {
      return {
        date: key,
        events: [
          {
            state: "holiday",
            label: holidays.get(key) || "NW Institute Holiday",
            time: "",
          },
        ],
      };
    }

    const weekday = weekdaysOfKey(key);
    const events = [];
    const lives = liveByKey.get(key) || [];
    const attended = attendedByKey.get(key) || [];

    // 1) one scheduled offline class per offline/hybrid course that expects this weekday
    for (const [courseId, wd] of offWeekdays) {
      if (!wd.has(weekday)) continue;
      const course = courseById.get(courseId);
      const time = offlineSlotTime(course, weekday);
      const att = attended.find((a) => a.courseId === courseId);
      const physicallyPresent = !!att?.present && att.method !== "live_auto";
      const convLive = lives.filter((l) => l.courseId === courseId && l.convertedThatDay).length;

      if (physicallyPresent) {
        events.push({ state: "present", label: courseLabel(course), time });
      } else if (convLive) {
        events.push({ state: "converted-live", label: courseLabel(course), time });
      } else {
        events.push({ state: "leave", label: courseLabel(course), time });
      }
    }

    // 2) online-only / unconverted live sessions actually run that day
    for (const l of lives) {
      if (offlineCourseIds.has(l.courseId) && l.convertedThatDay) {
        // already represented by the offline class above → skip (avoid double count)
        continue;
      }
      const course = courseById.get(l.courseId);
      events.push({
        state: l.convertedThatDay ? "converted-live" : "online-live",
        label: course ? courseLabel(course) : "Live class",
        time: timeOfLive({ startedAt: l.startedAt }),
      });
    }

    // 3) live-auto attendance that day for an offline/hybrid course with NO ended session yet
    //    (edge: backend still writing) — represent as online-live so data is not lost
    for (const att of attended) {
      if (!att.present || att.method !== "live_auto") continue;
      if (lives.some((l) => l.courseId === att.courseId)) continue;
      if (!offlineCourseIds.has(att.courseId)) continue;
      const course = courseById.get(att.courseId);
      events.push({
        state: "online-live",
        label: course ? courseLabel(course) : "Live class",
        time: "",
      });
    }

    // sort events by time ('' sorts last)
    events.sort((a, b) => (a.time || "99:99").localeCompare(b.time || "99:99"));

    return { date: key, events };
  });
};

// Tally calendar events into per-state counts.
const countCalendarEvents = (calendar) => {
  const counts = { present: 0, leave: 0, convertedLive: 0, onlineLive: 0, holiday: 0 };
  for (const day of calendar) {
    for (const ev of day.events || []) {
      if (ev.state === "present") counts.present += 1;
      else if (ev.state === "leave") counts.leave += 1;
      else if (ev.state === "converted-live") counts.convertedLive += 1;
      else if (ev.state === "online-live") counts.onlineLive += 1;
      else if (ev.state === "holiday") counts.holiday += 1;
    }
  }
  return counts;
};

// ============ ADMIN: Business / platform dashboard ============
exports.businessDashboard = async (req, res) => {
  try {
    const instructors = await User.find({ accountType: "Instructor" })
      .populate("additionalDetails")
      .select("-password -resetPasswordExpires -resetPasswordToken")
      .lean();

    const totalStudents = await User.countDocuments({ accountType: "Student" });
    const allCourses = await Course.find({})
      .select(
        "courseName courseDescription whatYouWillLearn instructor courseType deliveryType liveStreamType price studentsEnrolled status createdAt liveSchedule onlineConversion thumbnail category tag duration"
      )
      .lean();

    const instructorDetails = [];
    let grossRevenue = 0;
    let totalInstructorEarnings = 0;
    let totalReviewsAll = 0;
    let ratingSum = 0;

    // The current 3-month business cycle — every figure below is scoped to it.
    const period = await getBusinessPeriod();
    const periodStart = period.start;
    const periodDays = period.periodDays;

    // Institute-wide holidays from the start of the current period (date -> reason)
    const holidayDocs = await Holiday.find({
      date: { $gte: localDateKey(periodStart) },
    })
      .select("date reason")
      .lean();
    const holidayMap = new Map(holidayDocs.map((h) => [h.date, h.reason || "NW Institute Holiday"]));

    for (const inst of instructors) {
      const courseIds = [];
      const courses = allCourses.filter((c) => {
        const owns =
          c.instructor?.toString() === inst._id.toString() ||
          (c.instructors || []).some((i) => i?.toString() === inst._id.toString());
        if (owns) courseIds.push(c._id);
        return owns;
      });

      let totalStudentsPerInst = 0;
      const studentSet = new Set();
      let totalRevenue = 0;

      if (courseIds.length) {
        const enrollments = await Enrollment.find({
          "enrolledCourses.courseId": { $in: courseIds },
          createdAt: { $gte: periodStart },
        }).lean();

        const enrolledAmounts = new Map();
        for (const enrollment of enrollments) {
          for (const ec of enrollment.enrolledCourses || []) {
            if (!ec?.courseId) continue;
            const key = ec.courseId.toString();
            if (!courseIds.some((id) => id.toString() === key)) continue;
            enrolledAmounts.set(key, (enrolledAmounts.get(key) || 0) + (ec.amount || 0));
          }
          if (enrollment.student?.toString?.()) studentSet.add(enrollment.student.toString());
        }

        // Period revenue per course: explicit period amounts; courses created this
        // period with no recorded payments fall back to price × their full student
        // body (everything they earned happened inside this cycle); older courses
        // with no recorded period amounts contribute 0 (already "reset").
        const coursePeriodRevenue = (course) => {
          const explicit = enrolledAmounts.get(course._id.toString());
          if (explicit > 0) return explicit;
          if (new Date(course.createdAt) >= periodStart)
            return (course.price || 0) * (course.studentsEnrolled?.length || 0);
          return 0;
        };

        for (const course of courses) {
          totalRevenue += coursePeriodRevenue(course);
        }
        totalStudentsPerInst = studentSet.size;

        // Ratings + reviews
        const ratings = await RatingAndReview.find({
          course: { $in: courseIds },
          createdAt: { $gte: periodStart },
        }).lean();
        const ratingByCourse = new Map(); // courseId -> {count, sum}
        if (ratings.length) {
          ratingSum += ratings.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
          totalReviewsAll += ratings.length;
        }
        for (const r of ratings) {
          const key = r.course?.toString?.();
          if (!key) continue;
          const cur = ratingByCourse.get(key) || { count: 0, sum: 0 };
          cur.count += 1;
          cur.sum += Number(r.rating) || 0;
          ratingByCourse.set(key, cur);
        }

        // Attendance (offline / hybrid classes) — presence per class + per course
        const attendance = await Attendance.find({
          course: { $in: courseIds },
          date: { $gte: periodStart },
        }).lean();
        let offlinePresent = 0;
        let offlineLeaves = 0;
        const attendanceByCourse = new Map(); // courseId -> {present, total}
        for (const at of attendance) {
          if (at.instructorAttendance?.present) offlinePresent += 1;
          else offlineLeaves += 1;
          const ckey = at.course?.toString?.();
          if (ckey) {
            const cur = attendanceByCourse.get(ckey) || { present: 0, total: 0 };
            cur.total += 1;
            if (at.instructorAttendance?.present) cur.present += 1;
            attendanceByCourse.set(ckey, cur);
          }
        }

        // Live (online) classes actually taken by this instructor (this period)
        const liveSessions = await LiveSession.find({
          instructor: inst._id,
          status: "ended",
          startedAt: { $gte: periodStart },
        }).lean();
        const liveDays = new Set(
          liveSessions.map((l) => new Date(l.startedAt || l.createdAt).toDateString())
        );

        const commission = inst.commissionPercentage ?? 70;
        const instructorEarnings = Math.round((totalRevenue * commission) / 100);
        const platformEarnings = totalRevenue - instructorEarnings;

        const recentReviews = await RatingAndReview.find({
          course: { $in: courseIds },
          createdAt: { $gte: periodStart },
        })
          .sort({ createdAt: -1 })
          .limit(5)
          .populate("user", "firstName lastName image")
          .populate("course", "courseName")
          .lean();

        const totalRating = ratings.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);

        // GitHub-style presence calendar for this business period (multi-class aware)
        const calendar = buildPresenceCalendar({
          courses,
          attendanceDocs: attendance,
          liveSessions,
          holidays: holidayMap,
          days: periodDays,
        });
        const calendarCounts = countCalendarEvents(calendar);

        // Per-course details + per-course performance (mirrors the per-instructor
        // performance data used in the instructor's own dashboard chart)
        const liveByCourse = new Map(); // courseId -> count of ended live sessions
        for (const l of liveSessions) {
          const ckey = l.course?.toString?.();
          if (!ckey) continue;
          liveByCourse.set(ckey, (liveByCourse.get(ckey) || 0) + 1);
        }

        // Build a light student roster (name + email + registration number) per course
        const allStudentIds = new Set();
        for (const c of courses) {
          for (const sid of c.studentsEnrolled || []) {
            if (sid) allStudentIds.add(sid.toString());
          }
        }
        let userMap = new Map(); // id -> {firstName,lastName,email}
        let regMap = new Map(); // userId -> regNumber
        if (allStudentIds.size) {
          const studentUsers = await User.find({ _id: { $in: [...allStudentIds] } })
            .select("firstName lastName email")
            .lean();
          for (const u of studentUsers) userMap.set(u._id.toString(), u);
          const enrollDocs = await Enrollment.find({ student: { $in: [...allStudentIds] } })
            .select("student regNumber")
            .lean();
          for (const e of enrollDocs) {
            const uid = e.student?.toString?.();
            if (uid && !regMap.has(uid)) regMap.set(uid, e.regNumber || "");
          }
        }
        const rosterFor = (c) => {
          const roster = [];
          for (const sid of c.studentsEnrolled || []) {
            if (!sid) continue;
            const u = userMap.get(sid.toString());
            if (!u) continue;
            roster.push({
              name: `${u.firstName || ""} ${u.lastName || ""}`.trim() || "Student",
              email: u.email || "",
              regNumber: regMap.get(sid.toString()) || "",
            });
          }
          return roster;
        };

        const courseList = courses.map((c) => {
          const ckey = c._id.toString();
          const rat = ratingByCourse.get(ckey);
          const att = attendanceByCourse.get(ckey);
          const liveCount = liveByCourse.get(ckey) || 0;
          const rev = Math.round(coursePeriodRevenue(c));
          return {
            courseId: c._id,
            courseName: c.courseName || "",
            courseDescription: c.courseDescription || "",
            whatYouWillLearn: c.whatYouWillLearn || "",
            tag: c.tag || [],
            thumbnail: c.thumbnail || "",
            courseType: c.courseType || "online",
            deliveryType: c.deliveryType || "recorded",
            liveStreamType: c.liveStreamType || "meeting",
            status: c.status || "Draft",
            price: c.price || 0,
            duration: c.duration || 0,
            category: c.category?.toString?.() || null,
            studentsEnrolled: c.studentsEnrolled?.length || 0,
            students: rosterFor(c),
            totalRevenue: rev,
            avgRating: rat?.count ? (rat.sum / rat.count).toFixed(1) : "0",
            totalReviews: rat?.count || 0,
            offlineClasses: att?.total || 0,
            offlinePresent: att?.present || 0,
            liveClassesTaken: liveCount,
            createdAt: c.createdAt || null,
          };
        });

        const profile = {
          firstName: inst.firstName,
          lastName: inst.lastName,
          email: inst.email,
          image: inst.image,
          gender: inst.additionalDetails?.gender || "",
          dateOfBirth: inst.additionalDetails?.dateOfBirth || "",
          about: inst.additionalDetails?.about || "",
          education: inst.additionalDetails?.education || "",
          academicAchievements: inst.additionalDetails?.academicAchievements || "",
          contactNumber: inst.additionalDetails?.contactNumber || "",
          instructorType: inst.additionalDetails?.instructorType || "online",
          isProfileComplete: !!inst.additionalDetails?.isProfileComplete,
          commissionPercentage: inst.commissionPercentage ?? 70,
          approved: inst.approved,
          active: inst.active,
          referralCode: inst.referralCode || "",
          joinedAt: inst.createdAt || null,
        };

        instructorDetails.push({
          _id: inst._id,
          ...profile,
          instructorType: profile.instructorType,
          courseCount: courses.length,
          publishedCourses: courses.filter((c) => c.status === "Published").length,
          courseTypeSplit: {
            online: courses.filter((c) => c.courseType === "online").length,
            offline: courses.filter((c) => c.courseType === "offline").length,
            hybrid: courses.filter((c) => c.courseType === "hybrid").length,
          },
          totalStudents: totalStudentsPerInst,
          totalRevenue: Math.round(totalRevenue),
          commission: commission,
          instructorEarnings,
          platformEarnings,
          avgRating: ratings.length ? (totalRating / ratings.length).toFixed(1) : "0",
          totalReviews: ratings.length,
          offlinePresent,
          offlineLeaves,
          liveSessionsTaken: liveSessions.length,
          onlineDaysPresent: liveDays.size,
          recentReviews,
          courses: courseList,
          calendar,
          calendarCounts,
        });

        grossRevenue += totalRevenue;
        totalInstructorEarnings += instructorEarnings;
      } else {
        instructorDetails.push({
          _id: inst._id,
          firstName: inst.firstName,
          lastName: inst.lastName,
          email: inst.email,
          image: inst.image,
          gender: inst.additionalDetails?.gender || "",
          dateOfBirth: inst.additionalDetails?.dateOfBirth || "",
          about: inst.additionalDetails?.about || "",
          education: inst.additionalDetails?.education || "",
          academicAchievements: inst.additionalDetails?.academicAchievements || "",
          contactNumber: inst.additionalDetails?.contactNumber || "",
          instructorType: inst.additionalDetails?.instructorType || "online",
          isProfileComplete: !!inst.additionalDetails?.isProfileComplete,
          commissionPercentage: inst.commissionPercentage ?? 70,
          approved: inst.approved,
          active: inst.active,
          referralCode: inst.referralCode || "",
          joinedAt: inst.createdAt || null,
          courseCount: 0,
          publishedCourses: 0,
          courseTypeSplit: { online: 0, offline: 0, hybrid: 0 },
          totalStudents: 0,
          totalRevenue: 0,
          commission: inst.commissionPercentage ?? 70,
          instructorEarnings: 0,
          platformEarnings: 0,
          avgRating: "0",
          totalReviews: 0,
          offlinePresent: 0,
          offlineLeaves: 0,
          liveSessionsTaken: 0,
          onlineDaysPresent: 0,
          recentReviews: [],
          courses: [],
          calendar: [],
          calendarCounts: { present: 0, leave: 0, convertedLive: 0, onlineLive: 0, holiday: 0 },
        });
      }
    }

    const totalCourses = allCourses.length;
    const publishedCourses = allCourses.filter((c) => c.status === "Published").length;
    const platformEarnings = grossRevenue - totalInstructorEarnings;

    // Refund data from student removals within the current period
    const removalDocs = await StudentRemoval.find({
      createdAt: { $gte: periodStart },
    }).lean();
    let periodRefunds = 0;
    const refundDetails = [];
    for (const doc of removalDocs) {
      for (const r of doc.removals || []) {
        periodRefunds += r.refundAmount || 0;
        refundDetails.push({
          studentName: doc.studentName,
          studentEmail: doc.studentEmail,
          courseName: r.courseName,
          amountPaid: r.amountPaid,
          refundAmount: r.refundAmount,
          refundReason: r.refundReason,
          removedAt: r.removedAt,
        });
      }
    }

    const platformEarningsAfterRefunds = platformEarnings - periodRefunds;

    const [totalLiveSessions, totalAttendanceClasses] = await Promise.all([
      LiveSession.countDocuments({ status: "ended", startedAt: { $gte: periodStart } }),
      Attendance.countDocuments({
        "instructorAttendance.present": true,
        date: { $gte: periodStart },
      }),
    ]);

    const newCourses = allCourses.filter(
      (c) => new Date(c.createdAt) >= periodStart
    ).length;

    const courseTypeCounts = {
      online: allCourses.filter((c) => c.courseType === "online").length,
      offline: allCourses.filter((c) => c.courseType === "offline").length,
      hybrid: allCourses.filter((c) => c.courseType === "hybrid").length,
    };

    const deliveryTypeCounts = {
      recorded: allCourses.filter((c) => c.deliveryType === "recorded").length,
      live: allCourses.filter((c) => c.deliveryType === "live").length,
      both: allCourses.filter((c) => c.deliveryType === "both").length,
    };

    const topInstructors = [...instructorDetails]
      .sort((a, b) => b.totalRevenue - a.totalRevenue)
      .slice(0, 5)
      .map((i) => ({
        _id: i._id,
        name: `${i.firstName} ${i.lastName}`,
        image: i.image,
        revenue: i.totalRevenue,
        earnings: i.instructorEarnings,
        students: i.totalStudents,
      }));

    return res.status(200).json({
      success: true,
      message: "Business dashboard data fetched",
      data: {
        platform: {
          totalStudents,
          totalInstructors: instructors.length,
          totalCourses,
          publishedCourses,
          draftCourses: totalCourses - publishedCourses,
          grossRevenue: Math.round(grossRevenue),
          totalInstructorEarnings: Math.round(totalInstructorEarnings),
          platformEarnings: Math.round(platformEarnings),
          totalRefunds: Math.round(periodRefunds),
          platformEarningsAfterRefunds: Math.round(platformEarningsAfterRefunds),
          refundDetails,
          avgRating:
            totalReviewsAll > 0 ? (ratingSum / totalReviewsAll).toFixed(1) : "0",
          totalReviews: totalReviewsAll,
          newCourses,
          totalLiveSessions,
          totalAttendanceClasses,
        },
        period,
        courseTypeCounts,
        deliveryTypeCounts,
        topInstructors,
        instructors: instructorDetails.sort(
          (a, b) => b.totalRevenue - a.totalRevenue
        ),
      },
    });
  } catch (error) {
    console.error("Error in businessDashboard:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load business dashboard",
      error: error.message,
    });
  }
};
