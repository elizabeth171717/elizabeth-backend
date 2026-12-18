
require("dotenv").config();

const nodemailer = require("nodemailer");
const tenantConfigs = require("../config/tenantConfigs");

async function sendRewardsVerificationEmail(customerEmail, code, client) {
  const tenant = tenantConfigs[client];

  if (!tenant || !tenant.EMAIL_SERVICE || !tenant.EMAIL_USER || !tenant.EMAIL_PASS) {
    throw new Error(`Missing email configuration for client: ${client}`);
  }

  const transporter = nodemailer.createTransport({
    service: tenant.EMAIL_SERVICE,
    auth: {
      user: tenant.EMAIL_USER,
      pass: tenant.EMAIL_PASS,
    },
  });

  const mailOptions = {
    from: `"Rricura Tamales" <${tenant.EMAIL_USER}>`,
    to: customerEmail,
    subject: "Verify your Rricura Rewards account",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 550px; margin: 0 auto; padding: 25px; border: 1px solid #eee; border-radius: 10px;">
        <div style="text-align: center;">
          <img
            src="https://www.rricuratamales.com/logo.png"
            alt="Rricura Tamales"
            style="height: 55px;"
          />
        </div>

        <h2 style="color: #9d0759; text-align: center;">
          Verify your email
        </h2>

        <p>Thank you for joining Rricura Rewards!</p>

        <p>Enter this verification code to confirm your email address:</p>

        <div style="text-align: center; margin: 25px 0;">
          <span style="font-size: 34px; font-weight: bold; letter-spacing: 8px; color: #287a43;">
            ${code}
          </span>
        </div>

        <p>This code expires in <strong>10 minutes</strong>.</p>

        <p>If you did not request this code, you can ignore this email.</p>

        <p style="margin-top: 30px; color: #666; text-align: center;">
          Thank you for being part of Rricura Rewards!
        </p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);

  console.log(`✅ Rewards verification email sent to ${customerEmail}`);
}

module.exports = sendRewardsVerificationEmail;
