const Order = require("../../models/orderSchema");
const User = require("../../models/userSchema");
const Product = require("../../models/productSchema");
const Wallet = require("../../models/walletSchema");
const Address = require("../../models/addressSchema");
const { formatISTDateTime } = require("../../helpers/dateFormatter");
const { cancelOrderItem, getEffectiveOrderStatus } = require("../../helpers/orderHelper");

const VALID_ORDER_STATUSES = ['Pending', 'Processing', 'Placed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'];

const getAllOrders = async (req, res) => {
  try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = 5; 
      const skip = (page - 1) * limit; 
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const selectedStatus = VALID_ORDER_STATUSES.includes(rawStatus) ? rawStatus : '';

      const filter = selectedStatus ? { 'Ordereditems.status': selectedStatus } : {};

      const totalOrders = await Order.countDocuments(filter);

      const orders = await Order.find(filter)
          .populate('userId', 'name email phone') 
          .populate('Ordereditems.product', 'productName totalPrice images') 
          .populate('couponApplied', 'couponCode couponAmount description purchaseAmount')
          .populate('address')
          .sort({ createdOn: -1 })
          .skip(skip) 
          .limit(limit) 
          .exec();

      const totalPages = Math.max(1, Math.ceil(totalOrders / limit));

      res.render('order-admin', { 
          orders, 
          user: req.user, 
          currentPage: page, 
          totalPages,
          selectedStatus,
          statusOptions: VALID_ORDER_STATUSES,
      });
  } catch (error) {
      console.error('Error fetching orders:', error.message);
      res.status(500).send('Internal Server Error');
  }
};

  
  const updateOrderStatus = async (req, res) => {
    const { orderId, productId, newStatus } = req.body;

    try {
        const validStatuses = ['Pending', 'Processing', 'Placed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'];
        if (!validStatuses.includes(newStatus)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }

        const order = await Order.findOneAndUpdate(
            { _id: orderId, "Ordereditems.product": productId },
            { $set: { "Ordereditems.$.status": newStatus } },
            { new: true }
        );

        if (!order) {
            return res.status(404).json({ success: false, message: 'Order or item not found' });
        }

        if (newStatus === 'Delivered') {
            const deliveredItem = order.Ordereditems.find(item => item.product.toString() === productId);
      
            if (deliveredItem && order.paymentMethod === 'Cash on Delivery') {
              order.paymentStatus = 'Success';
              await order.save();
            }
          }

  
        const allStatuses = order.Ordereditems.map(item => item.status);
        const isDelivered = allStatuses.every(status => status === 'Delivered');
        const isCancelled = allStatuses.every(status => status === 'Cancelled');

        let overallStatus = order.status;
        if (isDelivered) overallStatus = 'Delivered';
        else if (isCancelled) overallStatus = 'Cancelled';
        else if (allStatuses.some(status => status === 'Processing')) overallStatus = 'Processing';

        if (overallStatus !== order.status) {
            order.status = overallStatus;
            await order.save();
        }

        res.json({ success: true, message: 'Item status updated successfully', updatedOrder: order });
    } catch (error) {
        console.error('Error updating item status:', error);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const cancelOrder = async (req, res) => {
    const { orderId, productId } = req.body;

    try {
        const result = await cancelOrderItem(orderId, productId);
        if (!result.ok) {
            return res.status(result.status).json({ success: false, message: result.message });
        }

        res.json({ success: true, message: "Product has been cancelled in the order", updatedOrder: result.order });
    } catch (error) {
        console.error("Error cancelling product:", error);
        res.status(500).json({ success: false, message: "Internal server error" });
    }
};




const getOrderDetails = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await Order.findById(orderId)
            .populate('userId', 'name email phone')
            .populate('Ordereditems.product', 'productName productImage regularPrice salePrice productOffer')
            .populate('couponApplied', 'couponCode couponAmount description purchaseAmount')
            .lean();

        if (!order) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }

        let shippingAddress = null;
        if (order.address && order.userId) {
            const addressDoc = await Address.findOne(
                { userId: order.userId._id, 'address._id': order.address },
                { 'address.$': 1 }
            ).lean();
            if (addressDoc && addressDoc.address && addressDoc.address.length > 0) {
                shippingAddress = addressDoc.address[0];
            }
        }

        const createdDate = order.createdOn || order.invoiceDate || order.createdAt;
        const createdAtIST = formatISTDateTime(createdDate);

        const formatOrderId = req.app && req.app.locals && req.app.locals.formatOrderId;
        const formattedOrderId = formatOrderId
            ? formatOrderId(order.orderId, order._id)
            : `#${String(order.orderId || order._id).slice(-6)}`;

        const items = (order.Ordereditems || []).map((item) => ({
            name: item.name || (item.product && item.product.productName) || 'Product',
            quantity: Number(item.quantity || 0),
            originalTotal: Number(item.totalPrice || 0),
            offerPrice: Number(item.price || 0),
            offerDiscount: Number(item.discountPrice || 0),
            productOfferPercent: item.product && item.product.productOffer ? Number(item.product.productOffer) : 0,
            status: item.status || 'Pending',
            image: item.images && item.images.length > 0 ? item.images[0] : (item.product && item.product.productImage && item.product.productImage[0]) || '',
        }));

        const offerDiscount = Number(order.discount || 0);
        const subtotalBeforeOffer = Number(order.finalAmount || 0);
        const deliveryCharge = Number(order.deliveryCharge || 0);
        const totalPayable = Number(order.totalPrice || 0);
        const coupon = order.couponApplied
            ? {
                  code: order.couponApplied.couponCode,
                  amount: Number(order.couponApplied.couponAmount || 0),
                  description: order.couponApplied.description || '',
              }
            : null;

        return res.json({
            success: true,
            order: {
                _id: order._id,
                orderId: order.orderId,
                formattedOrderId,
                createdAtIST,
                status: getEffectiveOrderStatus(order),
                paymentMethod: order.paymentMethod || 'N/A',
                paymentStatus: order.paymentStatus || 'Pending',
                user: {
                    name: order.userId ? order.userId.name : 'N/A',
                    email: order.userId ? order.userId.email : 'N/A',
                    phone: order.userId && order.userId.phone ? order.userId.phone : 'N/A',
                },
                shippingAddress,
                items,
                pricing: {
                    subtotalBeforeOffer,
                    offerDiscount,
                    coupon,
                    deliveryCharge,
                    totalPayable,
                },
            },
        });
    } catch (error) {
        console.error('Error fetching order details:', error);
        return res.status(500).json({ success: false, message: 'Failed to fetch order details' });
    }
};

module.exports = { 
    getAllOrders,
    getOrderDetails,
    updateOrderStatus,
    cancelOrder
 };
