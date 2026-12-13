// Shared payment fulfillment, used by both the Stripe webhook (source of truth)
// and the redirect endpoints (so the user sees the result right away).
// Every function here is idempotent: running it twice for the same session is safe.
const stripe = require("../config/stripe");
const { toObjectId } = require("../utils/helpers");
const {
  hireRequestCollection,
  transactionCollection,
  userCollection,
} = require("../config/db");

// A failure caused by the payment itself (wrong type, mismatched metadata...).
// Retrying will not fix it, so the webhook acknowledges it instead of asking Stripe to retry.
class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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

// Client paid to hire a lawyer. Returns { created } (false when already recorded).
const fulfillHirePayment = async (session) => {
  if (session.payment_status !== "paid") throw new PaymentError(400, "Payment not completed");
  if (session.metadata?.type && session.metadata.type !== "lawyer_consultation") {
    throw new PaymentError(400, "Wrong payment type");
  }

  const { hireRequestId, lawyerId, userId } = session.metadata || {};
  const hireRequestOid = toObjectId(hireRequestId);
  if (!hireRequestOid) throw new PaymentError(400, "Invalid session metadata");

  const hireRequest = await hireRequestCollection.findOne({ _id: hireRequestOid });
  if (!hireRequest || hireRequest.userId !== userId || hireRequest.lawyerId !== lawyerId) {
    throw new PaymentError(400, "Hire request does not match payment");
  }

  // Upsert keyed on the Stripe session, so a refresh, a retry or webhook + redirect
  // together never save the payment twice.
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

  await hireRequestCollection.updateOne(
    { _id: hireRequestOid, status: { $ne: "paid" } },
    { $set: { status: "paid", paidAt: new Date() } },
  );

  return { created: result.upsertedCount > 0 };
};

// Lawyer paid the activation fee. Returns { created } (false when already active).
// expectedUserId, when given, must match the session (the redirect route passes :id).
const fulfillLawyerActivation = async (session, expectedUserId) => {
  const userId = session.metadata?.userId;
  if (
    session.payment_status !== "paid" ||
    session.metadata?.type !== "lawyer_activation" ||
    (expectedUserId !== undefined && userId !== expectedUserId)
  ) {
    throw new PaymentError(400, "Payment could not be verified");
  }

  const userOid = toObjectId(userId);
  if (!userOid) throw new PaymentError(400, "Invalid session metadata");

  // One Stripe session can activate only one account.
  const usedBy = await userCollection.findOne({ stripeSessionId: session.id, _id: { $ne: userOid } });
  if (usedBy) throw new PaymentError(409, "Payment already used");

  const user = await userCollection.findOne({ _id: userOid, role: "lawyer" });
  if (!user) throw new PaymentError(404, "Lawyer not found");
  if (user.plan === "paid" && user.stripeSessionId === session.id) return { created: false };

  await userCollection.updateOne(
    { _id: userOid },
    {
      $set: {
        plan: "paid",
        planActivatedAt: new Date(),
        planAmount: session.amount_total / 100,
        stripeSessionId: session.id,
        paymentIntentId: getPaymentIntentId(session),
        updatedAt: new Date(),
      },
    },
  );
  return { created: true };
};

// Routes a completed Checkout Session to the right fulfillment by its metadata type.
const fulfillCheckoutSession = (session) =>
  session.metadata?.type === "lawyer_activation"
    ? fulfillLawyerActivation(session)
    : fulfillHirePayment(session);

module.exports = {
  PaymentError,
  retrieveSession,
  fulfillHirePayment,
  fulfillLawyerActivation,
  fulfillCheckoutSession,
};
