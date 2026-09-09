const User = require('../models/user');

// In-memory reference to the signaling server's rooms map
let signalingNsp = null;

exports.setSignalingRef = (ref) => {
  signalingNsp = ref;
};

// Get online peers for a list of rooms (for reconnection)
exports.lookupPeers = async (req, res) => {
  try {
    const { roomIds } = req.body;

    if (!Array.isArray(roomIds) || roomIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'roomIds array is required',
      });
    }

    const result = {};
    if (signalingNsp && signalingNsp.getOnlinePeers) {
      for (const roomId of roomIds) {
        result[roomId] = signalingNsp.getOnlinePeers(roomId);
      }
    }

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('PeerChat lookup error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to lookup peers',
    });
  }
};

// Get user profile info for PeerChat (returns safe fields only)
exports.getPeerProfile = async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId)
      .select('firstName lastName email image accountType')
      .lean();

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        image: user.image,
        accountType: user.accountType,
      },
    });
  } catch (error) {
    console.error('PeerChat profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get peer profile',
    });
  }
};
