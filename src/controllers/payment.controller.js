const stripe = require("../config/stripe");
const { toObjectId } = require("../utils/helpers");
const {
  hireRequestCollection,
  transactionCollection,
  userCollection,
} = require("../config/db");

// Retrieves a Checkout Session from Stripe; returns null if it does not exist.
const retrieveSession = async (sessionId) => {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  } catch (err) {
    if (err?.type === "StripeInvalidRequestError") return null;
    throw err;
  }
};

const getPaymentIntentId = (session) =>
  typeof session.payment_intent === "object" && session.payment_intent
    ? session.payment_intent.id
    : session.payment_intent;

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
// Called server-side by the client app after Stripe redirects back. Trust comes from Stripe.
const saveTransaction = async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({ success: false, message: "Missing sessionId" });
    }

    const session = await retrieveSession(sessionId);
    if (!session) return res.status(404).json({ success: false, message: "Session not found" });

    if (session.payment_status !== "paid") {
      return res.status(400).json({ success: false, message: "Payment not completed" });
    }
    if (session.metadata?.type && session.metadata.type !== "lawyer_consultation") {
      return res.status(400).json({ success: false, message: "Wrong payment type" });
    }

    const { hireRequestId, lawyerId, userId } = session.metadata || {};
    const hireRequestOid = toObjectId(hireRequestId);
    if (!hireRequestOid) {
      return res.status(400).json({ success: false, message: "Invalid session metadata" });
    }

    const hireRequest = await hireRequestCollection.findOne({ _id: hireRequestOid });
    if (!hireRequest || hireRequest.userId !== userId || hireRequest.lawyerId !== lawyerId) {
      return res.status(400).json({ success: false, message: "Hire request does not match payment" });
    }

    // Upsert keyed on the Stripe session, so a refresh or double call never saves twice.
    const result = await transactionCollection.updateOne(
      { stripeSessionId: session.id },
      {
        $setOnInsert: {
          stripeSessionId: session.id,
          paymentIntentId: getPaymentIntentId(session),
          hireRequestId,
          lawyerId,
          userId,
          amount: session.amount_total / 100,
          currency: session.currency,
          customerEmail: session.customer_details?.email,
          status: "successful",
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );

    if (hireRequest.status !== "paid") {
      await hireRequestCollection.updateOne(
        { _id: hireRequestOid },
        { $set: { status: "paid", paidAt: new Date() } },
      );
    }

    if (result.upsertedCount === 0) {
      return res.status(200).json({ success: true, message: "Already saved" });
    }
    res.status(201).json({ success: true, message: "Transaction saved" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// PATCH /api/user/:id/plan  (lawyer activation payment)
// Called server-side by the client app; the Stripe session is the proof of payment,
// and the amount always comes from Stripe, never from the request body.
const updateLawyerPlan = async (req, res) => {
  try {
    const userOid = toObjectId(req.params.id);
    if (!userOid) return res.status(400).json({ success: false, message: "Invalid user id" });

    const { sessionId } = req.body;
    if (!sessionId || typeof sessionId !== "string") {
      return res.status(400).json({ success: false, message: "Missing sessionId" });
    }

    const session = await retrieveSession(sessionId);
    if (
      !session ||
      session.payment_status !== "paid" ||
      session.metadata?.type !== "lawyer_activation" ||
      session.metadata?.userId !== req.params.id
    ) {
      return res.status(400).json({ success: false, message: "Payment could not be verified" });
    }

    // One Stripe session can activate only one account.
    const usedBy = await userCollection.findOne({ stripeSessionId: sessionId, _id: { $ne: userOid } });
    if (usedBy) {
      return res.status(409).json({ success: false, message: "Payment already used" });
    }

    const user = await userCollection.findOne({ _id: userOid, role: "lawyer" });
    if (!user) return res.status(404).json({ success: false, message: "Lawyer not found" });
    if (user.plan === "paid" && user.stripeSessionId === sessionId) {
      return res.json({ success: true, message: "Plan already active" });
    }

    await userCollection.updateOne(
      { _id: userOid },
      {
        $set: {
          plan: "paid",
          planActivatedAt: new Date(),
          planAmount: session.amount_total / 100,
          stripeSessionId: sessionId,
          paymentIntentId: getPaymentIntentId(session),
          updatedAt: new Date(),
        },
      },
    );

    res.json({ success: true, message: "Plan updated successfully" });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

module.exports = { confirmPayment, saveTransaction, updateLawyerPlan };
