const User = require("../../models/userSchema");
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const Product= require('../../models/productSchema');
const Category=require('../../models/categorySchema');
const Order = require("../../models/orderSchema");


const loadLogin = (req, res) => {
    if (req.session.admin) {
        return res.redirect('/admin/dashboard');
    }
    res.render("admin-login", { message: null });
}

const login = async (req, res) => {
    const { email, password } = req.body;
    
    try {
        const admin = await User.findOne({ email, isAdmin: true });

        if (admin) {
            try {
                const passwordMatch = await bcrypt.compare(password, admin.password);
                if (passwordMatch) {
                    req.session.admin = admin._id.toString();
                    return res.redirect("/admin");
                } else {
                    return res.render("admin-login", { message: "Incorrect password. Please try again." });
                }
            } catch (passwordError) {
                console.error("Password comparison error:", passwordError);
                return res.render("admin-login", { message: "An error occurred while checking the password." });
            }
        } else {
            return res.render("admin-login", { message: "Email not found or not an admin account." });
        }
    } catch (dbError) {
        console.error("Database error while finding admin:", dbError);
        return res.render("admin-login", { message: "An unexpected error occurred. Please try again later." });
    }
}


const loadDashboard = async (req, res) => {
  try {
    const [
      topProducts,
      topCategories,
      totalCustomers,
      totalProducts,
      listedCategories,
      totalOrders,
      pendingOrders,
      deliveredOrders,
      cancelledOrders,
      revenueAgg,
      recentOrders,
    ] = await Promise.all([
      Order.aggregate([
        { $match: { paymentStatus: { $ne: "Failed" }, status: { $ne: "Cancelled" } } },
        { $unwind: "$Ordereditems" },
        { $match: { "Ordereditems.status": { $nin: ["Cancelled", "Returned"] } } },
        {
          $group: {
            _id: "$Ordereditems.product",
            totalSold: { $sum: "$Ordereditems.quantity" },
            totalRevenue: {
              $sum: {
                $cond: [
                  { $gt: ["$Ordereditems.totalPrice", 0] },
                  "$Ordereditems.totalPrice",
                  "$Ordereditems.price",
                ],
              },
            },
          },
        },
        { $sort: { totalSold: -1, totalRevenue: -1 } },
        { $limit: 10 },
        {
          $lookup: {
            from: "products",
            localField: "_id",
            foreignField: "_id",
            as: "productDetails",
          },
        },
        { $unwind: "$productDetails" },
      ]),
      Order.aggregate([
        { $match: { paymentStatus: { $ne: "Failed" }, status: { $ne: "Cancelled" } } },
        { $unwind: "$Ordereditems" },
        { $match: { "Ordereditems.status": { $nin: ["Cancelled", "Returned"] } } },
        {
          $lookup: {
            from: "products",
            localField: "Ordereditems.product",
            foreignField: "_id",
            as: "productDetails",
          },
        },
        { $unwind: "$productDetails" },
        {
          $group: {
            _id: "$productDetails.category",
            totalSold: { $sum: "$Ordereditems.quantity" },
            totalRevenue: {
              $sum: {
                $cond: [
                  { $gt: ["$Ordereditems.totalPrice", 0] },
                  "$Ordereditems.totalPrice",
                  "$Ordereditems.price",
                ],
              },
            },
          },
        },
        { $sort: { totalSold: -1, totalRevenue: -1 } },
        { $limit: 10 },
        {
          $lookup: {
            from: "categories",
            localField: "_id",
            foreignField: "_id",
            as: "categoryDetails",
          },
        },
        { $unwind: "$categoryDetails" },
      ]),
      User.countDocuments({ isAdmin: false }),
      Product.countDocuments({ isBlocked: false }),
      Category.countDocuments({ isListed: true }),
      Order.countDocuments(),
      Order.countDocuments({
        status: { $in: ["Pending", "Processing", "Placed", "Shipped", "Out for Delivery"] },
      }),
      Order.countDocuments({ status: "Delivered" }),
      Order.countDocuments({ status: "Cancelled" }),
      Order.aggregate([
        { $match: { paymentStatus: { $ne: "Failed" }, status: { $ne: "Cancelled" } } },
        {
          $group: {
            _id: null,
            totalRevenue: { $sum: { $ifNull: ["$totalPrice", 0] } },
            activeOrdersCount: { $sum: 1 },
          },
        },
      ]),
      Order.find()
        .populate("userId", "name email")
        .sort({ createdOn: -1 })
        .limit(6)
        .lean(),
    ]);

    const totalRevenue = revenueAgg[0]?.totalRevenue || 0;
    const activeOrdersCount = revenueAgg[0]?.activeOrdersCount || 0;
    const avgOrderValue = activeOrdersCount > 0 ? totalRevenue / activeOrdersCount : 0;

    res.render("dashboard", {
      topProducts,
      topCategories,
      recentOrders,
      stats: {
        totalRevenue,
        avgOrderValue,
        totalOrders,
        pendingOrders,
        deliveredOrders,
        cancelledOrders,
        totalCustomers,
        totalProducts,
        listedCategories,
      },
    });
  } catch (err) {
    console.error("Error loading dashboard:", err);
    res.status(500).send("Internal Server Error");
  }
};
  


const pageerror = async (req, res) => {
    res.render('admin-error');
}

const logout = async (req, res) => {
    try {
        req.session.destroy(err => {
            if (err) {
                console.error("Error destroying session:", err);
                return res.redirect("/pageerror");
            }
            res.clearCookie('connect.sid');
            res.redirect('/admin/login');
        });
    } catch (error) {
        console.error("Unexpected error during logout:", error);
        res.redirect('/pageerror');
    }
}

const loadChartData = async (req, res) => {
  try {
    const activeRange = ["weekly", "monthly", "yearly"].includes(req.query.range)
      ? req.query.range
      : "monthly";

    const endDate = new Date();
    endDate.setHours(23, 59, 59, 999);
    let startDate = new Date(endDate);

    if (activeRange === "weekly") {
      startDate.setDate(endDate.getDate() - 6);
      startDate.setHours(0, 0, 0, 0);
    } else if (activeRange === "monthly") {
      startDate.setDate(endDate.getDate() - 29);
      startDate.setHours(0, 0, 0, 0);
    } else {
      startDate = new Date(endDate.getFullYear(), endDate.getMonth() - 11, 1, 0, 0, 0, 0);
    }

    const orders = await Order.find({
      createdOn: { $gte: startDate, $lte: endDate },
      paymentStatus: { $ne: "Failed" },
      status: { $ne: "Cancelled" },
    })
      .select("createdOn totalPrice Ordereditems.status Ordereditems.totalPrice Ordereditems.price")
      .lean();

    const validOrders = orders
      .map((order) => {
        const activeItems = (order.Ordereditems || []).filter(
          (item) => item.status !== "Cancelled" && item.status !== "Returned"
        );
        if (activeItems.length === 0) return null;
        const revenue =
          Number(order.totalPrice) > 0
            ? Number(order.totalPrice)
            : activeItems.reduce(
                (sum, item) => sum + (Number(item.totalPrice) || Number(item.price) || 0),
                0
              );
        return {
          createdOn: new Date(order.createdOn),
          revenue,
        };
      })
      .filter(Boolean);

    const labels = [];
    const totalOrdersData = [];
    const revenueData = [];

    if (activeRange === "weekly") {
      const bucketMap = new Map();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(endDate);
        d.setDate(endDate.getDate() - i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
          d.getDate()
        ).padStart(2, "0")}`;
        const label = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric" });
        bucketMap.set(key, { label, orders: 0, revenue: 0 });
      }

      for (const order of validOrders) {
        const d = order.createdOn;
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
          d.getDate()
        ).padStart(2, "0")}`;
        const bucket = bucketMap.get(key);
        if (bucket) {
          bucket.orders += 1;
          bucket.revenue += order.revenue;
        }
      }

      for (const bucket of bucketMap.values()) {
        labels.push(bucket.label);
        totalOrdersData.push(bucket.orders);
        revenueData.push(Math.round(bucket.revenue));
      }
    } else if (activeRange === "monthly") {
      // Split the rolling 30-day window into 5 equal 6-day buckets so every day is captured
      const buckets = [];
      for (let b = 0; b < 5; b++) {
        const bStart = new Date(startDate);
        bStart.setDate(startDate.getDate() + b * 6);
        bStart.setHours(0, 0, 0, 0);

        const bEnd = new Date(bStart);
        bEnd.setDate(bStart.getDate() + 5);
        bEnd.setHours(23, 59, 59, 999);

        const startTxt = bStart.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
        const endTxt = bEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
        buckets.push({
          start: bStart.getTime(),
          end: bEnd.getTime(),
          label: `${startTxt} – ${endTxt}`,
          orders: 0,
          revenue: 0,
        });
      }

      for (const order of validOrders) {
        const ts = order.createdOn.getTime();
        const bucket = buckets.find((b) => ts >= b.start && ts <= b.end);
        if (bucket) {
          bucket.orders += 1;
          bucket.revenue += order.revenue;
        }
      }

      for (const bucket of buckets) {
        labels.push(bucket.label);
        totalOrdersData.push(bucket.orders);
        revenueData.push(Math.round(bucket.revenue));
      }
    } else {
      const bucketMap = new Map();
      for (let i = 11; i >= 0; i--) {
        const d = new Date(endDate.getFullYear(), endDate.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const label = d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
        bucketMap.set(key, { label, orders: 0, revenue: 0 });
      }

      for (const order of validOrders) {
        const d = order.createdOn;
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const bucket = bucketMap.get(key);
        if (bucket) {
          bucket.orders += 1;
          bucket.revenue += order.revenue;
        }
      }

      for (const bucket of bucketMap.values()) {
        labels.push(bucket.label);
        totalOrdersData.push(bucket.orders);
        revenueData.push(Math.round(bucket.revenue));
      }
    }

    res.json({ labels, totalOrdersData, revenueData });
  } catch (err) {
    console.error("Error in loadChartData:", err);
    res.status(500).json({ labels: [], totalOrdersData: [], revenueData: [] });
  }
};



  
  

module.exports = {
    loadLogin,
    login,
    loadDashboard,
    pageerror,
    logout,
    loadChartData,  
}
