
const mongoose = require("mongoose");

const rewardTransactionSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      required: true,
    },

    type: {
      type: String,
      enum: ["earned", "redeemed", "refund_reversal", "adjustment"],
      required: true,
    },

    // Store money in cents: 100 = $1.00
    amountCents: {
      type: Number,
      required: true,
    },

    qualifyingAmountCents: {
      type: Number,
      default: 0,
    },

    description: {
      type: String,
      default: "",
    },

    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const rewardsAccountSchema = new mongoose.Schema(
  {
    customerEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },

    customerName: {
      type: String,
      default: "",
    },

    // Available rewards balance
    balanceCents: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Lifetime rewards earned
    lifetimeEarnedCents: {
      type: Number,
      default: 0,
    },

    // Lifetime rewards redeemed
    lifetimeRedeemedCents: {
      type: Number,
      default: 0,
    },

    // Customers can earn before creating/verifying an account
    isVerified: {
      type: Boolean,
      default: false,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },


verificationCodeHash: {
  type: String,
  default: undefined,
},

verificationCodeExpiresAt: {
  type: Date,
  default: null,
},

verificationAttempts: {
  type: Number,
  default: 0,
},

verificationLastSentAt: {
  type: Date,
  default: null,
},


    transactions: {
      type: [rewardTransactionSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

// One rewards account per normalized customer email
rewardsAccountSchema.index(
  { customerEmail: 1 },
  { unique: true }
);

module.exports = rewardsAccountSchema;