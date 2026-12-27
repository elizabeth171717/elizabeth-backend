
const crypto = require("crypto");
const tenantConfigs = require("../config/tenantConfigs");
const rewardsAccountSchema = require("../models/RewardsAccount");
const orderSchema = require("../models/Order");
const getTenantDB = require("../utils/getTenantDB");
const sendRewardsVerificationEmail = require("../utils/sendRewardsVerificationEmail");

const CODE_EXPIRATION_MINUTES = 10;
const RESEND_WAIT_SECONDS = 60;
const MAX_VERIFICATION_ATTEMPTS = 5;

const SESSION_COOKIE_NAME = "rricura_rewards_session";
const SESSION_DURATION_SECONDS = 30 * 24 * 60 * 60;

// Uses the secret configured for this client in tenantConfigs.js
const hashVerificationCode = (code, email, client) => {
  const secret = tenantConfigs[client]?.REWARDS_VERIFICATION_SECRET;

  if (!secret) {
    throw new Error("Rewards verification secret is missing");
  }

  return crypto
    .createHmac("sha256", secret)
    .update(`${email}:${code}`)
    .digest("hex");
};

const generateVerificationCode = () => {
  return crypto.randomInt(100000, 1000000).toString();
};

const createRewardsSessionToken = (email, client) => {
  const secret = tenantConfigs[client]?.REWARDS_VERIFICATION_SECRET;

  if (!secret) {
    throw new Error("Rewards verification secret is missing");
  }

  const payload = Buffer.from(
    JSON.stringify({
      email,
      client,
      exp: Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS,
    })
  ).toString("base64url");

  const signature = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
};

const verifyRewardsSessionToken = (token, client) => {
  try {
    const secret = tenantConfigs[client]?.REWARDS_VERIFICATION_SECRET;

    if (!secret || !token) return null;

    const [payload, signature] = token.split(".");

    if (!payload || !signature) return null;

    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("base64url");

    const actualBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expectedSignature);

    if (
      actualBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(actualBuffer, expectedBuffer)
    ) {
      return null;
    }

    const session = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    );

    if (
      session.client !== client ||
      !session.email ||
      session.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    return session;
  } catch (error) {
    return null;
  }
};

const getRewardsSession = (req, client) => {
  const cookies = req.headers.cookie || "";

  const sessionCookie = cookies
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) =>
      cookie.startsWith(`${SESSION_COOKIE_NAME}=`)
    );

  if (!sessionCookie) return null;

  const token = sessionCookie.substring(
    SESSION_COOKIE_NAME.length + 1
  );

  return verifyRewardsSessionToken(token, client);
};

const setRewardsSessionCookie = (res, token) => {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    maxAge: SESSION_DURATION_SECONDS * 1000,
    path: "/api/rricura/rewards",
  });
};


// REQUEST VERIFICATION CODE
const requestVerificationCode = async (req, res) => {
  try {
    const { client } = req.params;
    const { email, customerName } = req.body;

    if (client !== "rricura") {
      return res.status(400).json({
        success: false,
        message: "Invalid client.",
      });
    }

    const customerEmail = String(email || "").trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address.",
      });
    }

    const db = await getTenantDB(client);
    const RewardsAccount =
      db.models.RewardsAccount ||
      db.model("RewardsAccount", rewardsAccountSchema);

    // Find existing account or create one.
    // Existing rewards and transactions are preserved.
    let account = await RewardsAccount.findOne({
      customerEmail,
    });

    if (!account) {
      account = await RewardsAccount.create({
        customerEmail,
        customerName: customerName || "",
      });
    } else if (!account.customerName && customerName) {
      account.customerName = customerName;
    }

    
    // Prevent repeated code requests.
    if (account.verificationLastSentAt) {
      const secondsSinceLastSend =
        (Date.now() - new Date(account.verificationLastSentAt).getTime()) /
        1000;

      if (secondsSinceLastSend < RESEND_WAIT_SECONDS) {
        const secondsRemaining = Math.ceil(
          RESEND_WAIT_SECONDS - secondsSinceLastSend
        );

        return res.status(429).json({
          success: false,
          message: `Please wait ${secondsRemaining} seconds before requesting another code.`,
        });
      }
    }

    const code = generateVerificationCode();

    account.verificationCodeHash = hashVerificationCode(
      code,
      customerEmail,
      client
    );

    account.verificationCodeExpiresAt = new Date(
      Date.now() + CODE_EXPIRATION_MINUTES * 60 * 1000
    );

    account.verificationAttempts = 0;
    account.verificationLastSentAt = new Date();

    await account.save();

    try {
      await sendRewardsVerificationEmail(customerEmail, code, client);
    } catch (emailError) {
      account.verificationCodeHash = undefined;
      account.verificationCodeExpiresAt = null;
      account.verificationLastSentAt = null;
      await account.save();

      throw emailError;
    }

    return res.status(200).json({
      success: true,
      message: "Verification code sent to your email.",
      expiresInMinutes: CODE_EXPIRATION_MINUTES,
    });
  } catch (error) {
    console.error("Rewards verification request error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to send verification code. Please try again.",
    });
  }
};

// VERIFY EMAIL
const verifyRewardsEmail = async (req, res) => {
  try {
    const { client } = req.params;
    const { email, code } = req.body;

    if (client !== "rricura") {
      return res.status(400).json({
        success: false,
        message: "Invalid client.",
      });
    }

    const customerEmail = String(email || "").trim().toLowerCase();
    const verificationCode = String(code || "").trim();

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail) ||
      !/^\d{6}$/.test(verificationCode)
    ) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email and six-digit code.",
      });
    }

    const db = await getTenantDB(client);
    const RewardsAccount =
      db.models.RewardsAccount ||
      db.model("RewardsAccount", rewardsAccountSchema);

    const account = await RewardsAccount.findOne({
      customerEmail,
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Rewards account not found. Please request a code first.",
      });
    }

  
    if (
      !account.verificationCodeHash ||
      !account.verificationCodeExpiresAt ||
      new Date(account.verificationCodeExpiresAt).getTime() < Date.now()
    ) {
      return res.status(400).json({
        success: false,
        message: "Your verification code has expired. Please request a new one.",
      });
    }

    if (account.verificationAttempts >= MAX_VERIFICATION_ATTEMPTS) {
      account.verificationCodeHash = undefined;
      account.verificationCodeExpiresAt = null;
      await account.save();

      return res.status(429).json({
        success: false,
        message: "Too many incorrect attempts. Please request a new code.",
      });
    }

    const submittedHash = hashVerificationCode(
      verificationCode,
      customerEmail,
      client
    );

    account.verificationAttempts += 1;

    const storedHash = Buffer.from(account.verificationCodeHash, "hex");
    const submittedHashBuffer = Buffer.from(submittedHash, "hex");

    const isCorrect =
      storedHash.length === submittedHashBuffer.length &&
      crypto.timingSafeEqual(storedHash, submittedHashBuffer);

    if (!isCorrect) {
      if (account.verificationAttempts >= MAX_VERIFICATION_ATTEMPTS) {
        account.verificationCodeHash = undefined;
        account.verificationCodeExpiresAt = null;
      }

      await account.save();

      return res.status(400).json({
        success: false,
        message: "Incorrect verification code. Please try again.",
        attemptsRemaining: Math.max(
          0,
          MAX_VERIFICATION_ATTEMPTS - account.verificationAttempts
        ),
      });
    }

    // Verification successful.
    // Existing rewards balance and transactions remain untouched.
    // First-time customers become verified.
// Returning customers remain verified.
if (!account.isVerified) {
  account.isVerified = true;
  account.verifiedAt = new Date();
}
    account.verificationCodeHash = undefined;
    account.verificationCodeExpiresAt = null;
    account.verificationAttempts = 0;
    account.verificationLastSentAt = null;

    await account.save();

    // Create a 30-day login session.
const sessionToken = createRewardsSessionToken(
  customerEmail,
  client
);

setRewardsSessionCookie(res, sessionToken);

  return res.status(200).json({
  success: true,
  message: "You are now signed in.",
  rewardsBalance: account.balanceCents / 100,
  lifetimeEarned: account.lifetimeEarnedCents / 100,
  lifetimeRedeemed: account.lifetimeRedeemedCents / 100,
});
  } catch (error) {
    console.error("Rewards email verification error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify your email. Please try again.",
    });
  }
};


const getRewardsAccount = async (req, res) => {
  try {
    const { client } = req.params;

    if (client !== "rricura") {
      return res.status(400).json({
        success: false,
        message: "Invalid client.",
      });
    }

    const session = getRewardsSession(req, client);

    if (!session) {
      return res.status(401).json({
        success: false,
        authenticated: false,
        message: "Please sign in to view your rewards.",
      });
    }

    const db = await getTenantDB(client);

    const RewardsAccount =
      db.models.RewardsAccount ||
      db.model("RewardsAccount", rewardsAccountSchema);

    const Order =
      db.models.Order ||
      db.model("Order", orderSchema);

    const account = await RewardsAccount.findOne({
      customerEmail: session.email,
      isVerified: true,
    }).lean();

    if (!account) {
      return res.status(401).json({
        success: false,
        authenticated: false,
        message: "Rewards account not found. Please sign in again.",
      });
    }

    // Get the order numbers from this customer's rewards transactions.
    const orderNumbers = [
      ...new Set(
        (account.transactions || []).map(
          (transaction) => transaction.orderNumber
        )
      ),
    ];

    // Retrieve the complete matching orders.
    const orders = await Order.find({
      customerEmail: session.email,
      orderNumber: { $in: orderNumbers },
    }).lean();

    // Match each rewards transaction with its complete order.
    const ordersByNumber = new Map(
      orders.map((order) => [
        String(order.orderNumber),
        order,
      ])
    );

    const transactions = (account.transactions || []).map(
      (transaction) => ({
        ...transaction,
        order:
          ordersByNumber.get(String(transaction.orderNumber)) || null,
      })
    );

    return res.status(200).json({
      success: true,
      authenticated: true,
      customerName: account.customerName,
      customerEmail: account.customerEmail,
      rewardsBalance: account.balanceCents / 100,
      lifetimeEarned: account.lifetimeEarnedCents / 100,
      lifetimeRedeemed: account.lifetimeRedeemedCents / 100,
      transactions,
    });

  } catch (error) {
    console.error("Get rewards account error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load your rewards account.",
    });
  }
};


const logoutRewardsCustomer = (req, res) => {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/api/rricura/rewards",
  });

  return res.status(200).json({
    success: true,
    message: "You have been signed out.",
  });
};


module.exports = {
  requestVerificationCode,
  verifyRewardsEmail,
  getRewardsAccount,
  logoutRewardsCustomer,
};
