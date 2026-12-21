const mongoose = require('mongoose');

const itemSchema = new mongoose.Schema({
  // Match frontend's cartItems exactly
  name: { type: String }, // For non-tamale items like "Green Sauce"
  filling: { type: String }, // For tamales
  wrapper: { type: String },
  sauce: { type: String },
  vegOil: { type: Boolean },
  fruit: { type: Boolean },
  size: { type: String },
  price: { type: Number, required: true },
  quantity: { type: Number, required: true },
  img: { type: String },
});

// Delivery address is required only for delivery orders.
const deliveryAddressSchema = new mongoose.Schema(
  {
    street: { type: String, required: true },
    apt: { type: String },
    city: { type: String, required: true },
    state: { type: String, required: true },
    zip: { type: String, required: true },
    fullAddress: { type: String },
    distanceMiles: { type: Number },
    fee: { type: Number, required: true },
    customerMessage: { type: String },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema({
  orderNumber: { type: String, required: true, unique: true },
  items: [itemSchema], 
  subtotal: { type: Number, required: true },
  tax: { type: Number, required: true },
  tip: { type: Number, required: false },
  discount: { type: Number },   // how much was taken off
  discount: { type: Number },
rewardsRedeemed: {
  type: Number,
  default: 0,
},
rewardsRedeemedCents: {
  type: Number,
  default: 0,
},
coupon: { type: String },
coupon: { type: String },     // which code was used
orderType: { type: String },

// How the customer will receive the order.
  fulfillmentMethod: {
    type: String,
    enum: ["delivery", "pickup"],
    required: true,
  },


  total: { type: Number, required: true },
  customerName: { type: String, required: true },
  customerEmail: { type: String, required: true },
  customerPhone: { type: String, required: false },
  deliveryDate: { type: String, required: true },
  deliveryTime: { type: String, required: true },
  // Required for delivery, optional for pickup.
  deliveryAddress: {
    type: deliveryAddressSchema,
    required: function () {
      return this.fulfillmentMethod === "delivery";
    },
  },

   // ✅ Add this:
    status: {
      type: String,
      default: "Pending",
    },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = orderSchema;