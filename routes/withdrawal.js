const express = require('express');
const router = express.Router();
const User = require('../models/user');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const { auth, isInstructor } = require('../middleware/auth');

// ============================================================
// POST /api/v1/withdrawal/create — Student creates withdrawal request
// ============================================================
router.post('/create', auth, async (req, res) => {
    try {
        const { points, paymentMethod, upiId, upiPhone, upiName, bankHolderName, bankAccountNumber, bankIfsc, bankTransferMode } = req.body;

        // Validate points — minimum 50 points per withdrawal
        if (!points || points <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid points amount' });
        }
        if (points < 50) {
            return res.status(400).json({ success: false, message: 'Minimum 50 points required for withdrawal' });
        }

        // Check user has enough points
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        if ((user.referralPoints || 0) < points) {
            return res.status(400).json({ success: false, message: 'Insufficient referral points' });
        }

        // Block if user already has a pending withdrawal request (prevent over-withdrawal)
        const existingPending = await WithdrawalRequest.findOne({ student: req.user.id, status: 'pending' });
        if (existingPending) {
            return res.status(400).json({ success: false, message: 'You already have a pending withdrawal request. Please wait for it to be processed.' });
        }

        // Validate payment method details
        if (paymentMethod === 'upi') {
            if (!upiId || !upiPhone || !upiName) {
                return res.status(400).json({ success: false, message: 'UPI ID, phone, and name are required' });
            }
        } else if (paymentMethod === 'bank') {
            if (!bankHolderName || !bankAccountNumber || !bankIfsc || !bankTransferMode) {
                return res.status(400).json({ success: false, message: 'All bank details are required' });
            }
        } else {
            return res.status(400).json({ success: false, message: 'Payment method must be upi or bank' });
        }

        // Deduct points from user (atomic) — re-check balance inside the query to prevent race conditions
        const updated = await User.findOneAndUpdate(
            { _id: req.user.id, referralPoints: { $gte: points } },
            { $inc: { referralPoints: -points } },
            { new: true }
        );
        if (!updated) {
            return res.status(400).json({ success: false, message: 'Insufficient points (race condition)' });
        }

        // Create withdrawal request
        const request = await WithdrawalRequest.create({
            student: req.user.id,
            studentName: `${user.firstName} ${user.lastName}`,
            studentEmail: user.email,
            points,
            paymentMethod,
            upiId: paymentMethod === 'upi' ? upiId : undefined,
            upiPhone: paymentMethod === 'upi' ? upiPhone : undefined,
            upiName: paymentMethod === 'upi' ? upiName : undefined,
            bankHolderName: paymentMethod === 'bank' ? bankHolderName : undefined,
            bankAccountNumber: paymentMethod === 'bank' ? bankAccountNumber : undefined,
            bankIfsc: paymentMethod === 'bank' ? bankIfsc : undefined,
            bankTransferMode: paymentMethod === 'bank' ? bankTransferMode : undefined,
        });

        res.status(201).json({ success: true, message: 'Withdrawal request submitted', data: request });
    } catch (error) {
        console.error('Error creating withdrawal request:', error);
        res.status(500).json({ success: false, message: 'Failed to create withdrawal request' });
    }
});

// ============================================================
// GET /api/v1/withdrawal/my — Student gets their withdrawal history
// ============================================================
router.get('/my', auth, async (req, res) => {
    try {
        const requests = await WithdrawalRequest.find({ student: req.user.id })
            .sort({ createdAt: -1 })
            .lean();
        res.status(200).json({ success: true, data: requests });
    } catch (error) {
        console.error('Error fetching withdrawals:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch withdrawal history' });
    }
});

// ============================================================
// GET /api/v1/withdrawal/all — Instructor gets all withdrawal requests
// ============================================================
router.get('/all', auth, isInstructor, async (req, res) => {
    try {
        const requests = await WithdrawalRequest.find({})
            .sort({ createdAt: -1 })
            .lean();
        res.status(200).json({ success: true, data: requests });
    } catch (error) {
        console.error('Error fetching withdrawals:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch withdrawal requests' });
    }
});

// ============================================================
// PUT /api/v1/withdrawal/pay — Instructor marks withdrawal as paid
// ============================================================
router.put('/pay', auth, isInstructor, async (req, res) => {
    try {
        const { requestId, transactionId } = req.body;
        if (!requestId || !transactionId) {
            return res.status(400).json({ success: false, message: 'Request ID and transaction ID are required' });
        }

        const request = await WithdrawalRequest.findById(requestId);
        if (!request) return res.status(404).json({ success: false, message: 'Withdrawal request not found' });
        if (request.status !== 'pending') {
            return res.status(400).json({ success: false, message: 'Request is not pending' });
        }

        // Block self-payment: instructor cannot mark their own withdrawal as paid
        if (request.student.toString() === req.user.id) {
            return res.status(403).json({ success: false, message: 'You cannot approve your own withdrawal request' });
        }

        request.status = 'paid';
        request.transactionId = transactionId;
        request.paidBy = req.user.id;
        request.paidAt = new Date();
        request.updatedAt = new Date();
        await request.save();

        res.status(200).json({ success: true, message: 'Marked as paid', data: request });
    } catch (error) {
        console.error('Error marking as paid:', error);
        res.status(500).json({ success: false, message: 'Failed to mark as paid' });
    }
});

// ============================================================
// PUT /api/v1/withdrawal/reject — Instructor rejects withdrawal (refunds points)
// ============================================================
router.put('/reject', auth, isInstructor, async (req, res) => {
    try {
        const { requestId } = req.body;
        if (!requestId) return res.status(400).json({ success: false, message: 'Request ID is required' });

        const request = await WithdrawalRequest.findById(requestId);
        if (!request) return res.status(404).json({ success: false, message: 'Withdrawal request not found' });
        if (request.status !== 'pending') {
            return res.status(400).json({ success: false, message: 'Request is not pending' });
        }

        // Block self-rejection: cannot reject your own withdrawal request
        if (request.student.toString() === req.user.id) {
            return res.status(403).json({ success: false, message: 'You cannot reject your own withdrawal request' });
        }

        // Refund points to user (atomic)
        await User.findOneAndUpdate(
            { _id: request.student },
            { $inc: { referralPoints: request.points } }
        );

        request.status = 'rejected';
        request.updatedAt = new Date();
        await request.save();

        res.status(200).json({ success: true, message: 'Rejected and points refunded', data: request });
    } catch (error) {
        console.error('Error rejecting withdrawal:', error);
        res.status(500).json({ success: false, message: 'Failed to reject withdrawal' });
    }
});

module.exports = router;
