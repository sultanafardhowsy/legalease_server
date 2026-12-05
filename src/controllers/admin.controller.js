const { toObjectId } = require("../utils/helpers");
const { userCollection, transactionCollection } = require("../config/db");

// GET /api/admin/stats  (dashboard overview metrics)
const getAdminStats = async (req, res) => {
  try {
    const [totalUsers, totalLawyers, planRevenue, hireRevenue] = await Promise.all([
      userCollection.countDocuments({}),
      userCollection.countDocuments({ role: "lawyer" }),
      // Lawyer activation fees
      userCollection
        .aggregate([
          { $match: { planAmount: { $exists: true } } },
          { $group: { _id: null, total: { $sum: "$planAmount" } } },
        ])
        .toArray(),
      // Client hire payments
      transactionCollection
        .aggregate([{ $group: { _id: null, total: { $sum: "$amount" } } }])
        .toArray(),
    ]);

    const totalRevenue = (planRevenue[0]?.total || 0) + (hireRevenue[0]?.total || 0);

    res.json({
      totalUsers,
      totalLawyers,
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      platformStanding: "Healthy",
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Failed to load stats" });
  }
};

// GET /api/admin/all-transactions
const getAllTransactions = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 8, 1), 100);
    const skip = (page - 1) * limit;

    // 1. Lawyer activation payments
    const lawyerPayments = await userCollection
      .find({
        role: "lawyer",
        plan: "paid",
        stripeSessionId: { $exists: true },
      })
      .toArray();

    const activationPayments = lawyerPayments.map((lawyer) => ({
      _id: lawyer._id,
      paymentType: "Lawyer Activation",
      transactionId: lawyer.paymentIntentId || lawyer.stripeSessionId,
      userEmail: lawyer.email,
      userRole: lawyer.role,
      lawyerEmail: "N/A",
      lawyerRole: "N/A",
      amount: lawyer.planAmount,
      status: lawyer.plan,
      createdAt: lawyer.planActivatedAt,
    }));

    // 2. Client hiring transactions
    const transactions = await transactionCollection.find({}).toArray();

    // Load every referenced user in one query (was 2 queries per transaction,
    // and one bad id used to crash the whole endpoint)
    const ids = transactions
      .flatMap((t) => [t.userId, t.lawyerId])
      .map(toObjectId)
      .filter(Boolean);
    const people = await userCollection
      .find({ _id: { $in: ids } }, { projection: { email: 1, role: 1 } })
      .toArray();
    const personById = Object.fromEntries(people.map((p) => [p._id.toString(), p]));

    const hirePayments = transactions.map((transaction) => {
      const user = personById[transaction.userId];
      const lawyer = personById[transaction.lawyerId];

      return {
        _id: transaction._id,
        paymentType: "Hire Lawyer",
        transactionId: transaction.paymentIntentId || transaction.stripeSessionId,
        userEmail: user?.email || "N/A",
        userRole: user?.role || "client",
        lawyerEmail: lawyer?.email || "N/A",
        lawyerRole: lawyer?.role || "lawyer",
        amount: transaction.amount,
        status: transaction.status,
        createdAt: transaction.createdAt,
      };
    });

    // 3. Merge and sort latest first
    const allPayments = [...hirePayments, ...activationPayments];
    allPayments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // 4. Paginate in memory
    const paginatedPayments = allPayments.slice(skip, skip + limit);

    res.send({
      transactions: paginatedPayments,
      totalPages: Math.ceil(allPayments.length / limit),
      totalTransactions: allPayments.length,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to fetch transactions" });
  }
};

// GET /api/admin/analytics
const getAnalytics = async (req, res) => {
  try {
    const [totalUsers, totalLawyers, totalHires, hireRevenue, lawyerRevenue] = await Promise.all([
      userCollection.countDocuments({ role: "client" }),
      userCollection.countDocuments({ role: "lawyer" }),
      transactionCollection.countDocuments(),
      // Revenue from hire payments
      transactionCollection
        .aggregate([{ $group: { _id: null, total: { $sum: "$amount" } } }])
        .toArray(),
      // Revenue from lawyer activation
      userCollection
        .aggregate([
          { $match: { role: "lawyer", plan: "paid" } },
          { $group: { _id: null, total: { $sum: "$planAmount" } } },
        ])
        .toArray(),
    ]);

    const totalRevenue = (hireRevenue[0]?.total || 0) + (lawyerRevenue[0]?.total || 0);

    res.send({ totalUsers, totalLawyers, totalHires, totalRevenue });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load analytics" });
  }
};

module.exports = { getAdminStats, getAllTransactions, getAnalytics };
