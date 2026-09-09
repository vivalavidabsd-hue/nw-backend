const express = require('express');
const router = express.Router();
const User = require('../models/user');
const Enrollment = require('../models/Enrollment');
const { auth, isInstructor } = require('../middleware/auth');

// ============================================================
// GET /api/v1/referral/code — Get current user's referral code
// ============================================================
router.get('/code', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('referralCode firstName lastName email');
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        // Auto-generate referral code if not exists (use reg number for enrolled students, else generate)
        if (!user.referralCode) {
            const enrollment = await Enrollment.findOne({ student: user._id });
            if (enrollment && enrollment.regNumber) {
                user.referralCode = enrollment.regNumber;
            } else {
                // Generate a unique code: NW + random 6 chars, retry on collision
                let attempts = 0;
                while (attempts < 5) {
                    const candidate = 'NW-' + Math.random().toString(36).substring(2, 8).toUpperCase();
                    const exists = await User.findOne({ referralCode: candidate });
                    if (!exists) {
                        user.referralCode = candidate;
                        break;
                    }
                    attempts++;
                }
                if (!user.referralCode) {
                    // Fallback: use user ID suffix to guarantee uniqueness
                    user.referralCode = 'NW-' + user._id.toString().slice(-6).toUpperCase();
                }
            }
            await user.save();
        }

        res.status(200).json({ success: true, data: { referralCode: user.referralCode } });
    } catch (error) {
        console.error('Error fetching referral code:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch referral code' });
    }
});

// ============================================================
// GET /api/v1/referral/wallet — Get wallet info (points, referrals count, history)
// ============================================================
router.get('/wallet', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('referralPoints referralCode firstName lastName');
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        // Count how many people this user has referred
        const referralCount = await User.countDocuments({ referredBy: user._id });

        // Get list of referred students with their first purchase status
        const referredUsers = await User.find({ referredBy: user._id })
            .select('firstName lastName email firstPurchaseDone createdAt')
            .sort({ createdAt: -1 })
            .lean();

        // Get the site URL for share link
        const siteUrl = process.env.SITE_URL || 'https://northernwarriors.in';

        res.status(200).json({
            success: true,
            data: {
                referralPoints: user.referralPoints || 0,
                referralCode: user.referralCode,
                referralCount,
                referredUsers,
                shareLink: `${siteUrl}/signup?ref=${user.referralCode}`,
            }
        });
    } catch (error) {
        console.error('Error fetching wallet:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch wallet info' });
    }
});

// ============================================================
// POST /api/v1/referral/validate — Validate a referral code (public, used during signup)
// Returns only first name to prevent data harvesting
// ============================================================
router.post('/validate', async (req, res) => {
    try {
        const { code } = req.body;
        if (!code) return res.status(400).json({ success: false, message: 'Referral code is required' });

        const referrer = await User.findOne({ referralCode: code.trim().toUpperCase() })
            .select('firstName');

        if (!referrer) {
            return res.status(404).json({ success: false, message: 'Invalid referral code' });
        }

        res.status(200).json({
            success: true,
            message: `Referred by ${referrer.firstName}`,
            data: { referrerName: referrer.firstName }
        });
    } catch (error) {
        console.error('Error validating referral code:', error);
        res.status(500).json({ success: false, message: 'Failed to validate referral code' });
    }
});

// ============================================================
// GET /api/v1/referral/stats — Admin/Instructor: total referral points paid out
// ============================================================
router.get('/stats', auth, isInstructor, async (req, res) => {
    try {
        const totalPaidOut = await User.aggregate([
            { $group: { _id: null, total: { $sum: "$referralPoints" } } }
        ]);
        const pendingPoints = totalPaidOut.length ? totalPaidOut[0].total : 0;

        // Also get total points that were ever awarded (from withdrawal history)
        const WithdrawalRequest = require('../models/WithdrawalRequest');
        const paidWithdrawals = await WithdrawalRequest.aggregate([
            { $match: { status: "paid" } },
            { $group: { _id: null, total: { $sum: "$points" } } }
        ]);
        const totalWithdrawn = paidWithdrawals.length ? paidWithdrawals[0].total : 0;

        res.status(200).json({
            success: true,
            data: { totalWithdrawn, pendingPoints }
        });
    } catch (error) {
        console.error('Error fetching referral stats:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch referral stats' });
    }
});

module.exports = router;
