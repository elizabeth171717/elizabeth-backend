
const crypto = require("crypto");
const tenantConfigs = require("../config/tenantConfigs");

const SESSION_COOKIE_NAME = "rricura_rewards_session";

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

module.exports = getRewardsSession;
