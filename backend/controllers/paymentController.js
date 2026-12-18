const tenantConfigs = require("../config/tenantConfigs");
const orderSchema = require("../models/Order"); // ✅ import only schema
const rewardsAccountSchema = require("../models/RewardsAccount");
const getTenantDB = require("../utils/getTenantDB"); // ✅ dynamic connector
const sendEmail = require("../utils/sendEmail");
const getRewardsSession = require("../utils/getRewardsSession");

// Create PaymentIntent with tenant Stripe key
const createPaymentIntent = async (req, res) => {
   console.log("🎯 createPaymentIntent HIT", req.params.client); // Add this
  const { client } = req.params;
  const { total, customerEmail } = req.body;
console.log("💡 Incoming client:", client);
console.log("👉 client:", client);
  console.log("👉 total:", total);
  console.log("👉 customerEmail:", customerEmail);
console.log("💡 Full tenantConfigs:", tenantConfigs);
  const tenant = tenantConfigs[client];
console.log("🔐 Stripe Secret Key for", client, ":", tenant?.STRIPE_SECRET_KEY);

  if (!tenant || !tenant.STRIPE_SECRET_KEY) {
    return res.status(400).json({ message: "Client or Stripe key not recognized" });
  }

  const stripe = require("stripe")(tenant.STRIPE_SECRET_KEY);
  


  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(total * 100),
      currency: "usd",
      receipt_email: customerEmail,
    });

    return res.send({ clientSecret: paymentIntent.client_secret });
  } catch (error) {
    console.error("Payment Intent Error:", error);
    res.status(500).send("Internal Server Error");
  }
};



const createRewardsPaymentIntent = async (req, res) => {
  const { client } = req.params;
  const { total, eligibleSubtotal, orderNumber, customerEmail } = req.body;

  const tenant = tenantConfigs[client];

  if (!tenant || !tenant.STRIPE_SECRET_KEY) {
    return res.status(400).json({
      message: "Client or Stripe key not recognized",
    });
  }

  const session = getRewardsSession(req, client);

  if (!session) {
    return res.status(401).json({
      message: "Please sign in to redeem rewards.",
    });
  }

  try {
    const db = await getTenantDB(client);

    const RewardsAccount =
      db.models.RewardsAccount ||
      db.model("RewardsAccount", rewardsAccountSchema);

    const customer = await RewardsAccount.findOne({
      customerEmail: session.email,
      isVerified: true,
    });

    if (!customer) {
      return res.status(401).json({
        message: "Verified rewards account not found.",
      });
    }

    if (
      !Number.isFinite(Number(total)) ||
      !Number.isFinite(Number(eligibleSubtotal)) ||
      Number(total) <= 0 ||
      Number(eligibleSubtotal) < 0 ||
      !orderNumber
    ) {
      return res.status(400).json({
        message: "Invalid payment information.",
      });
    }

    if (
      customerEmail &&
      customerEmail.trim().toLowerCase() !== session.email
    ) {
      return res.status(403).json({
        message: "The rewards account email does not match the order email.",
      });
    }

  const totalCents = Math.round(Number(total) * 100);
const eligibleCents = Math.round(Number(eligibleSubtotal) * 100);

// Checkout has already applied rewards to the final total.
// Calculate the redemption amount for recording, NOT subtracting again.
const redeemCents = Math.min(
  customer.balanceCents,
  eligibleCents
);

// Charge exactly the final total received from checkout.
const amountToChargeCents = totalCents;

    if (amountToChargeCents < 50) {
      return res.status(400).json({
        message: "The remaining payment must be at least $0.50.",
      });
    }

    const stripe = require("stripe")(tenant.STRIPE_SECRET_KEY);

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountToChargeCents,
      currency: "usd",
      receipt_email: session.email,
      metadata: {
        client,
        orderNumber: String(orderNumber),
        rewardsEmail: session.email,
        rewardsRedeemedCents: String(redeemCents),
      },
    });

    return res.status(200).json({
      clientSecret: paymentIntent.client_secret,
      rewardsRedeemed: redeemCents / 100,
      amountToPay: amountToChargeCents / 100,
    });
  } catch (error) {
    console.error("Rewards Payment Intent Error:", error);

    return res.status(500).json({
      message: "Unable to create rewards payment.",
    });
  }
};

// Handle post-payment order saving and email sending


const handlePayment = async (req, res) => {
  const { client } = req.params;
  const { paymentIntentId, orderData } = req.body;

  const tenant = tenantConfigs[client];

  if (!tenant || !tenant.STRIPE_SECRET_KEY) {
    return res.status(400).json({
      message: "Client not recognized or missing Stripe key",
    });
  }

  const stripe = require("stripe")(tenant.STRIPE_SECRET_KEY);

  try {
    // 1. Verify Stripe payment
    const paymentIntent = await stripe.paymentIntents.retrieve(
      paymentIntentId
    );

    if (paymentIntent.status !== "succeeded") {
      return res.status(400).json({
        message: "Payment not completed yet",
      });
    }

    // 2. Read rewards redemption information from Stripe
    const rewardsRedeemedCents = Math.max(
      0,
      Number(paymentIntent.metadata?.rewardsRedeemedCents || 0)
    );

    let rewardsSession = null;

    if (rewardsRedeemedCents > 0) {
      rewardsSession = getRewardsSession(req, client);

      if (!rewardsSession) {
        return res.status(401).json({
          message: "Rewards session expired. Please sign in again.",
        });
      }

      if (
        paymentIntent.metadata?.client !== client ||
        paymentIntent.metadata?.orderNumber !== String(orderData.orderNumber) ||
        paymentIntent.metadata?.rewardsEmail !== rewardsSession.email
      ) {
        return res.status(403).json({
          message: "Rewards payment verification failed.",
        });
      }
    }

    console.log(
      `✅ Payment succeeded for order ${orderData.orderNumber}`
    );

    // 3. Connect to the correct tenant database
    const db = await getTenantDB(client);

    const Order =
      db.models.Order || db.model("Order", orderSchema);

    const RewardsAccount =
      db.models.RewardsAccount ||
      db.model("RewardsAccount", rewardsAccountSchema);

    // 4. Save order only once
    let savedOrder = await Order.findOne({
      orderNumber: orderData.orderNumber,
    });

    if (!savedOrder) {
      try {
        const newOrder = new Order({
          ...orderData,
          rewardsRedeemed: rewardsRedeemedCents / 100,
          rewardsRedeemedCents,
        });

        savedOrder = await newOrder.save();
      } catch (saveError) {
        // Handle simultaneous duplicate order submissions
        if (saveError.code === 11000) {
          savedOrder = await Order.findOne({
            orderNumber: orderData.orderNumber,
          });

          if (!savedOrder) throw saveError;
        } else {
          throw saveError;
        }
      }
    }

    // 5. Redeem rewards only once for this order
    if (rewardsRedeemedCents > 0) {
      const customerEmail = rewardsSession.email
        .trim()
        .toLowerCase();

      if (
        savedOrder.customerEmail.trim().toLowerCase() !==
        customerEmail
      ) {
        return res.status(403).json({
          message: "Rewards account does not match the order.",
        });
      }

      if (
        rewardsRedeemedCents >
        Math.round(Number(savedOrder.subtotal || 0) * 100)
      ) {
        return res.status(400).json({
          message: "Rewards redemption exceeds the eligible subtotal.",
        });
      }

      let rewardsAccount = await RewardsAccount.findOne({
        customerEmail,
        isVerified: true,
      });

      if (!rewardsAccount) {
        return res.status(400).json({
          message: "Verified rewards account not found.",
        });
      }

      // Check whether this order already redeemed rewards
      const existingRedemption = rewardsAccount.transactions.some(
        (transaction) =>
          transaction.orderNumber === savedOrder.orderNumber &&
          transaction.type === "redeemed"
      );

      if (!existingRedemption) {
        // Atomically deduct rewards, preventing a negative balance
        const redemptionUpdate = await RewardsAccount.updateOne(
          {
            _id: rewardsAccount._id,
            balanceCents: { $gte: rewardsRedeemedCents },
            transactions: {
              $not: {
                $elemMatch: {
                  orderNumber: savedOrder.orderNumber,
                  type: "redeemed",
                },
              },
            },
          },
          {
            $inc: {
              balanceCents: -rewardsRedeemedCents,
              lifetimeRedeemedCents: rewardsRedeemedCents,
            },
            $push: {
              transactions: {
                orderNumber: savedOrder.orderNumber,
                type: "redeemed",
                amountCents: rewardsRedeemedCents,
                description: `Rewards redeemed on order #${savedOrder.orderNumber}`,
              },
            },
          }
        );

        // If another request processed the redemption first,
        // check whether it was successfully recorded.
        if (redemptionUpdate.modifiedCount === 0) {
          rewardsAccount = await RewardsAccount.findById(
            rewardsAccount._id
          );

          const redemptionNowExists =
            rewardsAccount.transactions.some(
              (transaction) =>
                transaction.orderNumber === savedOrder.orderNumber &&
                transaction.type === "redeemed"
            );

          if (!redemptionNowExists) {
            return res.status(400).json({
              message: "Insufficient rewards balance.",
            });
          }
        }
      }
    }

    // 6. Calculate rewards earned from the qualifying food subtotal
    // Keep your existing earning calculation.
    const qualifyingAmountCents = Math.max(
      0,
      Math.round(Number(savedOrder.subtotal || 0) * 100)
    );

    // Approximately 3.33% ($5 for every $150)
    const rewardEarnedCents = Math.round(
      qualifyingAmountCents / 30
    );

    const customerEmail = savedOrder.customerEmail
      .trim()
      .toLowerCase();

    // 7. Create or find customer's rewards account
    let rewardsAccount;

    try {
      rewardsAccount = await RewardsAccount.findOneAndUpdate(
        { customerEmail },
        {
          $setOnInsert: {
            customerEmail,
            customerName: savedOrder.customerName,
          },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
        }
      );
    } catch (accountError) {
      // Another request may have created this email simultaneously
      if (accountError.code === 11000) {
        rewardsAccount = await RewardsAccount.findOne({
          customerEmail,
        });
      } else {
        throw accountError;
      }
    }

    if (!rewardsAccount) {
      throw new Error("Could not create or find rewards account");
    }

    // 8. Credit rewards only if this order hasn't earned them before
    let rewardCredited = false;

    if (rewardEarnedCents > 0) {
      const rewardUpdate = await RewardsAccount.updateOne(
        {
          _id: rewardsAccount._id,
          transactions: {
            $not: {
              $elemMatch: {
                orderNumber: savedOrder.orderNumber,
                type: "earned",
              },
            },
          },
        },
        {
          $inc: {
            balanceCents: rewardEarnedCents,
            lifetimeEarnedCents: rewardEarnedCents,
          },
          $push: {
            transactions: {
              orderNumber: savedOrder.orderNumber,
              type: "earned",
              amountCents: rewardEarnedCents,
              qualifyingAmountCents,
              description: `Rewards earned from order #${savedOrder.orderNumber}`,
            },
          },
        }
      );

      rewardCredited = rewardUpdate.modifiedCount > 0;
    }

    // 9. Get updated rewards balance
    rewardsAccount = await RewardsAccount.findById(
      rewardsAccount._id
    );

    const rewardEarned = rewardEarnedCents / 100;
    const rewardsBalance = rewardsAccount.balanceCents / 100;
    const rewardsRedeemed = rewardsRedeemedCents / 100;

    console.log("🎁 Rewards calculation:", {
      customerEmail,
      qualifyingAmount: qualifyingAmountCents / 100,
      rewardEarned,
      rewardsRedeemed,
      rewardsBalance,
      rewardCredited,
    });

    // 10. Send your existing confirmation email
    await sendEmail(
      savedOrder.customerEmail,
      savedOrder.customerName,
      {
        ...savedOrder.toObject(),
        rewardEarned,
        rewardsBalance,
        rewardsRedeemed,
        rewardsRedeemedCents,
      },
      client
    );

    return res.status(200).json({
      message: "Payment succeeded and order processed",
      rewards: {
        earned: rewardEarned,
        redeemed: rewardsRedeemed,
        balance: rewardsBalance,
        credited: rewardCredited,
      },
    });

  } catch (error) {
    console.error("❌ Error in handlePayment:", error);

    return res.status(500).json({
      message: "Server error during post-payment processing",
    });
  }
};


module.exports = { createPaymentIntent,  createRewardsPaymentIntent, handlePayment };