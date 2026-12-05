const { toObjectId } = require("../utils/helpers");
const { serviceCollection, lawyerServiceCollection } = require("../config/db");

// GET /api/services  (public, for dropdown)
const getServices = async (req, res) => {
  try {
    const services = await serviceCollection.find({}).sort({ name: 1 }).toArray();
    res.status(200).json(services);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch services" });
  }
};

// GET /api/lawyer/services/:lawyerId  (public)
const getLawyerServices = async (req, res) => {
  try {
    const entries = await lawyerServiceCollection
      .find({ lawyerId: req.params.lawyerId })
      .sort({ createdAt: -1 })
      .toArray();

    // Join with services collection in one query
    const serviceIds = entries.map((e) => toObjectId(e.serviceId)).filter(Boolean);
    const services = await serviceCollection.find({ _id: { $in: serviceIds } }).toArray();
    const serviceById = Object.fromEntries(services.map((s) => [s._id.toString(), s]));
    const enriched = entries.map((entry) => ({
      ...entry,
      service: serviceById[entry.serviceId] || null,
    }));

    res.status(200).json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch lawyer services" });
  }
};

// POST /api/lawyer/services
const addLawyerService = async (req, res) => {
  const { serviceId } = req.body;
  const lawyerId = req.body.lawyerId || req.user._id.toString();
  if (lawyerId !== req.user._id.toString()) {
    return res.status(403).json({ message: "forbidden access" });
  }
  const serviceOid = toObjectId(serviceId);
  if (!serviceOid) {
    return res.status(400).json({ message: "A valid serviceId is required" });
  }
  try {
    const service = await serviceCollection.findOne({ _id: serviceOid });
    if (!service) return res.status(404).json({ message: "Service not found" });

    const already = await lawyerServiceCollection.findOne({ lawyerId, serviceId });
    if (already) return res.status(409).json({ message: "Service already added" });

    const result = await lawyerServiceCollection.insertOne({
      lawyerId,
      serviceId,
      createdAt: new Date(),
    });

    res.status(201).json({ _id: result.insertedId, lawyerId, serviceId, service });
  } catch (err) {
    res.status(500).json({ message: "Failed to add service" });
  }
};

// DELETE /api/lawyer/services/:id
const removeLawyerService = async (req, res) => {
  try {
    const entryOid = toObjectId(req.params.id);
    if (!entryOid) return res.status(400).json({ message: "Invalid id" });
    const entry = await lawyerServiceCollection.findOne({ _id: entryOid });
    if (!entry) return res.status(404).json({ message: "Service not found" });
    if (entry.lawyerId !== req.user._id.toString()) {
      return res.status(403).json({ message: "forbidden access" });
    }
    const result = await lawyerServiceCollection.deleteOne({ _id: entryOid });
    if (result.deletedCount === 0) return res.status(404).json({ message: "Service not found" });
    res.status(200).json({ message: "Service removed successfully" });
  } catch (err) {
    res.status(500).json({ message: "Failed to remove service" });
  }
};

module.exports = { getServices, getLawyerServices, addLawyerService, removeLawyerService };
