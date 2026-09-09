const TestResult = require('../models/TestResult');
const Course = require('../models/course');
const User = require('../models/user');
const Attendance = require('../models/attendance');
const Enrollment = require('../models/Enrollment');
const LiveSession = require('../models/LiveSession');
const mongoose = require('mongoose');

// ============ STUDENT PERFORMANCE MONITOR ============
exports.getStudentPerformance = async (req, res) => {
    try {
        const studentId = req.user.id;

        // Get all published test results for this student
        const testResults = await TestResult.find({
            'results.student': studentId,
            status: 'published'
        })
        .populate('uploadedBy', 'firstName lastName')
        .populate('course', 'courseName courseType')
        .sort({ testDate: -1 })
        .lean();

        // Transform to student-centric view
        const studentPerformance = testResults.map(tr => {
            const studentResult = tr.results.find(r => r.student.toString() === studentId);
            return {
                testId: tr._id,
                testName: tr.testName,
                testDate: tr.testDate,
                maxMarks: tr.maxMarks,
                courseName: tr.course?.courseName || 'General',
                courseType: tr.course?.courseType || 'online',
                marksObtained: studentResult?.marksObtained || 0,
                percentage: studentResult?.percentage || 0,
                rank: studentResult?.rank || null,
                remarks: studentResult?.remarks || '',
                instructor: tr.uploadedBy ? `${tr.uploadedBy.firstName} ${tr.uploadedBy.lastName}` : 'Unknown'
            };
        });

        // Calculate overall stats
        const totalTests = studentPerformance.length;
        const avgPercentage = totalTests > 0 
            ? studentPerformance.reduce((sum, t) => sum + t.percentage, 0) / totalTests 
            : 0;
        const bestScore = totalTests > 0 
            ? Math.max(...studentPerformance.map(t => t.percentage)) 
            : 0;
        const totalMarksObtained = studentPerformance.reduce((sum, t) => sum + t.marksObtained, 0);
        const totalMaxMarks = studentPerformance.reduce((sum, t) => sum + t.maxMarks, 0);

        // Course-wise performance
        const coursePerformance = {};
        studentPerformance.forEach(t => {
            if (!coursePerformance[t.courseName]) {
                coursePerformance[t.courseName] = { 
                    tests: 0, 
                    totalPercentage: 0, 
                    totalMarks: 0, 
                    totalMaxMarks: 0,
                    courseType: t.courseType 
                };
            }
            coursePerformance[t.courseName].tests++;
            coursePerformance[t.courseName].totalPercentage += t.percentage;
            coursePerformance[t.courseName].totalMarks += t.marksObtained;
            coursePerformance[t.courseName].totalMaxMarks += t.maxMarks;
        });

        const courseStats = Object.entries(coursePerformance).map(([name, data]) => ({
            courseName: name,
            courseType: data.courseType,
            testsTaken: data.tests,
            avgPercentage: Math.round(data.totalPercentage / data.tests * 100) / 100,
            totalMarks: data.totalMarks,
            totalMaxMarks: data.totalMaxMarks
        }));

        res.status(200).json({
            success: true,
            data: {
                summary: {
                    totalTests,
                    avgPercentage: Math.round(avgPercentage * 100) / 100,
                    bestScore,
                    totalMarksObtained,
                    totalMaxMarks,
                    overallPercentage: totalMaxMarks > 0 ? Math.round((totalMarksObtained / totalMaxMarks) * 10000) / 100 : 0
                },
                testHistory: studentPerformance,
                courseWiseStats: courseStats
            }
        });
    } catch (error) {
        console.error('Error getting student performance:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch student performance' });
    }
};

// ============ INSTRUCTOR PERFORMANCE MONITOR ============
exports.getInstructorPerformance = async (req, res) => {
    try {
        const instructorId = req.user.id;

        // Get instructor's courses
        const courses = await Course.find({ instructor: instructorId })
            .populate('category', 'name')
            .lean();

        const courseIds = courses.map(c => c._id);

        // Get test results for these courses
        const testResults = await TestResult.find({ 
            uploadedBy: instructorId,
            status: 'published'
        })
        .populate('course', 'courseName courseType')
        .populate('results.student', 'firstName lastName email')
        .sort({ testDate: -1 })
        .lean();

        // Get attendance stats for courses
        const attendanceStats = await Attendance.aggregate([
            { $match: { course: { $in: courseIds } } },
            { $unwind: '$records' },
            { $group: {
                _id: { course: '$course', student: '$records.student' },
                totalClasses: { $sum: 1 },
                attendedClasses: { $sum: { $cond: ['$records.present', 1, 0] } }
            }},
            { $group: {
                _id: '$_id.course',
                avgAttendanceRate: { 
                    $avg: { $multiply: [{ $divide: ['$attendedClasses', '$totalClasses'] }, 100] }
                },
                totalStudents: { $sum: 1 }
            }}
        ]);

        // Get enrollment stats
        const enrollmentStats = await Enrollment.aggregate([
            { $match: { 'enrolledCourses.courseId': { $in: courseIds } } },
            { $unwind: '$enrolledCourses' },
            { $match: { 'enrolledCourses.courseId': { $in: courseIds } } },
            { $group: {
                _id: '$enrolledCourses.courseId',
                studentsEnrolled: { $sum: 1 },
                totalRevenue: { $sum: '$enrolledCourses.amount' }
            }}
        ]);

        // Get ratings and individual reviews for courses
        const RatingAndReview = require('../models/ratingAndReview');
        const ratings = await RatingAndReview.aggregate([
            { $match: { course: { $in: courseIds } } },
            { $group: {
                _id: '$course',
                avgRating: { $avg: '$rating' },
                totalReviews: { $sum: 1 },
                reviews: { $push: { rating: '$rating', review: '$review', student: '$user' } }
            }}
        ]);

        // Get instructor attendance stats (days present, classes conducted)
        const instructorAttendanceStats = await Attendance.aggregate([
            { $match: { course: { $in: courseIds }, 'instructorAttendance.present': true } },
            { $group: {
                _id: '$course',
                daysPresent: { $sum: 1 },
                qrMarks: { $sum: { $cond: [{ $eq: ['$instructorAttendance.method', 'qr'] }, 1, 0] } },
                liveAutoMarks: { $sum: { $cond: [{ $eq: ['$instructorAttendance.method', 'live_auto'] }, 1, 0] } }
            }}
        ]);

        // Get total classes conducted (all attendance records)
        const totalClassesConducted = await Attendance.aggregate([
            { $match: { course: { $in: courseIds } } },
            { $group: { _id: '$course', totalClasses: { $sum: 1 } } }
        ]);

        // Populate review student names
        const allReviewUserIds = ratings.flatMap(r => r.reviews.map(rev => rev.student)).filter(Boolean);
        const reviewUsers = await User.find({ _id: { $in: allReviewUserIds } }).select('firstName lastName').lean();
        const userMap = {};
        reviewUsers.forEach(u => { userMap[u._id.toString()] = `${u.firstName} ${u.lastName}`; });

        // Build course performance
        const coursePerformance = courses.map(course => {
            const courseTestResults = testResults.filter(tr => tr.course?._id?.toString() === course._id.toString());
            
            const totalTests = courseTestResults.length;
            const totalStudentsTested = new Set(courseTestResults.flatMap(tr => 
                tr.results.map(r => r.student.toString())
            )).size;

            const avgTestScore = totalTests > 0 
                ? courseTestResults.reduce((sum, tr) => 
                    sum + tr.results.reduce((s, r) => s + r.percentage, 0) / tr.results.length, 0) / totalTests 
                : 0;

            const attendance = attendanceStats.find(a => a._id.toString() === course._id.toString());
            const enrollment = enrollmentStats.find(e => e._id.toString() === course._id.toString());
            const rating = ratings.find(r => r._id.toString() === course._id.toString());
            const instructorAtt = instructorAttendanceStats.find(a => a._id.toString() === course._id.toString());
            const classesConducted = totalClassesConducted.find(c => c._id.toString() === course._id.toString());

            return {
                courseId: course._id,
                courseName: course.courseName,
                courseType: course.courseType,
                deliveryType: course.deliveryType,
                status: course.status,
                totalTests,
                totalStudentsTested,
                avgTestScore: Math.round(avgTestScore * 100) / 100,
                avgAttendanceRate: attendance ? Math.round(attendance.avgAttendanceRate * 100) / 100 : 0,
                studentsEnrolled: enrollment?.studentsEnrolled || course.studentsEnrolled?.length || 0,
                totalRevenue: enrollment?.totalRevenue || 0,
                avgRating: rating ? Math.round(rating.avgRating * 10) / 10 : 0,
                totalReviews: rating?.totalReviews || 0,
                reviews: (rating?.reviews || []).slice(0, 5).map(r => ({
                    rating: r.rating,
                    review: r.review,
                    studentName: userMap[r.student?.toString()] || 'Unknown'
                })),
                // Instructor attendance
                daysPresent: instructorAtt?.daysPresent || 0,
                totalClasses: classesConducted?.totalClasses || 0,
                qrAttendanceMarks: instructorAtt?.qrMarks || 0,
                liveAttendanceMarks: instructorAtt?.liveAutoMarks || 0
            };
        });

        // Overall instructor stats
        const totalCourses = courses.length;
        const totalStudents = courses.reduce((sum, c) => sum + (c.studentsEnrolled?.length || 0), 0);
        const totalTests = testResults.length;
        const avgInstructorScore = totalTests > 0 
            ? testResults.reduce((sum, tr) => 
                sum + tr.results.reduce((s, r) => s + r.percentage, 0) / tr.results.length, 0) / totalTests 
            : 0;

        // Overall instructor attendance
        const totalDaysPresent = instructorAttendanceStats.reduce((sum, a) => sum + a.daysPresent, 0);
        const totalClassesAll = totalClassesConducted.reduce((sum, c) => sum + c.totalClasses, 0);

        res.status(200).json({
            success: true,
            data: {
                summary: {
                    totalCourses,
                    totalStudents,
                    totalTestsConducted: totalTests,
                    avgStudentScore: Math.round(avgInstructorScore * 100) / 100,
                    totalRevenue: enrollmentStats.reduce((sum, e) => sum + e.totalRevenue, 0),
                    totalDaysPresent: totalDaysPresent,
                    totalClassesConducted: totalClassesAll,
                    overallAttendanceRate: totalClassesAll > 0 ? Math.round((totalDaysPresent / totalClassesAll) * 10000) / 100 : 0
                },
                coursePerformance
            }
        });
    } catch (error) {
        console.error('Error getting instructor performance:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch instructor performance' });
    }
};

// ============ INSTRUCTOR COURSE DETAILED PERFORMANCE ============
exports.getInstructorCoursePerformance = async (req, res) => {
    try {
        const { courseId } = req.params;
        const instructorId = req.user.id;

        console.log('COURSE PERFORMANCE DEBUG:', { courseId, instructorId });

        // Verify instructor owns this course
        const course = await Course.findOne({ _id: courseId, instructor: instructorId });
        console.log('Course found:', !!course);
        if (!course) {
            return res.status(404).json({ success: false, message: 'Course not found' });
        }

        // Get test results for this course
        const testResults = await TestResult.find({ 
            course: courseId,
            status: 'published'
        })
        .populate('results.student', 'firstName lastName email')
        .sort({ testDate: -1 })
        .lean();

        console.log('Test results found:', testResults.length);

        // Get attendance stats
        const attendanceStats = await Attendance.aggregate([
            { $match: { course: new mongoose.Types.ObjectId(courseId) } },
            { $unwind: '$records' },
            { $group: {
                _id: '$records.student',
                totalClasses: { $sum: 1 },
                attendedClasses: { $sum: { $cond: ['$records.present', 1, 0] } }
            }},
            { $project: {
                _id: 1,
                totalClasses: 1,
                attendedClasses: 1,
                attendanceRate: { 
                    $multiply: [{ $divide: ['$attendedClasses', '$totalClasses'] }, 100] 
                }
            }},
            { $lookup: {
                from: 'users',
                localField: '_id',
                foreignField: '_id',
                as: 'student'
            }},
            { $unwind: '$student' },
            { $project: {
                studentId: '$_id',
                studentName: { $concat: ['$student.firstName', ' ', '$student.lastName'] },
                studentEmail: '$student.email',
                totalClasses: 1,
                attendedClasses: 1,
                attendanceRate: 1
            }}
        ]);

        console.log('Attendance stats:', attendanceStats.length);

        // Build student performance table
        const studentPerformance = attendanceStats.map(a => {
            const studentTestResults = testResults.flatMap(tr => 
                tr.results.filter(r => r.student.toString() === a.studentId.toString())
            );
            
            const avgTestScore = studentTestResults.length > 0
                ? studentTestResults.reduce((sum, r) => sum + r.percentage, 0) / studentTestResults.length
                : 0;

            return {
                studentId: a.studentId,
                studentName: a.studentName,
                studentEmail: a.studentEmail,
                totalClasses: a.totalClasses,
                attendedClasses: a.attendedClasses,
                attendanceRate: Math.round(a.attendanceRate * 100) / 100,
                testsTaken: studentTestResults.length,
                avgTestScore: Math.round(avgTestScore * 100) / 100,
                latestTestDate: studentTestResults.length > 0 
                    ? studentTestResults.sort((a, b) => new Date(b.testDate) - new Date(a.testDate))[0].testDate 
                    : null
            };
        });

        // Test summary
        const testSummary = testResults.map(tr => ({
            testId: tr._id,
            testName: tr.testName,
            testDate: tr.testDate,
            maxMarks: tr.maxMarks,
            totalStudents: tr.results.length,
            avgScore: Math.round(tr.results.reduce((sum, r) => sum + r.percentage, 0) / tr.results.length * 100) / 100,
            topScore: Math.max(...tr.results.map(r => r.percentage)),
            lowestScore: Math.min(...tr.results.map(r => r.percentage))
        }));

        res.status(200).json({
            success: true,
            data: {
                course: {
                    _id: course._id,
                    courseName: course.courseName,
                    courseType: course.courseType,
                    deliveryType: course.deliveryType
                },
                studentPerformance,
                testSummary,
                overallAttendanceRate: attendanceStats.length > 0 
                    ? Math.round(attendanceStats.reduce((sum, a) => sum + a.attendanceRate, 0) / attendanceStats.length * 100) / 100 
                    : 0
            }
        });
    } catch (error) {
        console.error('Error getting course performance:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch course performance', error: error.message });
    }
};
// ============ INSTRUCTOR: single-student full performance (merged manage-students detail) ============
const CAL_DAYS = 60;
const calDateKey = (d) => {
  const x = new Date(d);
  if (isNaN(x)) return null;
  const m = String(x.getMonth() + 1).padStart(2, "0");
  const day = String(x.getDate()).padStart(2, "0");
  return `${x.getFullYear()}-${m}-${day}`;
};

exports.getInstructorStudentPerformance = async (req, res) => {
  try {
    const { studentId } = req.params;
    const instructorId = req.user.id;
    if (!mongoose.Types.ObjectId.isValid(studentId)) {
      return res.status(400).json({ success: false, message: "Invalid student id" });
    }

    // Courses this instructor owns/co-teaches
    const owned = await Course.find({
      $or: [{ instructor: instructorId }, { instructors: instructorId }],
    })
      .select("_id courseName courseType deliveryType status")
      .lean();
    const courseIds = owned.map((c) => c._id);

    // Student + enrollment registration number
    const student = await User.findById(studentId)
      .select("firstName lastName email image accountType")
      .lean();
    if (!student || student.accountType !== "Student") {
      return res.status(404).json({ success: false, message: "Student not found" });
    }
    const enrollment = await Enrollment.findOne({ student: studentId })
      .select("regNumber discountPercentage")
      .lean();

    // Courses of this instructor in which the student is enrolled
    const enrolledCourses = [];
    for (const c of owned) {
      const inEnrolled = await Course.exists({
        _id: c._id,
        studentsEnrolled: studentId,
      });
      if (inEnrolled) enrolledCourses.push(c);
    }

    // ---- Attendance-based calendar events (trailing CAL_DAYS) ----
    const start = new Date();
    start.setDate(start.getDate() - CAL_DAYS);
    const attendanceDocs = await Attendance.find({
      course: { $in: enrolledCourses.map((c) => c._id) },
      date: { $gte: start },
    })
      .select("course date records")
      .lean();

    const byDay = new Map();
    const pushEv = (key, ev) => {
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(ev);
    };

    for (const ad of attendanceDocs) {
      const rec = (ad.records || []).find(
        (r) => r.student && r.student.toString() === studentId
      );
      if (!rec) continue;
      const key = calDateKey(ad.date);
      const c = enrolledCourses.find(
        (x) => x._id.toString() === ad.course.toString()
      );
      const label = (c && c.courseName) || "Class";
      pushEv(key, {
        state: rec.present ? "present" : "leave",
        label,
        time: rec.present ? "" : "",
      });
    }

    // ---- Live sessions the student joined (online / converted) ----
    const liveDocs = await LiveSession.find({
      course: { $in: enrolledCourses.map((c) => c._id) },
      status: "ended",
      participants: studentId,
      startedAt: { $gte: start },
    })
      .select("course startedAt participants")
      .lean();
    for (const ls of liveDocs) {
      const key = calDateKey(ls.startedAt || ls.createdAt);
      if (!key) continue;
      const c = enrolledCourses.find(
        (x) => x._id.toString() === ls.course.toString()
      );
      const d = new Date(ls.startedAt || ls.createdAt);
      const time = `${String(d.getHours()).padStart(2, "0")}:${String(
        d.getMinutes()
      ).padStart(2, "0")}`;
      pushEv(key, { state: "online-live", label: (c && c.courseName) || "Live class", time });
    }

    // Sorted ascending days, events time-first
    const calendar = [...byDay.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, events]) => ({
        date,
        events: events.sort((a, b) => ((a.time || "99:99") < (b.time || "99:99") ? -1 : 1)),
      }));

    const counts = { present: 0, leave: 0, onlineLive: 0, convertedLive: 0, holiday: 0 };
    for (const d of calendar) {
      for (const ev of d.events) {
        if (ev.state === "present") counts.present++;
        else if (ev.state === "leave") counts.leave++;
        else if (ev.state === "online-live") counts.onlineLive++;
      }
    }

    // ---- Per-course tests (taken + missed) ----
    const publishedTests = await TestResult.find({
      course: { $in: enrolledCourses.map((c) => c._id) },
      status: "published",
    })
      .select("testName testDate maxMarks course results")
      .lean();

    const courseWise = [];
    for (const c of enrolledCourses) {
      const tests = publishedTests.filter(
        (t) => t.course && t.course.toString() === c._id.toString()
      );
      const myRows = [];
      let missed = 0;
      let sumPct = 0;
      let taken = 0;
      for (const t of tests) {
        const mine = (t.results || []).find(
          (r) => r.student && r.student.toString() === studentId
        );
        if (mine) {
          taken++;
          sumPct += mine.percentage || 0;
          myRows.push({
            testId: t._id,
            testName: t.testName,
            testDate: t.testDate,
            maxMarks: t.maxMarks,
            marksObtained: mine.marksObtained,
            percentage: mine.percentage,
            rank: mine.rank,
            remarks: mine.remarks,
            state: "taken",
          });
        } else {
          missed++;
          myRows.push({
            testId: t._id,
            testName: t.testName,
            testDate: t.testDate,
            maxMarks: t.maxMarks,
            marksObtained: null,
            percentage: null,
            rank: null,
            remarks: "",
            state: "missed",
          });
        }
      }
      // Attendance per course (present/absent days) from records present flags
      let present = 0;
      let absent = 0;
      for (const ad of attendanceDocs) {
        if (ad.course.toString() !== c._id.toString()) continue;
        const rec = (ad.records || []).find(
          (r) => r.student && r.student.toString() === studentId
        );
        if (!rec) continue;
        if (rec.present) present++;
        else absent++;
      }
      courseWise.push({
        courseId: c._id,
        courseName: c.courseName,
        courseType: c.courseType,
        deliveryType: c.deliveryType,
        presentDays: present,
        absentDays: absent,
        testsTaken: taken,
        testsMissed: missed,
        avgPercentage: taken ? Math.round((sumPct / taken) * 100) / 100 : 0,
        tests: myRows.sort((a, b) => new Date(b.testDate) - new Date(a.testDate)),
      });
    }

    courseWise.sort((a, b) => a.courseName.localeCompare(b.courseName));

    const allRows = courseWise.flatMap((cw) => cw.tests);
    const takenRows = allRows.filter((t) => t.state === "taken");
    const overallAvg = takenRows.length
      ? Math.round((takenRows.reduce((s, t) => s + (t.percentage || 0), 0) / takenRows.length) * 100) / 100
      : 0;

    res.status(200).json({
      success: true,
      data: {
        student: {
          _id: student._id,
          firstName: student.firstName,
          lastName: student.lastName,
          email: student.email,
          image: student.image,
          regNumber: enrollment?.regNumber || "",
          discountPercentage: enrollment?.discountPercentage || 0,
        },
        summary: {
          courses: courseWise.length,
          presentDays: counts.present,
          absentDays: counts.leave,
          liveDays: counts.onlineLive,
          testsTaken: takenRows.length,
          testsMissed: allRows.length - takenRows.length,
          overallAvg: overallAvg,
        },
        calendar,
        counts,
        courseWise,
      },
    });
  } catch (error) {
    console.error("Error in getInstructorStudentPerformance:", error);
    res.status(500).json({ success: false, message: "Failed to fetch student performance", error: error.message });
  }
};
