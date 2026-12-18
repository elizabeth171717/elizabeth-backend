
// routes/paymentRoutes.js
const express = require("express");
const { createPaymentIntent, createRewardsPaymentIntent, handlePayment } = require("../controllers/paymentController");

const router = express.Router({ mergeParams: true });

// POST /api/:client/create-payment-intent → mapped to createPaymentIntent
router.post("/:client/create-payment-intent", createPaymentIntent);

router.post(
  "/:client/rewards/create-payment-intent",
  createRewardsPaymentIntent
);

router.post(
  "/:client/rewards/payment",
  handlePayment
);

// POST /api/:client/payment → mapped to handlePayment
router.post("/:client/payment", handlePayment);


module.exports = router;
