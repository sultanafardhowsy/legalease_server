const router = require("express").Router();
const verifyToken = require("../middleware/verifyToken");
const { verifyClient } = require("../middleware/verifyRole");
const {
  confirmPayment,
  saveTransaction,
  updateLawyerPlan,
} = require("../controllers/payment.controller");

// Mounted at /api
// save-success and plan are called server-side by the client app without a session,
// so they verify the payment with Stripe instead of trusting the caller.
router.post("/payment/confirm", verifyToken, verifyClient, confirmPayment);
router.post("/transactions/save-success", saveTransaction);
router.patch("/user/:id/plan", updateLawyerPlan);

module.exports = router;
