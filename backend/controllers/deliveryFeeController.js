const tenantConfigs = require("../config/tenantConfigs");
const {
  geocodeAddress,
  getDrivingDistance,
  calculateFee,
} = require("../utils/orsHelpers");



// controllers/deliveryFeeController.js
exports.calculateDeliveryFee = async (req, res) => {
  const { address } = req.body;
  const tenantOrigin = req.headers.origin;
  const clientFromParams = req.params?.client;



  // Try finding tenant via origin header first
  let matchedTenant = Object.values(tenantConfigs).find((t) =>
    Object.values(t).includes(tenantOrigin)
  );

  // Fallback: find tenant by param
  if (!matchedTenant && tenantConfigs[clientFromParams]) {
    matchedTenant = tenantConfigs[clientFromParams];
  }

  if (!matchedTenant) {
    console.error("❌ Unauthorized tenant - origin or param didn't match");
    return res.status(403).json({ error: "Unauthorized tenant" });
  }

  try {
    const apiKey = matchedTenant.ORS_API_KEY;
    const businessAddress = matchedTenant.BUSINESS_ADDRESS;

  

const businessLng = Number(matchedTenant.BUSINESS_LNG);
const businessLat = Number(matchedTenant.BUSINESS_LAT);
    const [customerLng, customerLat] = await geocodeAddress(address, apiKey);

    console.log("🏠 BUSINESS COORDINATES FROM TENANT:", {
  BUSINESS_LNG: matchedTenant.BUSINESS_LNG,
  BUSINESS_LAT: matchedTenant.BUSINESS_LAT,
  businessLng,
  businessLat,
  types: [
    typeof businessLng,
    typeof businessLat,
  ],
});

    const distanceMiles = await getDrivingDistance(
      [businessLng, businessLat],
      [customerLng, customerLat],
      apiKey
    );

console.log("🧭 COORDINATES SENT TO ORS:", {
  business: [businessLng, businessLat],
  customer: [customerLng, customerLat],
  types: [
    typeof businessLng,
    typeof businessLat,
    typeof customerLng,
    typeof customerLat,
  ],
});

    const fee = calculateFee(distanceMiles);

    res.json({ distanceMiles: distanceMiles.toFixed(2), fee });
} catch (error) {
  if (error.message.includes("Outside delivery zone")) {
    return res.status(400).json({ error: "We're sorry, but this address is outside our delivery range.\n\nStill interested in ordering? Please contact us at rricura828@gmail.com and we'll be happy to discuss your options!" });
  }

  console.error("❌ Delivery Fee Error:", error.message);
  res.status(500).json({ error: "Something went wrong calculating the delivery fee" });
}
};