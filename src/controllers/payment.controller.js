const stripe = require("../config/stripe");
const { toObjectId } = require("../utils/helpers");
const { hireRequestCollection, transactionCollection } = require("../config/db");
const {
  PaymentError,
  retrieveSession,
  fulfillHirePayment,
  fulfillLawyerActivation,
  fulfillCheckoutSession,
} = require("../services/payment.service");

// Sends a PaymentError with its status; anything else is a 500.
const sendPaymentError = (res, error) => {
  if (error instanceof PaymentError) {
    return res.status(error.status).json({ success: false, message: error.message });
  }
  console.error(error);
  return res.status(500).json({ success: false, message: "Server error" });
};

// POST /api/payment/confirm  (client, owner only)
// Marks a hire request paid only when a verified transaction already exists for it.
const confirmPayment = async (req, res) => {
  try {
    const hireRequestOid = toObjectId(req.body.hireRequestId);
    if (!hireRequestOid) return res.status(400).json({ message: "Invalid hireRequestId." });

    const hireRequest = await hireRequestCollection.findOne({ _id: hireRequestOid });
    if (!hireRequest) return res.status(404).json({ message: "Hire request not found." });
    if (hireRequest.userId !== req.user._id.toString()) {
      return res.status(403).json({ message: "forbidden access" });
    }

    const transaction = await transactionCollection.findOne({
      hireRequestId: hireRequestOid.toString(),
      status: "successful",
    });
    if (!transaction) {
      return res.status(402).json({ message: "No verified payment found for this request." });
    }

    await hireRequestCollection.updateOne(
      { _id: hireRequestOid },
      { $set: { status: "paid", paidAt: hireRequest.paidAt || new Date() } },
    );
    res.status(200).json({ message: "Payment confirmed." });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Failed to confirm payment." });
  }
};

// POST /api/transactions/save-success
// Called by the client app after Stripe redirects back, so the user sees the result at once.
// The webhook records the same payment too; fulfillment is idempotent, so both are safe.
const saveTransaction = async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({ success: false, message: "Missing sessionId" });
    }
    const session = await retrieveSession(sessionId);
    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    const { created } = await fulfillHirePayment(session);
    if (!created) return res.status(200).json({ success: true, message: "Already saved" });
    res.status(201).json({ success: true, message: "Transaction saved" });
  } catch (error) {
    sendPaymentError(res, error);
  }
};

// PATCH /api/user/:id/plan  (lawyer activation payment)
// The Stripe session is the proof of payment; the amount always comes from Stripe.
const updateLawyerPlan = async (req, res) => {
  try {
    if (!toObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid user id" });
    }
    const { sessionId } = req.body;
    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({ success: false, message: "Missing sessionId" });
    }
    const session = await retrieveSession(sessionId);
    if (!session) {
      return res.status(400).json({ success: false, message: "Payment could not be verified" });
    }

    const { created } = await fulfillLawyerActivation(session, req.params.id);
    res.json({ success: true, message: created ? "Plan updated successfully" : "Plan already active" });
  } catch (error) {
    sendPaymentError(res, error);
  }
};

// POST /api/stripe/webhook
// Stripe calls this directly, even if the user closed the tab before the redirect.
// Mounted in app.js with express.raw(), because the signature is checked on the raw body.
const stripeWebhook = async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("STRIPE_WEBHOOK_SECRET is not set");
    return res.status(500).json({ message: "Webhook not configured" });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch (err) {
    return res.status(400).json({ message: `Webhook signature verification failed: ${err.message}` });
  }

  try {
    switch (event.type) {
      // async_payment_succeeded covers methods that settle after checkout (bank debits etc.)
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object;
        if (session.payment_status === "paid") await fulfillCheckoutSession(session);
        break;
      }
      default:
        break; // Not an event we act on; acknowledge it.
    }
    res.json({ received: true });
  } catch (error) {
    if (error instanceof PaymentError) {
      // Retrying cannot fix a bad payment: acknowledge it so Stripe stops resending, and log it.
      console.error(`Webhook ${event.id} (${event.type}) rejected: ${error.message}`);
      return res.json({ received: true, ignored: error.message });
    }
    // Temporary failure (database down...): a 500 makes Stripe retry later.
    console.error(error);
    res.status(500).json({ message: "Webhook handler failed" });
  }
};

module.exports = { confirmPayment, saveTransaction, updateLawyerPlan, stripeWebhook };
