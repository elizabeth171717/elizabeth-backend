
const express = require("express");

const {
  requestVerificationCode,
  verifyRewardsEmail,
  getRewardsAccount,
  logoutRewardsCustomer,
} = require("../controllers/rewardsController");

const router = express.Router({ mergeParams: true });

// POST /api/rricura/rewards/request-code
router.post("/:client/rewards/request-code", requestVerificationCode);

// POST /api/rricura/rewards/verify-code
router.post("/:client/rewards/verify-code", verifyRewardsEmail);

// Retrieve signed-in customer's rewards dashboard
router.get("/:client/rewards/me", getRewardsAccount);

// Sign out customer
router.post("/:client/rewards/logout", logoutRewardsCustomer);


module.exports = router;
